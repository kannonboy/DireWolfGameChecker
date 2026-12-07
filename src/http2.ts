import { connect, constants, type OutgoingHttpHeaders } from 'node:http2';
import { gunzipSync, inflateSync } from 'node:zlib';

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * Sends one request over HTTP/2 with exactly the headers given, in the order given.
 *
 * Unlike fetch (undici), node:http2 adds nothing beyond the :method/:path/:scheme/:authority
 * pseudo-headers: no host, connection, accept-language or sec-fetch-mode. That lets us match
 * the UnityWebRequest/libcurl capture header-for-header.
 */
export function http2Request(
  url: string,
  method: string,
  headers: ReadonlyArray<readonly [string, string]>,
  body?: string,
): Promise<RawResponse> {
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
        const raw = Buffer.concat(chunks);
        const encoding = String(responseHeaders['content-encoding'] ?? '').toLowerCase();
        const decoded =
          encoding === 'gzip' ? gunzipSync(raw) : encoding === 'deflate' ? inflateSync(raw) : raw;
        resolve({ status, headers: responseHeaders, body: decoded.toString('utf-8') });
      } catch (err) {
        reject(err);
      }
    });

    if (body !== undefined) req.end(body);
  });
}
