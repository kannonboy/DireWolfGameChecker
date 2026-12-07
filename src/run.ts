import { readFileSync } from 'node:fs';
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

interface GamesData {
  [key: string]: unknown;
}

const home = process.env.HOME;
if (!home) {
  throw new Error('Missing required environment variable: HOME');
}

const gameCfg = readFileSync(
  `${home}/Library/Application Support/Steam/steamapps/common/Dune Imperium/DuneImperium.app/Contents/game.cfg`,
  'utf-8',
);

const direBytesMatch = gameCfg.match(/DireBytesURL=(.*)/);
const direBytesUrl = direBytesMatch?.[1];
if (!direBytesUrl) {
  throw new Error('Could not find DireBytesURL in game.cfg');
}

const direBytesUrlHost = new URL(direBytesUrl).host;

// DW_AUTH_URL
// DW_ARK_GAME_URL
// DW_DUNE_GAME_URL
// DW_ROOT_GAME_URL
const authUrl = process.env.DW_AUTH_URL ?? '';
// const arkGameUrl = process.env.DW_ARK_GAME_URL ?? '';
const duneGameUrl = process.env.DW_DUNE_GAME_URL ?? '';
// const rootGameUrl = process.env.DW_ROOT_GAME_URL ?? '';

const username = process.env.DW_USERNAME ?? '';
const password = process.env.DW_PASSWORD ?? '';
const deviceId = process.env.DW_DEVICEID ?? '';
const format = process.env.DW_FORMAT ?? 'json';

const missing = Object.entries({ DW_AUTH_URL: authUrl, DW_DUNE_GAME_URL: duneGameUrl, DW_USERNAME: username, DW_PASSWORD: password, DW_DEVICEID: deviceId })
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const UNITY_VERSION = '6000.3.17f1';
const USER_AGENT = `UnityPlayer/${UNITY_VERSION} (UnityWebRequest/1.0, libcurl/8.10.1-DEV)`;

/** Matches the dune/worm client capture: order matters, so these are tuples, not an object. */
const clientHeaders = [
  ['user-agent', USER_AGENT],
  ['accept', '*/*'],
  ['accept-encoding', 'deflate, gzip'],
  ['x-client-platform', 'OSXPlayer'],
  ['x-client-version', '4.2.0.1854'],
  ['x-client', 'worm'],
] as const;

async function authenticate(): Promise<AuthenticationData> {
  // Param order as captured: username, password, format, deviceID.
  const body = [
    ['username', username],
    ['password', password],
    ['format', format],
    ['deviceID', deviceId],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

  console.log(`Authenticating as ${username} (deviceID ${deviceId})`);

  const response = await http2Request(authUrl, 'POST', [
    ...clientHeaders,
    ['content-type', 'application/x-www-form-urlencoded'],
    ['x-unity-version', UNITY_VERSION],
    ['content-length', String(Buffer.byteLength(body))],
  ], body);

  if (response.status !== 200) {
    throw new Error(`Auth failed: HTTP ${response.status} ${response.body}`);
  }
  return JSON.parse(response.body) as AuthenticationData;
}

// TODO: verify against a capture of the getgames call (header name/value for the auth token,
// and whether x-unity-version comes last like in the auth call).
async function getGames(authToken: string): Promise<GamesData> {
  const response = await http2Request(duneGameUrl, 'GET', [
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
  const authData = await authenticate();
  console.log(`Authenticated: accountID ${authData.accountID}, screen name ${authData.attributes?.client?.ScreenName}`);

  const gamesData = await getGames(JSON.stringify(authData));
  console.log('Games Data:', gamesData);
}

main().catch((error: unknown) => {
  console.error('Error:', error);
  process.exitCode = 1;
});
