import {
  createScrobblePayload,
  sanitizeLastFmArtist,
  shouldScrobbleTrack,
} from '../../lib/lastfm/lastfmClient';
import type { LifecycleModule } from '../../shared/safeRun';
import { sendRuntimeMessage, useSuperMusicStore } from '../../shared/store';
import { getPlaybackTiming, getVideoElement, isAdPlaying } from '../dom/ytmSelectors';

const TICK_INTERVAL_MS = 1000;
const NOW_PLAYING_DELAY_SEC = 3;

export class LastFmScrobbler implements LifecycleModule {
  private intervalId: number | null = null;
  private currentTrackSig = '';
  private startedAtSec = 0;
  private lastTrackTime = 0;
  private lastTickWallMs = 0;
  private listenedSec = 0;
  private nowPlayingSent = false;
  private scrobbled = false;

  start(): void {
    this.lastTickWallMs = Date.now();
    this.intervalId = window.setInterval(() => {
      this.tick();
    }, TICK_INTERVAL_MS);
  }

  destroy(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private resetPlay(sig: string, nowMs: number, currentTime: number): void {
    this.currentTrackSig = sig;
    this.startedAtSec = Math.floor(nowMs / 1000);
    this.lastTrackTime = currentTime;
    this.lastTickWallMs = nowMs;
    this.listenedSec = 0;
    this.nowPlayingSent = false;
    this.scrobbled = false;
  }

  private tick(): void {
    const nowMs = Date.now();
    const store = useSuperMusicStore.getState();
    const lastFm = store.settings.utilities.lastFm;

    if (
      !lastFm.enabled ||
      !lastFm.sessionKey ||
      !lastFm.apiKey ||
      !lastFm.apiSecret
    ) {
      this.lastTickWallMs = nowMs;
      return;
    }

    if (isAdPlaying()) {
      this.lastTickWallMs = nowMs;
      return;
    }

    const video = getVideoElement();
    if (!video || video.paused || video.ended) {
      this.lastTickWallMs = nowMs;
      return;
    }

    const { title, artist, album, videoId, duration: metaDuration } =
      store.nowPlaying;
    const cleanTitle = title.trim();
    const cleanArtist = sanitizeLastFmArtist(artist);
    if (
      !cleanTitle ||
      !cleanArtist ||
      cleanTitle.toLowerCase() === 'ready for music'
    ) {
      this.lastTickWallMs = nowMs;
      return;
    }

    const timing = getPlaybackTiming(video);
    const currentTime = timing.currentTime;
    const durationSec = timing.duration > 0 ? timing.duration : metaDuration;

    const sig = `${videoId ?? ''}::${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
    if (sig !== this.currentTrackSig) {
      this.resetPlay(sig, nowMs, currentTime);
      return;
    }

    // Handle repeat-one / manual restart once track loops back near 0
    if (
      currentTime < 5 &&
      this.lastTrackTime > 20 &&
      (this.scrobbled || this.listenedSec > 20)
    ) {
      this.resetPlay(sig, nowMs, currentTime);
      return;
    }

    const wallDelta = Math.min(
      2.5,
      Math.max(0, (nowMs - this.lastTickWallMs) / 1000)
    );
    const timeDelta = currentTime - this.lastTrackTime;
    this.lastTickWallMs = nowMs;
    this.lastTrackTime = currentTime;

    // Count only forward real playback (ignore seeks and stalls)
    if (timeDelta >= 0 && timeDelta <= 4) {
      this.listenedSec += wallDelta;
    }

    if (
      lastFm.scrobbleNowPlaying &&
      !this.nowPlayingSent &&
      this.listenedSec >= NOW_PLAYING_DELAY_SEC
    ) {
      this.nowPlayingSent = true;
      void sendRuntimeMessage({
        type: 'LASTFM_NOW_PLAYING',
        title: cleanTitle,
        artist: cleanArtist,
        album: album.trim(),
        durationSec: Math.round(durationSec > 0 ? durationSec : 0),
      });
    }

    if (
      !this.scrobbled &&
      shouldScrobbleTrack({
        durationSec,
        listenedSec: this.listenedSec,
        scrobblePercent: lastFm.scrobblePercent,
        minDurationSec: lastFm.minTrackDurationSec,
      })
    ) {
      const entry = createScrobblePayload({
        title: cleanTitle,
        artist: cleanArtist,
        album,
        durationSec,
        startedAtSec: this.startedAtSec,
      });
      if (entry) {
        this.scrobbled = true;
        void sendRuntimeMessage({
          type: 'LASTFM_SCROBBLE',
          entry,
        });
      }
    }
  }
}
