/**
 * Generates a value for DW_DEVICEID without capturing traffic.
 *
 * 1. Makes a realistic Android ID (Settings.Secure.ANDROID_ID): since Android 8 that's 64 random bits,
 *    printed as 16 lowercase hex characters.
 * 2. Derives a name-based v5 UUID (RFC 9562, SHA-1) from it, so the same Android ID always gives the same device ID.
 *
 * Usage:
 *   npm run device-id                       # new random Android ID
 *   npm run device-id -- 3f9a1c0e7b2d4e85   # re-derive from an existing Android ID
 *   npm run device-id -- --upper            # uppercase UUID
 */
import { createHash, randomBytes } from 'node:crypto';

/** Namespace for the v5 UUID. Any fixed UUID works; keep it fixed so derivation is reproducible. */
const NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8'; // RFC 9562 URL namespace

/** The ANDROID_ID many old devices shared (an Android 2.2 bug). Never hand it out. */
const BROKEN_ANDROID_ID = '9774d56d682e549c';

function randomAndroidId(): string {
  let id: string;
  do {
    id = randomBytes(8).toString('hex');
  } while (id === BROKEN_ANDROID_ID);
  return id;
}

function uuidV5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name, 'utf8').digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const args = process.argv.slice(2);
const upper = args.includes('--upper');
const given = args.find((a) => !a.startsWith('--'));

if (given !== undefined && !/^[0-9a-f]{16}$/i.test(given)) {
  console.error(`Not an Android ID (expected 16 hex characters): ${given}`);
  process.exit(1);
}

const androidId = given?.toLowerCase() ?? randomAndroidId();
const uuid = uuidV5(androidId, NAMESPACE);
const deviceId = upper ? uuid.toUpperCase() : uuid;

console.log(`Android ID: ${androidId}`);
console.log(`DW_DEVICEID=${deviceId}`);
