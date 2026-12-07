// import { readFileSync } from 'node:fs';
import { sendRequest, type Headers } from './http.ts';

/** Shape of the userpassauth response. There is no token field: the signed payload itself is the credential. */
interface AuthenticationData {
  accountID: string;
  username: string;
  timestamp: number;
  ipAddress: string;
  attributes?: {
    client?: {
      EmailVerified?: boolean;
      ScreenNameID?: string;
      AccountCreatedOn?: number;
      ScreenName?: string;
      ReceiveMarketingEmails?: boolean;
      OwnedProducts?: string[];
    };
  };
  signature: string;
}

interface GamePlayer {
  accountID: string;
  username: string;
  /** Differs per game, e.g. Dune has PlayerColor, Ark Nova has Color, Avatar, steamID. */
  metadata: Record<string, string>;
}

/** One entry of the getgames response (an array). Option values are all strings, e.g. "True", "20". */
interface Game {
  gameID: string;
  options: Record<string, string>;
  names: GamePlayer[];
  activePlayer: string;
  selectionPlayers: string[];
  turnNumber: number;
  createdAt: number;
  lastMove: number;
  lastPlayed: number;
  gameName: string;
  matchType: string;
}

type GamesData = Game[];

// Disabled for now: reads DireBytesURL from the macOS Steam install, not used yet.
// const home = process.env.HOME;
// if (!home) {
//   throw new Error('Missing required environment variable: HOME');
// }
//
// const gameCfg = readFileSync(
//   `${home}/Library/Application Support/Steam/steamapps/common/Dune Imperium/DuneImperium.app/Contents/game.cfg`,
//   'utf-8',
// );
//
// const direBytesMatch = gameCfg.match(/DireBytesURL=(.*)/);
// const direBytesUrl = direBytesMatch?.[1];
// if (!direBytesUrl) {
//   throw new Error('Could not find DireBytesURL in game.cfg');
// }
//
// const direBytesUrlHost = new URL(direBytesUrl).host;

/** Per-game client identity, from the mitmproxy captures. Auth and getgames are otherwise identical across games. */
const GAMES = {
  dune: { client: 'worm', clientVersion: '4.2.0.1854', unityVersion: '6000.3.17f1', httpVersion: '2', gamesUrlEnv: 'DW_DUNE_GAME_URL' },
  ark: { client: 'zoo', clientVersion: '1.3.3.956', unityVersion: '6000.3.17f1', httpVersion: '2', gamesUrlEnv: 'DW_ARK_GAME_URL' },
  // Root ships an older Unity whose libcurl speaks HTTP/1.1, so Host goes first and names are Title-Case.
  root: { client: 'tuber', clientVersion: '2.1.5.2761', unityVersion: '2022.3.62f2', httpVersion: '1.1', gamesUrlEnv: 'DW_ROOT_GAME_URL' },
} as const;
type GameKey = keyof typeof GAMES;

// Usage: npm run dev -- <dune|ark|root>   (or set DW_GAME). Defaults to dune.
const gameKey = (process.argv[2] ?? process.env.DW_GAME ?? 'dune').toLowerCase();
if (!(gameKey in GAMES)) {
  throw new Error(`Unknown game "${gameKey}". Expected one of: ${Object.keys(GAMES).join(', ')}`);
}
const game = GAMES[gameKey as GameKey];

const authUrl = process.env.DW_AUTH_URL ?? '';
const gamesUrl = process.env[game.gamesUrlEnv] ?? '';

const username = process.env.DW_USERNAME ?? '';
const password = process.env.DW_PASSWORD ?? '';
const deviceId = process.env.DW_DEVICEID ?? '';
const format = process.env.DW_FORMAT ?? 'json';

const missing = Object.entries({
  DW_AUTH_URL: authUrl,
  [game.gamesUrlEnv]: gamesUrl,
  DW_USERNAME: username,
  DW_PASSWORD: password,
  DW_DEVICEID: deviceId,
})
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

/** Replaces the last 6 characters with asterisks, for logging IDs. */
const mask = (value: string): string => value.slice(0, -6) + '*'.repeat(Math.min(6, value.length));


/**
 * Order matters (it matches the captures), so these are tuples, not an object.
 * Names are cased as the HTTP/1.1 (Root) capture sends them; HTTP/2 lowercases them.
 */
const clientHeaders: Headers = [
  ['User-Agent', `UnityPlayer/${game.unityVersion} (UnityWebRequest/1.0, libcurl/8.10.1-DEV)`],
  ['Accept', '*/*'],
  ['Accept-Encoding', 'deflate, gzip'],
  ['X-Client-Platform', 'OSXPlayer'],
  ['X-Client-Version', game.clientVersion],
  ['X-Client', game.client],
];

interface AuthResult {
  data: AuthenticationData;
  /** The exact response body. getgames sends it back verbatim as dwd_platform_token. */
  raw: string;
}

async function authenticate(): Promise<AuthResult> {
  // Param order as captured: username, password, format, deviceID.
  const body = [
    ['username', username],
    ['password', password],
    ['format', format],
    ['deviceID', deviceId],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

  console.log(`Authenticating as ${username} (deviceID ${mask(deviceId)})`);

  const response = await sendRequest(game.httpVersion, authUrl, 'POST', [
    ...clientHeaders,
    ['Content-Type', 'application/x-www-form-urlencoded'],
    ['X-Unity-Version', game.unityVersion],
    ['Content-Length', String(Buffer.byteLength(body))],
  ], body);

  if (response.status !== 200) {
    throw new Error(`Auth failed: HTTP ${response.status} ${response.body}`);
  }
  return { data: JSON.parse(response.body) as AuthenticationData, raw: response.body };
}

// Matches the getgames capture: client headers, then the auth response as the token, then x-unity-version.
async function getGames(authToken: string): Promise<GamesData> {
  const response = await sendRequest(game.httpVersion, gamesUrl, 'GET', [
    ...clientHeaders,
    ['dwd_platform_token', authToken],
    ['X-Unity-Version', game.unityVersion],
  ]);

  if (response.status !== 200) {
    throw new Error(`getgames failed: HTTP ${response.status} ${response.body}`);
  }
  return JSON.parse(response.body) as GamesData;
}

async function main(): Promise<void> {
  const auth = await authenticate();
  console.log(`Authenticated: accountID ${mask(auth.data.accountID)}, screen name ${auth.data.attributes?.client?.ScreenName}`);

  // Send the raw body rather than JSON.stringify(parsed): the signature covers those exact bytes.
  const games = await getGames(auth.raw);
  console.log(`${gameKey}: ${games.length} game(s)`);
  for (const g of games) {
    const active = g.names.find((p) => p.accountID === g.activePlayer)?.username ?? g.activePlayer;
    const myTurn = g.activePlayer === auth.data.accountID ? ' <- your turn' : '';
    console.log(`- ${g.gameName} (turn ${g.turnNumber}, waiting on ${active})${myTurn}`);
  }
}

main().catch((error: unknown) => {
  console.error('Error:', error);
  process.exitCode = 1;
});
