import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect, constants, type OutgoingHttpHeaders } from 'node:http2';
import { gunzipSync, inflateSync } from 'node:zlib';

export type HttpVersion = '1.1' | '2';
export type Headers = ReadonlyArray<readonly [string, string]>;

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * Sends one request with exactly the headers given, in the order given, over the HTTP version given.
 * Header names should be written as the client sends them over HTTP/1.1 (e.g. `User-Agent`);
 * HTTP/2 lowercases them, as the protocol requires.
 */
export function sendRequest(
  version: HttpVersion,
  url: string,
  method: string,
  headers: Headers,
  body?: string,
): Promise<RawResponse> {
  return version === '2' ? http2Request(url, method, headers, body) : http1Request(url, method, headers, body);
}

function decode(raw: Buffer, contentEncoding: unknown): string {
  const encoding = String(contentEncoding ?? '').toLowerCase();
  const decoded = encoding === 'gzip' ? gunzipSync(raw) : encoding === 'deflate' ? inflateSync(raw) : raw;
  return decoded.toString('utf-8');
}

/**
 * HTTP/2 via node:http2. Unlike fetch (undici), it adds nothing beyond the :method/:path/:scheme/:authority
 * pseudo-headers: no host, connection, accept-language or sec-fetch-mode.
 */
function http2Request(url: string, method: string, headers: Headers, body?: string): Promise<RawResponse> {
  const target = new URL(url);

  return new Promise((resolve, reject) => {
    const session = connect(target.origin);
    session.on('error', reject);

    // node:http2 writes headers in object insertion order, pseudo-headers first.
    const outgoing: OutgoingHttpHeaders = {
      [constants.HTTP2_HEADER_METHOD]: method,
      [constants.HTTP2_HEADER_PATH]: `${target.pathname}${target.search}`,
      [constants.HTTP2_HEADER_SCHEME]: target.protocol.replace(':', ''),
      [constants.HTTP2_HEADER_AUTHORITY]: target.host,
    };
    for (const [name, value] of headers) outgoing[name.toLowerCase()] = value;

    const req = session.request(outgoing, { endStream: body === undefined });

    let status = 0;
    let responseHeaders: RawResponse['headers'] = {};
    const chunks: Buffer[] = [];

    req.on('response', (h) => {
      status = Number(h[constants.HTTP2_HEADER_STATUS]);
      responseHeaders = h;
    });
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', (err) => {
      session.close();
      reject(err);
    });
    req.on('end', () => {
      session.close();
      try {
        resolve({ status, headers: responseHeaders, body: decode(Buffer.concat(chunks), responseHeaders['content-encoding']) });
      } catch (err) {
        reject(err);
      }
    });

    if (body !== undefined) req.end(body);
  });
}

/**
 * HTTP/1.1 via node:https. Header names keep their case and order; Host goes first, as libcurl sends it.
 * The Connection header Node would append is removed, so nothing is sent that isn't listed.
 */
function http1Request(url: string, method: string, headers: Headers, body?: string): Promise<RawResponse> {
  const target = new URL(url);

  return new Promise((resolve, reject) => {
    const outgoing: Record<string, string> = { Host: target.host };
    for (const [name, value] of headers) outgoing[name] = value;

    const send = target.protocol === 'http:' ? httpRequest : httpsRequest;
    const req = send(target, { method, headers: outgoing }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: decode(Buffer.concat(chunks), res.headers['content-encoding']) });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.removeHeader('Connection');
    req.on('error', reject);
    req.end(body);
  });
}
