/** Playback event log for the player overlay and the Playback test screen. */

/** Public sample hosts: the only addresses shown in full */
const PUBLIC_HOSTS = ['media.w3.org', 'test-streams.mux.dev'];

/** Hides the provider's address, username and password: the screen may be photographed */
export function sanitizePlaybackUrl(url) {
  const raw = String(url || '').split(/[?#]/)[0];
  const parts = raw.match(/^[a-z][a-z0-9+.-]*:\/\/([^/]*)(.*)$/i);
  if (!parts) return raw ? '(hidden)' : '';
  if (PUBLIC_HOSTS.indexOf(parts[1].toLowerCase()) >= 0) return raw;
  const xtream = parts[2].match(/\/(movie|series|live)\/[^/]+\/[^/]+\/([^/]+)$/i);
  return xtream ? `(your provider)/${xtream[1]}/***/***/${xtream[2]}` : '(your provider)/***';
}

/** Error text from the TV can contain the full stream address */
export function sanitizeText(value) {
  const text = value && value.message ? value.message : value;
  return String(text == null ? '' : text).replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, sanitizePlaybackUrl);
}

export function detectUrlKind(url) {
  const m = String(url || '')
    .split(/[?#]/)[0]
    .match(/\.(m3u8|mp4|m4v|ts|mkv|avi)$/i);
  if (!m) return 'unknown';
  const ext = m[1].toLowerCase();
  if (ext === 'm3u8') return 'hls';
  return ext === 'm4v' ? 'mp4' : ext;
}

export const EMPTY_DIAGNOSTICS = {
  entries: [],
  context: { url: '', urlKind: 'unknown', playerType: 'unknown', live: false },
};

/** One line of the log, such as "1.2s prepared PLAYING 0:03 of 1:30" */
export function formatDiagnosticsEntry(entry) {
  const sec = (v) => (Number.isFinite(v) ? v.toFixed(1) : 'n/a');
  return [
    `${(entry.t / 1000).toFixed(1)}s`,
    entry.event,
    `state=${entry.state || 'n/a'}`,
    `time=${sec(entry.currentTime)}`,
    `length=${sec(entry.duration)}`,
    entry.detail,
  ]
    .filter(Boolean)
    .join('  ');
}

/** readState returns { state, currentTime, duration } of the engine at that moment */
export function createPlaybackDiagnostics({ limit = 12, onUpdate, readState } = {}) {
  let startedAt = Date.now();
  let entries = [];
  let context = EMPTY_DIAGNOSTICS.context;

  function emit() {
    if (onUpdate) onUpdate({ entries, context });
  }

  return {
    start(url, { playerType, live }) {
      // Entries stay, so a format that failed is still listed while the next one is tried
      startedAt = Date.now();
      context = {
        url: sanitizePlaybackUrl(url),
        urlKind: detectUrlKind(url),
        playerType,
        live: !!live,
      };
      emit();
    },
    log(event, detail = '') {
      if (!onUpdate) return;
      entries = entries
        .concat({ t: Date.now() - startedAt, event, detail: sanitizeText(detail), ...readState() })
        .slice(-limit);
      emit();
    },
  };
}
