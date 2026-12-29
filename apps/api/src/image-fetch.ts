import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent, fetch as undiciFetch } from 'undici';
import { hasImageSignature, ImgBBRejectedError } from './image-upload.js';

const MAX_BYTES = 5 * 1024 * 1024;

const ALLOWED_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

export class RemoteImageError extends Error {
  readonly code: 'BAD_URL' | 'BLOCKED_HOST' | 'TOO_LARGE' | 'NOT_IMAGE';

  constructor(code: RemoteImageError['code'], message: string) {
    super(message);
    this.name = 'RemoteImageError';
    this.code = code;
  }
}

// Pure mapping from a thrown value to the HTTP response the image-from-url
// handler sends. Kept side-effect-free and exported so it can be unit-tested
// without an Express request. Any value that is neither a RemoteImageError nor
// an ImgBBRejectedError maps to a 502 IMAGE_FETCH_FAILED, so nothing a throw
// can carry ever reaches a 500.
export function remoteImageErrorResponse(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (err instanceof RemoteImageError) {
    const mapped = {
      BAD_URL: [400, 'INVALID_URL', 'Provide a valid image URL.'],
      BLOCKED_HOST: [400, 'BLOCKED_HOST', 'That image host is not allowed.'],
      TOO_LARGE: [413, 'IMAGE_TOO_LARGE', 'Images must be 5 MB or smaller.'],
      NOT_IMAGE: [415, 'UNSUPPORTED_IMAGE_TYPE', 'Use a PNG, JPEG, or WebP image.'],
    } as const;
    const [status, code, message] = mapped[err.code];
    return { status, code, message };
  }
  if (err instanceof ImgBBRejectedError) {
    return {
      status: 502,
      code: 'IMAGE_PROVIDER_FAILED',
      message: 'ImgBB could not store the image. Retry the upload.',
    };
  }
  return {
    status: 502,
    code: 'IMAGE_FETCH_FAILED',
    message: 'The image could not be fetched. Check the URL and try again.',
  };
}

function isBlockedIPv4(octets: readonly number[]): boolean {
  const [a, b] = octets;
  if (a === undefined || b === undefined) return true;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (incl. metadata)
  if (a === 0) return true; // 0.0.0.0/8 "this" network
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  return false;
}

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

// Expand an IPv6 string (with optional embedded IPv4) to 16 bytes.
function parseIPv6(ip: string): number[] | null {
  let text = ip;
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone); // strip scope id

  const halves = text.split('::');
  if (halves.length > 2) return null;

  const toGroups = (segment: string): number[] | null => {
    if (segment === '') return [];
    const groups: number[] = [];
    const pieces = segment.split(':');
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      if (piece === undefined) return null;
      if (piece.includes('.')) {
        // Embedded IPv4 (only valid as the final piece).
        if (i !== pieces.length - 1) return null;
        const v4 = parseIPv4(piece);
        if (v4 === null) return null;
        groups.push((v4[0]! << 8) | v4[1]!);
        groups.push((v4[2]! << 8) | v4[3]!);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(piece)) return null;
        groups.push(parseInt(piece, 16));
      }
    }
    return groups;
  };

  let groups: number[];
  if (halves.length === 2) {
    const head = toGroups(halves[0]!);
    const tail = toGroups(halves[1]!);
    if (head === null || tail === null) return null;
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return null;
    groups = [...head, ...new Array<number>(missing).fill(0), ...tail];
  } else {
    const all = toGroups(text);
    if (all === null) return null;
    groups = all;
  }
  if (groups.length !== 8) return null;

  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push((group >> 8) & 0xff, group & 0xff);
  }
  return bytes;
}

export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const octets = parseIPv4(ip);
    // Fail closed: an address we cannot parse is treated as blocked.
    return octets === null ? true : isBlockedIPv4(octets);
  }
  if (kind === 6) {
    const bytes = parseIPv6(ip);
    if (bytes === null) return true; // fail closed

    const allZeroUpTo = (end: number): boolean =>
      bytes.slice(0, end).every((b) => b === 0);

    // ::  (unspecified)
    if (bytes.every((b) => b === 0)) return true;
    // ::1 (loopback)
    if (allZeroUpTo(15) && bytes[15] === 1) return true;
    // IPv4-mapped ::ffff:a.b.c.d  -> evaluate the embedded IPv4
    if (allZeroUpTo(10) && bytes[10] === 0xff && bytes[11] === 0xff) {
      return isBlockedIPv4([bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!]);
    }
    // NAT64 well-known prefix 64:ff9b::/96 -> evaluate the embedded IPv4.
    // A dual-stack resolver can hand back such an address for an internal
    // host, so the embedded low-32-bit IPv4 must be range-checked.
    if (
      bytes[0] === 0x00 &&
      bytes[1] === 0x64 &&
      bytes[2] === 0xff &&
      bytes[3] === 0x9b &&
      bytes.slice(4, 12).every((b) => b === 0)
    ) {
      return isBlockedIPv4([bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!]);
    }
    // IPv4-compatible ::/96 (high 96 bits zero) -> evaluate the embedded IPv4.
    // :: (unspecified) and ::1 (loopback) are already handled above, so any
    // remaining ::a.b.c.d is a deprecated IPv4-compatible address whose
    // embedded IPv4 must be range-checked (e.g. ::127.0.0.1 -> loopback).
    if (allZeroUpTo(12)) {
      return isBlockedIPv4([bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!]);
    }
    // fc00::/7 (unique-local)
    if ((bytes[0]! & 0xfe) === 0xfc) return true;
    // fe80::/10 (link-local)
    if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
    return false;
  }
  // Not a recognizable IP literal: fail closed.
  return true;
}

async function defaultLookup(host: string): Promise<string[]> {
  const results = await dnsLookup(host, { all: true });
  return results.map((entry) => entry.address);
}

// Pins the real connection to IP addresses we have vetted. The pre-check in
// fetchRemoteImage and the actual connection each resolve DNS independently;
// without this a hostile resolver could answer the pre-check with a public IP
// and then hand the socket an internal one (DNS-rebinding TOCTOU). undici's
// connect.lookup runs the resolution that the connection actually uses, and we
// reject the connection if ANY resolved address is blocked (or none resolve),
// so check and connect share one resolution.
//
// The `resolve` seam is injectable so a test can prove, without a socket or
// real DNS, that undici's fetch honors this dispatcher's lookup: a stub
// resolver returning a blocked IP must make `fetch(..., { dispatcher })` reject.
export function buildPinnedDispatcher(
  resolve: (host: string) => Promise<string[]> = defaultLookup,
): Agent {
  return new Agent({
    connect: {
      lookup: (hostname, options, callback) => {
        resolve(hostname).then(
          (addresses) => {
            if (
              addresses.length === 0 ||
              addresses.some((address) => isBlockedAddress(address))
            ) {
              callback(
                new RemoteImageError(
                  'BLOCKED_HOST',
                  'Host resolves to a blocked address.',
                ),
                '',
              );
              return;
            }
            // Honor whichever shape the caller asked for: the all-addresses
            // array (Happy Eyeballs) or a single vetted address + family.
            if (options.all) {
              callback(
                null,
                addresses.map((address) => ({
                  address,
                  family: isIP(address) === 6 ? 6 : 4,
                })),
              );
            } else {
              const first = addresses[0]!;
              callback(null, first, isIP(first) === 6 ? 6 : 4);
            }
          },
          (error: Error) => callback(error, ''),
        );
      },
    },
  });
}

function toAllowedMediaType(contentType: string | null): AllowedMediaType | null {
  if (contentType === null) return null;
  const value = contentType.split(';')[0]?.trim().toLowerCase();
  return ALLOWED_MEDIA_TYPES.find((type) => type === value) ?? null;
}

async function readCapped(response: Response): Promise<Buffer> {
  const body = response.body;
  if (body === null) {
    throw new RemoteImageError('NOT_IMAGE', 'Response had no body.');
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new RemoteImageError(
        'TOO_LARGE',
        `Remote image exceeds the ${MAX_BYTES}-byte limit.`,
      );
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function fetchRemoteImage(
  url: string,
  deps?: { fetchImpl?: typeof fetch; lookup?: (host: string) => Promise<string[]> },
): Promise<{ bytes: Buffer; mediaType: AllowedMediaType }> {
  // Use undici's OWN fetch (not the runtime-bundled global fetch) so it pairs
  // with the undici `Agent` dispatcher below from the SAME undici version. The
  // deployed runtime (node:22-slim) bundles an older undici whose global fetch
  // rejects a dispatcher built from the installed undici ("invalid
  // onRequestStart method"); pinning to the installed undici avoids that.
  const fetchImpl = deps?.fetchImpl ?? (undiciFetch as unknown as typeof fetch);
  const lookup = deps?.lookup ?? defaultLookup;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RemoteImageError('BAD_URL', 'URL could not be parsed.');
  }
  if (parsed.protocol !== 'https:') {
    throw new RemoteImageError('BAD_URL', 'Only https URLs are allowed.');
  }

  // Resolve the host and reject if any address is blocked. If the host is
  // itself an IP literal, check it directly rather than trusting it.
  // IPv6 literals arrive bracketed (e.g. "[::1]"); strip the brackets so
  // net.isIP/isBlockedAddress see the bare address.
  const host = parsed.hostname;
  const hostForCheck =
    host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (isIP(hostForCheck) !== 0) {
    if (isBlockedAddress(hostForCheck)) {
      throw new RemoteImageError('BLOCKED_HOST', 'Host resolves to a blocked address.');
    }
  } else {
    const addresses = await lookup(host);
    if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
      throw new RemoteImageError('BLOCKED_HOST', 'Host resolves to a blocked address.');
    }
  }

  // Pin the connection to vetted IPs on the real path only. Injected fetchImpl
  // (tests) does not get a dispatcher, so those paths are unaffected.
  const dispatcher =
    deps?.fetchImpl === undefined ? buildPinnedDispatcher() : undefined;
  try {
    // redirect: 'error' makes undici's fetch reject any redirect, so
    // an allowed host cannot 302 to an internal one. The injected fetchImpl in
    // tests does not exercise this property.
    const response = await fetchImpl(parsed.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      // The global fetch's RequestInit types `dispatcher` via `undici-types`,
      // a separate declaration from the installed `undici`; the cast bridges
      // the two structurally-identical Dispatcher types.
      ...(dispatcher
        ? {
            dispatcher:
              dispatcher as unknown as NonNullable<RequestInit['dispatcher']>,
          }
        : {}),
    });

    const mediaType = toAllowedMediaType(response.headers.get('content-type'));
    if (mediaType === null) {
      throw new RemoteImageError('NOT_IMAGE', 'Unsupported content type.');
    }

    const bytes = await readCapped(response);
    if (!hasImageSignature(bytes, mediaType)) {
      throw new RemoteImageError(
        'NOT_IMAGE',
        'Bytes do not match an image signature.',
      );
    }

    return { bytes, mediaType };
  } finally {
    // Per-call agent: tear it down so it does not keep sockets alive.
    if (dispatcher) void dispatcher.destroy();
  }
}
