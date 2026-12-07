# DireWolfGameChecker

Lists your active online games for DireWolf titles (Dune: Imperium, Ark Nova, Root) by calling the same two endpoints the game clients call, so you can see whose turn it is without opening the game.

## How it works

1. **Log in**: `POST /prod/account/v2/userpassauth` with a form body (`username`, `password`, `format=json`, `deviceID`, in that order). The response is a signed JSON blob (`accountID`, `attributes`, `signature`, …).
2. **Fetch games**: `GET /<Stage>/game/v1/getgames?client=<client>`, sending that login response **verbatim** in the `dwd_platform_token` header. It's not re-serialised, because the signature covers the exact bytes.

Each request copies the mitmproxy captures of the real Unity clients: the same headers, in the same order, with nothing extra. That's why it doesn't use `fetch`: undici adds `accept-language`, `sec-fetch-mode` and `connection`, and only speaks HTTP/1.1. Instead, `src/http.ts` uses `node:http2` or `node:https` directly.

| Game | `x-client` | Client version | Unity | HTTP |
|---|---|---|---|---|
| `dune` (Dune: Imperium) | `worm` | 4.2.0.1854 | 6000.3.17f1 | 2 |
| `ark` (Ark Nova) | `zoo` | 1.3.3.956 | 6000.3.17f1 | 2 |
| `root` (Root) | `tuber` | 2.1.5.2761 | 2022.3.62f2 | 1.1 (Title-Case headers, `Host` first) |

These values live in the `GAMES` table in `src/run.ts`. When a game updates, bump its client version there. For Dune, the version is in `DuneImperium.app/Contents/Info.plist`.

## Usage

```sh
npm install
cp .env.example .env   # then fill in DW_USERNAME, DW_PASSWORD, DW_DEVICEID
npm run dev            # dune (default)
npm run dev -- ark
npm run dev -- root
```

You can also set `DW_GAME` in `.env` instead of passing the game name. Requires Node 22+.

`DW_DEVICEID` is the `deviceID` sent at login. To make one, run:

```sh
npm run device-id            # random Android ID → v5 UUID
npm run device-id -- <id>    # re-derive from an existing 16-hex-char Android ID
```

This creates a realistic Android ID (16 lowercase hex characters, as on Android 8+) and derives a v5 UUID from it, using the URL namespace. Add `--upper` for an uppercase UUID. Keep the Android ID if you want to regenerate the same value later.

You can also copy your real client's `deviceID` from a mitmproxy capture (`hooked.yaml` has `record` and `playback` scripts for each game).

## Secrets

- Credentials come only from `.env`. It's gitignored, and the repo contains no real values.
- The login response is a bearer credential: anyone holding it can call getgames as you until it expires. The script never logs it, and logs mask the device ID and account ID.
- `*.har` captures contain your password and that token. They're gitignored, so don't commit or paste them.
