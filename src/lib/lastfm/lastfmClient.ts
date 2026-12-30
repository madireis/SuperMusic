import type { LastFmScrobbleEntry } from '../../shared/types';

export const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
export const LASTFM_AUTH_URL = 'https://www.last.fm/api/auth/';
export const LASTFM_CREATE_APP_URL = 'https://www.last.fm/api/account/create';
export const LASTFM_QUEUE_MAX = 50;
export const LASTFM_MAX_THRESHOLD_SEC = 240;

const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
] as const;

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
);

function leftRotate(value: number, shift: number): number {
  return (value << shift) | (value >>> (32 - shift));
}

function toHexLittleEndian(value: number): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ((value >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Pure zero-dependency RFC 1321 MD5 implementation over UTF-8 bytes.
 * Required by Last.fm's API signature (`api_sig`) specification.
 */
export function md5Hex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const origLen = utf8.length;
  const paddedLen = Math.ceil((origLen + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[origLen] = 0x80;

  const bitLen = origLen * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const m = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      m[i] = view.getUint32(offset + i * 4, true);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i++) {
      let f = 0;
      let g = 0;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }

      const nextD = c;
      c = b;
      const sum = (a + f + MD5_K[i]! + m[g]!) | 0;
      b = (b + leftRotate(sum, MD5_SHIFTS[i]!)) | 0;
      a = d;
      d = nextD;
    }

    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }

  return (
    toHexLittleEndian(a0) +
    toHexLittleEndian(b0) +
    toHexLittleEndian(c0) +
    toHexLittleEndian(d0)
  );
}

/**
 * Builds Last.fm `api_sig` MD5 digest over sorted parameter key/value pairs
 * (excluding `format` and `callback`), appended with the user's shared secret.
 */
export function buildLastFmSig(
  params: Record<string, string>,
  apiSecret: string
): string {
  const keys = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback' && k !== 'api_sig')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let canonical = '';
  for (const key of keys) {
    canonical += key + (params[key] ?? '');
  }
  return md5Hex(canonical + apiSecret);
}

export function buildSignedParams(
  method: string,
  extra: Record<string, string>,
  apiKey: string,
  apiSecret: string
): Record<string, string> {
  const base: Record<string, string> = {
    ...extra,
    method,
    api_key: apiKey,
  };
  return {
    ...base,
    api_sig: buildLastFmSig(base, apiSecret),
    format: 'json',
  };
}

export function buildAuthUrl(apiKey: string, token: string): string {
  const query = new URLSearchParams({
    api_key: apiKey,
    token,
  });
  return `${LASTFM_AUTH_URL}?${query.toString()}`;
}

export function formatFormBody(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

export function sanitizeLastFmArtist(artist: string): string {
  return artist.replace(/\s*-\s*topic$/i, '').trim();
}

export function shouldScrobbleTrack(params: {
  durationSec: number;
  listenedSec: number;
  scrobblePercent: number;
  minDurationSec: number;
}): boolean {
  const { durationSec, listenedSec, scrobblePercent, minDurationSec } = params;
  if (!Number.isFinite(durationSec) || !Number.isFinite(listenedSec)) {
    return false;
  }
  const minDur = Number.isFinite(minDurationSec) ? Math.max(0, minDurationSec) : 30;
  if (durationSec < minDur || listenedSec <= 0) {
    return false;
  }
  const clampedPct = Number.isFinite(scrobblePercent)
    ? Math.max(25, Math.min(100, scrobblePercent))
    : 50;
  const threshold = Math.min(
    durationSec * (clampedPct / 100),
    LASTFM_MAX_THRESHOLD_SEC
  );
  return listenedSec >= threshold;
}

export function createScrobblePayload(params: {
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  startedAtSec: number;
}): LastFmScrobbleEntry | null {
  const title = params.title.trim();
  const artist = sanitizeLastFmArtist(params.artist);
  if (!title || !artist || title.toLowerCase() === 'ready for music') {
    return null;
  }
  const durationSec =
    Number.isFinite(params.durationSec) && params.durationSec > 0
      ? Math.round(params.durationSec)
      : 0;
  const timestamp =
    Number.isFinite(params.startedAtSec) && params.startedAtSec > 0
      ? Math.floor(params.startedAtSec)
      : Math.floor(Date.now() / 1000);

  return {
    title,
    artist,
    album: params.album.trim(),
    durationSec,
    timestamp,
  };
}

export function appendScrobbleQueue(
  queue: LastFmScrobbleEntry[],
  entry: LastFmScrobbleEntry,
  max = LASTFM_QUEUE_MAX
): LastFmScrobbleEntry[] {
  const limit = Math.max(1, Math.floor(max));
  const next = [...queue, entry];
  if (next.length <= limit) return next;
  return next.slice(next.length - limit);
}

/**
 * Returns true when a failed scrobble should remain queued for retry.
 */
export function isRetryableLastFmError(
  errorCode?: number,
  httpStatus?: number
): boolean {
  if (httpStatus === 429 || (typeof httpStatus === 'number' && httpStatus >= 500)) {
    return true;
  }
  return errorCode === 11 || errorCode === 16 || errorCode === 29;
}

export function isInvalidSessionError(errorCode?: number): boolean {
  return errorCode === 9;
}
