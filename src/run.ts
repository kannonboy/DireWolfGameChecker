// import { readFileSync } from 'node:fs';
import { http2Request } from './http2.ts';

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
  dune: { client: 'worm', clientVersion: '4.2.0.1854', gamesUrlEnv: 'DW_DUNE_GAME_URL' },
  ark: { client: 'zoo', clientVersion: '1.3.3.956', gamesUrlEnv: 'DW_ARK_GAME_URL' },
  // No capture yet: set DW_ROOT_CLIENT_VERSION to the x-client-version the Root client sends.
  root: { client: 'tuber', clientVersion: process.env.DW_ROOT_CLIENT_VERSION ?? '', gamesUrlEnv: 'DW_ROOT_GAME_URL' },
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
  ...(gameKey === 'root' ? { DW_ROOT_CLIENT_VERSION: game.clientVersion } : {}),
})
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

/** Replaces the last 6 characters with asterisks, for logging IDs. */
const mask = (value: string): string => value.slice(0, -6) + '*'.repeat(Math.min(6, value.length));

const UNITY_VERSION = '6000.3.17f1';
const USER_AGENT = `UnityPlayer/${UNITY_VERSION} (UnityWebRequest/1.0, libcurl/8.10.1-DEV)`;

/** Order matters (it matches the captures), so these are tuples, not an object. */
const clientHeaders: ReadonlyArray<readonly [string, string]> = [
  ['user-agent', USER_AGENT],
  ['accept', '*/*'],
  ['accept-encoding', 'deflate, gzip'],
  ['x-client-platform', 'OSXPlayer'],
  ['x-client-version', game.clientVersion],
  ['x-client', game.client],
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

  const response = await http2Request(authUrl, 'POST', [
    ...clientHeaders,
    ['content-type', 'application/x-www-form-urlencoded'],
    ['x-unity-version', UNITY_VERSION],
    ['content-length', String(Buffer.byteLength(body))],
  ], body);

  if (response.status !== 200) {
    throw new Error(`Auth failed: HTTP ${response.status} ${response.body}`);
  }
  return { data: JSON.parse(response.body) as AuthenticationData, raw: response.body };
}

// Matches the getgames capture: client headers, then the auth response as the token, then x-unity-version.
async function getGames(authToken: string): Promise<GamesData> {
  const response = await http2Request(gamesUrl, 'GET', [
    ...clientHeaders,
    ['dwd_platform_token', authToken],
    ['x-unity-version', UNITY_VERSION],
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
