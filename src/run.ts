
import { readFileSync } from 'node:fs';

interface AuthenticationData {
  token?: string;
  [key: string]: unknown;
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

if (!username || !password || !deviceId) {
  throw new Error('Missing required environment variables: DW_USERNAME, DW_PASSWORD, DW_DEVICEID');
}

const commonHeaders = {
  'user-agent': 'UnityPlayer/6000.3.17f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)',
  accept: '*/*',
  'accept-encoding': 'deflate, gzip',
  'x-client-platform': 'OSXPlayer',
  'x-client-version': '4.2.0.1854',
  'x-client': 'worm',
  'x-unity-version': '6000.3.17f1',
};

async function authenticate(): Promise<AuthenticationData> {
  const response = await fetch(authUrl, {
    method: 'POST',
    headers: {
      ...commonHeaders,
      'content-type': 'application/x-www-form-urlencoded',
      'x-unity-version': '6000.3.17f1',
    },
    body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&format=${encodeURIComponent(format)}&deviceID=${encodeURIComponent(deviceId)}`,
  });
  console.log(`Authenticating with username: ${username}, password: ${password.slice(0, 2)}**, deviceID: ${deviceId}, format: ${format}`);

  return await response.json() as AuthenticationData;
}

async function getGames(authToken: string): Promise<GamesData> {
  const headers = {
    ...commonHeaders,
    dwd_platform_token: authToken,
  };
  console.log('headers', headers)
  // return null as unknown as GamesData; // Placeholder return value, replace with actual fetch call when ready
  const response = await fetch(duneGameUrl, {
    method: 'GET',
    headers,
  });

  return await response.json() as GamesData;
}

async function main(): Promise<void> {
  const authData = await authenticate();
  const authDataString = JSON.stringify(authData);

  if (authData) {
    const gamesData = await getGames(authDataString);
    console.log('Games Data:', gamesData);
  } else {
    console.error('Authentication failed. No token received.');
  }
}

main().catch((error: unknown) => {
  console.error('Error:', error);
  process.exitCode = 1;
});
