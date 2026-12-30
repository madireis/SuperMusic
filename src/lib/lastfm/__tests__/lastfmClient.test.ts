import { describe, expect, it } from 'vitest';
import {
  appendScrobbleQueue,
  buildAuthUrl,
  buildLastFmSig,
  buildSignedParams,
  createScrobblePayload,
  isInvalidSessionError,
  isRetryableLastFmError,
  md5Hex,
  sanitizeLastFmArtist,
  shouldScrobbleTrack,
} from '../lastfmClient';

describe('lastfmClient', () => {
  it('computes RFC 1321 MD5 test vectors accurately', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('a')).toBe('0cc175b9c0f1b6a831c399e269772661');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(md5Hex('abcdefghijklmnopqrstuvwxyz')).toBe(
      'c3fcd3d76192e4007dfb496cca67e13b'
    );
    // Multi-byte UTF-8 input produces a valid 32-char lowercase hex digest distinct from ASCII-truncated bytes
    const utf8Digest = md5Hex('café');
    expect(utf8Digest).toMatch(/^[0-9a-f]{32}$/);
    expect(utf8Digest).not.toBe(md5Hex('cafe'));
  });

  it('sorts parameters lexicographically and excludes format/callback/api_sig when signing', () => {
    const secret = 'mysecret';
    const sigA = buildLastFmSig(
      {
        method: 'auth.getSession',
        token: 'tok123',
        api_key: 'key456',
        format: 'json',
        callback: 'cb',
        api_sig: 'stale',
      },
      secret
    );
    const sigB = buildLastFmSig(
      {
        api_key: 'key456',
        method: 'auth.getSession',
        token: 'tok123',
      },
      secret
    );
    expect(sigA).toBe(sigB);
    expect(sigA).toBe(md5Hex('api_keykey456methodauth.getSessiontokentok123mysecret'));

    const signed = buildSignedParams(
      'track.scrobble',
      { artist: 'Daft Punk', track: 'One More Time' },
      'key456',
      secret
    );
    expect(signed.format).toBe('json');
    expect(signed.api_sig).toBe(
      md5Hex(
        'api_keykey456artistDaft Punkmethodtrack.scrobbletrackOne More Timemysecret'
      )
    );
  });

  it('builds properly encoded Last.fm auth URLs', () => {
    expect(buildAuthUrl('abc123', 'tok+with=chars')).toBe(
      'https://www.last.fm/api/auth/?api_key=abc123&token=tok%2Bwith%3Dchars'
    );
  });

  it('strips trailing - Topic suffix from YouTube Music artist names', () => {
    expect(sanitizeLastFmArtist('The Weeknd - Topic')).toBe('The Weeknd');
    expect(sanitizeLastFmArtist('Frank Ocean  -  topic')).toBe('Frank Ocean');
    expect(sanitizeLastFmArtist('Daft Punk')).toBe('Daft Punk');
  });

  it('enforces duration minimum, percentage threshold, and 4-minute cap', () => {
    // Shorter than 30s should never scrobble
    expect(
      shouldScrobbleTrack({
        durationSec: 25,
        listenedSec: 25,
        scrobblePercent: 50,
        minDurationSec: 30,
      })
    ).toBe(false);

    // 200s track at 50% requires 100s
    expect(
      shouldScrobbleTrack({
        durationSec: 200,
        listenedSec: 99,
        scrobblePercent: 50,
        minDurationSec: 30,
      })
    ).toBe(false);
    expect(
      shouldScrobbleTrack({
        durationSec: 200,
        listenedSec: 100,
        scrobblePercent: 50,
        minDurationSec: 30,
      })
    ).toBe(true);

    // 600s (10-min) track at 50% caps at 240s (4 min)
    expect(
      shouldScrobbleTrack({
        durationSec: 600,
        listenedSec: 239,
        scrobblePercent: 50,
        minDurationSec: 30,
      })
    ).toBe(false);
    expect(
      shouldScrobbleTrack({
        durationSec: 600,
        listenedSec: 240,
        scrobblePercent: 50,
        minDurationSec: 30,
      })
    ).toBe(true);
  });

  it('creates clean scrobble payloads and ignores placeholder tracks', () => {
    expect(
      createScrobblePayload({
        title: 'Ready for Music',
        artist: 'Open YouTube Music to start',
        album: '',
        durationSec: 0,
        startedAtSec: 1700000000,
      })
    ).toBeNull();

    expect(
      createScrobblePayload({
        title: '  Midnight City ',
        artist: 'M83 - Topic',
        album: ' Hurry Up, We’re Dreaming ',
        durationSec: 243.6,
        startedAtSec: 1700000123.9,
      })
    ).toEqual({
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up, We’re Dreaming',
      durationSec: 244,
      timestamp: 1700000123,
    });
  });

  it('caps offline scrobble queue at max entries by dropping oldest', () => {
    let queue = Array.from({ length: 50 }, (_, i) => ({
      title: `Track ${i}`,
      artist: 'Artist',
      album: '',
      durationSec: 180,
      timestamp: 1000 + i,
    }));
    queue = appendScrobbleQueue(queue, {
      title: 'Track 50',
      artist: 'Artist',
      album: '',
      durationSec: 180,
      timestamp: 1050,
    });
    expect(queue).toHaveLength(50);
    expect(queue[0]?.title).toBe('Track 1');
    expect(queue[49]?.title).toBe('Track 50');
  });

  it('classifies retryable and invalid-session Last.fm errors', () => {
    expect(isRetryableLastFmError(11, 200)).toBe(true);
    expect(isRetryableLastFmError(16, 200)).toBe(true);
    expect(isRetryableLastFmError(29, 200)).toBe(true);
    expect(isRetryableLastFmError(undefined, 503)).toBe(true);
    expect(isRetryableLastFmError(undefined, 429)).toBe(true);
    expect(isRetryableLastFmError(6, 200)).toBe(false);
    expect(isInvalidSessionError(9)).toBe(true);
    expect(isInvalidSessionError(10)).toBe(false);
  });
});
