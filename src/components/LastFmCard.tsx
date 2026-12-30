import { useEffect, useState } from 'react';
import { ExternalLink, LogOut, Music2, RefreshCw } from 'lucide-react';
import { LASTFM_CREATE_APP_URL } from '../lib/lastfm/lastfmClient';
import {
  STORAGE_KEYS,
  sendRuntimeMessage,
  useSuperMusicStore,
} from '../shared/store';
import type {
  LastFmActionResponse,
  LastFmAuthResponse,
  LastFmScrobbleEntry,
} from '../shared/types';
import { ToggleSwitch } from './UiPrimitives';
import { Button, Card, Input } from './ui';

interface LastFmCardProps {
  overlayStyle?: boolean;
}

const PERCENT_OPTIONS = [50, 75, 100] as const;

export function LastFmCard({ overlayStyle = false }: LastFmCardProps) {
  const lastFm = useSuperMusicStore((s) => s.settings.utilities.lastFm);
  const updateLastFm = useSuperMusicStore((s) => s.updateLastFm);

  const [apiKeyInput, setApiKeyInput] = useState(lastFm.apiKey);
  const [apiSecretInput, setApiSecretInput] = useState(lastFm.apiSecret);
  const [pendingToken, setPendingToken] = useState('');
  const [authUrl, setAuthUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [queueCount, setQueueCount] = useState(0);

  const isConnected = Boolean(lastFm.sessionKey);

  useEffect(() => {
    setApiKeyInput((prev) => (prev ? prev : lastFm.apiKey));
  }, [lastFm.apiKey]);

  useEffect(() => {
    setApiSecretInput((prev) => (prev ? prev : lastFm.apiSecret));
  }, [lastFm.apiSecret]);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;

    const readCount = () => {
      chrome.storage.local.get([STORAGE_KEYS.LASTFM_QUEUE], (res) => {
        const raw = res[STORAGE_KEYS.LASTFM_QUEUE];
        setQueueCount(Array.isArray(raw) ? raw.length : 0);
      });
    };
    readCount();

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      const change = changes[STORAGE_KEYS.LASTFM_QUEUE];
      if (!change) return;
      const next = change.newValue as LastFmScrobbleEntry[] | undefined;
      setQueueCount(Array.isArray(next) ? next.length : 0);
    };

    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  const handleStartAuth = async () => {
    const apiKey = apiKeyInput.trim();
    const apiSecret = apiSecretInput.trim();
    if (!apiKey || !apiSecret) {
      setErrorMsg('Enter both your Last.fm API key and shared secret.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await sendRuntimeMessage<LastFmAuthResponse>({
        type: 'LASTFM_GET_TOKEN',
        apiKey,
        apiSecret,
      });
      if (!res?.ok || !res.token) {
        setErrorMsg(res?.ok === false ? res.error : 'Could not reach Last.fm.');
        return;
      }
      setPendingToken(res.token);
      setAuthUrl(res.authUrl ?? '');
      setStatusMsg('Approve SuperMusic in the Last.fm tab, then click Finish.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteAuth = async () => {
    const apiKey = apiKeyInput.trim();
    const apiSecret = apiSecretInput.trim();
    if (!pendingToken) {
      setErrorMsg('Click Connect Last.fm first.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await sendRuntimeMessage<LastFmAuthResponse>({
        type: 'LASTFM_COMPLETE_AUTH',
        apiKey,
        apiSecret,
        token: pendingToken,
      });
      if (!res?.ok) {
        setErrorMsg(
          res?.ok === false
            ? res.error
            : 'Could not finish Last.fm authorization.'
        );
        return;
      }
      setPendingToken('');
      setAuthUrl('');
      setStatusMsg(
        res.username
          ? `Connected as ${res.username}.`
          : 'Connected to Last.fm.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await sendRuntimeMessage<LastFmActionResponse>({
        type: 'LASTFM_DISCONNECT',
      });
      setPendingToken('');
      setAuthUrl('');
      setStatusMsg('Disconnected from Last.fm.');
    } finally {
      setBusy(false);
    }
  };

  const handleFlushQueue = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await sendRuntimeMessage<LastFmActionResponse>({
        type: 'LASTFM_FLUSH_QUEUE',
      });
      if (res?.ok) {
        const flushed = res.flushed ?? 0;
        setStatusMsg(
          flushed > 0
            ? `Synced ${flushed} queued scrobble${flushed === 1 ? '' : 's'}.`
            : 'No queued scrobbles left.'
        );
      } else if (res?.ok === false) {
        setErrorMsg(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  if (overlayStyle) {
    return (
      <div className="sm-ytm-lastfm-box">
        <div className="sm-ytm-lastfm-head">
          <div>
            <div className="sm-ytm-srow-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Music2 size={14} />
              <span>Last.fm Scrobbling</span>
            </div>
            <div className="sm-ytm-srow-sub">
              {isConnected
                ? `Connected as ${lastFm.username || 'Last.fm user'} • Opt-in, stored locally`
                : 'Optional: supply your own Last.fm API key & secret to scrobble plays'}
            </div>
          </div>
          {isConnected && (
            <button
              type="button"
              role="switch"
              aria-checked={lastFm.enabled}
              aria-label="Enable Last.fm scrobbling"
              className={`sm-ytm-switch ${lastFm.enabled ? 'sm-ytm-switch--on' : ''}`}
              onClick={() => updateLastFm({ enabled: !lastFm.enabled })}
            >
              <span className="sm-ytm-switch-knob" />
            </button>
          )}
        </div>

        {!isConnected ? (
          <>
            <div className="sm-ytm-lastfm-inputs">
              <input
                type="text"
                className="sm-ytm-input sm-ytm-input--full"
                placeholder="Last.fm API Key"
                value={apiKeyInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setApiKeyInput(e.target.value)}
                onBlur={() => updateLastFm({ apiKey: apiKeyInput.trim() })}
              />
              <input
                type="password"
                className="sm-ytm-input sm-ytm-input--full"
                placeholder="Last.fm Shared Secret"
                value={apiSecretInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setApiSecretInput(e.target.value)}
                onBlur={() => updateLastFm({ apiSecret: apiSecretInput.trim() })}
              />
            </div>

            <div className="sm-ytm-lastfm-actions">
              <button
                type="button"
                className="sm-ytm-btn sm-ytm-btn--tonal"
                disabled={busy || !apiKeyInput.trim() || !apiSecretInput.trim()}
                onClick={() => void handleStartAuth()}
              >
                {pendingToken ? 'Re-open Approval' : 'Connect Last.fm'}
              </button>
              {pendingToken && (
                <button
                  type="button"
                  className="sm-ytm-btn sm-ytm-btn--primary"
                  disabled={busy}
                  onClick={() => void handleCompleteAuth()}
                >
                  Finish Connecting
                </button>
              )}
              <a
                href={LASTFM_CREATE_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sm-ytm-lastfm-link"
              >
                Get API key <ExternalLink size={12} />
              </a>
            </div>
            {authUrl && pendingToken && (
              <div className="sm-ytm-srow-sub">
                If no tab opened,{' '}
                <a
                  href={authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sm-ytm-lastfm-link"
                >
                  open Last.fm approval page
                </a>
                .
              </div>
            )}
          </>
        ) : (
          <>
            <div className="sm-ytm-lastfm-opts">
              <label className="sm-ytm-lastfm-opt">
                <span>Update Now Playing status</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lastFm.scrobbleNowPlaying}
                  aria-label="Update Now Playing status"
                  className={`sm-ytm-switch ${lastFm.scrobbleNowPlaying ? 'sm-ytm-switch--on' : ''}`}
                  onClick={() =>
                    updateLastFm({
                      scrobbleNowPlaying: !lastFm.scrobbleNowPlaying,
                    })
                  }
                >
                  <span className="sm-ytm-switch-knob" />
                </button>
              </label>

              <div className="sm-ytm-lastfm-opt">
                <span>Scrobble threshold (capped at 4 min)</span>
                <div className="sm-ytm-chip-row">
                  {PERCENT_OPTIONS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`sm-ytm-chip ${
                        lastFm.scrobblePercent === pct
                          ? 'sm-ytm-chip--active'
                          : ''
                      }`}
                      onClick={() => updateLastFm({ scrobblePercent: pct })}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="sm-ytm-lastfm-actions">
              {queueCount > 0 && (
                <button
                  type="button"
                  className="sm-ytm-btn sm-ytm-btn--tonal"
                  disabled={busy}
                  onClick={() => void handleFlushQueue()}
                >
                  <RefreshCw size={13} />
                  <span>Retry queue ({queueCount})</span>
                </button>
              )}
              <button
                type="button"
                className="sm-ytm-btn sm-ytm-btn--text"
                disabled={busy}
                onClick={() => void handleDisconnect()}
              >
                <LogOut size={13} />
                <span>Disconnect</span>
              </button>
            </div>
          </>
        )}

        {statusMsg && <div className="sm-ytm-lastfm-note">{statusMsg}</div>}
        {errorMsg && <div className="sm-ytm-lastfm-error">{errorMsg}</div>}
      </div>
    );
  }

  return (
    <Card className="space-y-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
          <Music2 size={14} className="text-[var(--muted-foreground)]" />
          <span>Last.fm Scrobbling</span>
        </div>
        {isConnected && (
          <ToggleSwitch
            label="Enable Last.fm scrobbling"
            checked={lastFm.enabled}
            onChange={(enabled) => updateLastFm({ enabled })}
          />
        )}
      </div>

      {!isConnected ? (
        <>
          <p className="text-[11px] leading-relaxed text-[var(--muted-foreground)]">
            Opt-in only. Enter your own Last.fm API key &amp; shared secret
            (stored locally in your browser).
          </p>
          <div className="space-y-1.5">
            <Input
              type="text"
              value={apiKeyInput}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setApiKeyInput(e.target.value)}
              onBlur={() => updateLastFm({ apiKey: apiKeyInput.trim() })}
              placeholder="Last.fm API Key"
              className="w-full"
            />
            <Input
              type="password"
              value={apiSecretInput}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setApiSecretInput(e.target.value)}
              onBlur={() => updateLastFm({ apiSecret: apiSecretInput.trim() })}
              placeholder="Last.fm Shared Secret"
              className="w-full"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="secondary"
              size="xs"
              disabled={busy || !apiKeyInput.trim() || !apiSecretInput.trim()}
              onClick={() => void handleStartAuth()}
            >
              {pendingToken ? 'Re-open Approval' : 'Connect'}
            </Button>
            {pendingToken && (
              <Button
                variant="default"
                size="xs"
                disabled={busy}
                onClick={() => void handleCompleteAuth()}
              >
                Finish
              </Button>
            )}
            <a
              href={LASTFM_CREATE_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Get API key
              <ExternalLink size={11} />
            </a>
          </div>
          {authUrl && pendingToken && (
            <a
              href={authUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-[var(--foreground)] underline underline-offset-2"
            >
              Open Last.fm approval page
              <ExternalLink size={11} />
            </a>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
            <span>Connected as {lastFm.username || 'Last.fm user'}</span>
            {queueCount > 0 && <span>{queueCount} queued</span>}
          </div>
          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[11px] text-[var(--muted-foreground)]">
              Update Now Playing
            </span>
            <ToggleSwitch
              label="Update Now Playing"
              checked={lastFm.scrobbleNowPlaying}
              onChange={(scrobbleNowPlaying) =>
                updateLastFm({ scrobbleNowPlaying })
              }
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {queueCount > 0 && (
              <Button
                variant="secondary"
                size="xs"
                disabled={busy}
                onClick={() => void handleFlushQueue()}
              >
                <RefreshCw size={12} />
                Retry ({queueCount})
              </Button>
            )}
            <Button
              variant="secondary"
              size="xs"
              disabled={busy}
              onClick={() => void handleDisconnect()}
            >
              <LogOut size={12} />
              Disconnect
            </Button>
          </div>
        </>
      )}

      {statusMsg && (
        <p className="text-[11px] text-[var(--muted-foreground)]">{statusMsg}</p>
      )}
      {errorMsg && (
        <p className="text-[11px] text-[var(--destructive-fg)]">{errorMsg}</p>
      )}
    </Card>
  );
}
