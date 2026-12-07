/**
 * Generates a value for DW_DEVICEID without capturing traffic: a v5 UUID (RFC 9562, SHA-1)
 * derived from 16 random bytes.
 *
 * Usage:
 *   npm run device-id            # lowercase UUID
 *   npm run device-id -- --upper # uppercase UUID
 */
import { createHash, randomBytes } from 'node:crypto';

/** Namespace for the v5 UUID. */
const NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8'; // RFC 9562 URL namespace

function uuidV5(name: Buffer, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name).digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const uuid = uuidV5(randomBytes(16), NAMESPACE);
console.log(`DW_DEVICEID=${process.argv.includes('--upper') ? uuid.toUpperCase() : uuid}`);
