import { useEffect, useMemo, useRef, useState } from 'react';
import ScreenHeader from '../components/ScreenHeader';
import { toast } from '../components/Toast';
import { createPlayerController } from '../player/avplay';
import {
  EMPTY_DIAGNOSTICS,
  detectUrlKind,
  formatDiagnosticsEntry,
  sanitizeText,
} from '../player/diagnostics';
import './PlaybackTest.css';

const SAMPLES = [
  { id: 'mp4', label: 'Sample MP4', url: 'https://media.w3.org/2010/05/sintel/trailer.mp4' },
  {
    id: 'ts',
    label: 'Sample TS',
    url: 'https://test-streams.mux.dev/x36xhzz/url_0/url_462/193039199_mp4_h264_aac_hd_7.ts',
  },
  { id: 'hls', label: 'Sample HLS', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
];

function errorText(error) {
  return sanitizeText(error) || 'Unknown playback error';
}

function read(fn) {
  try {
    return fn() || 'unknown';
  } catch (_) {
    return 'unknown';
  }
}

/** Model and versions only: nothing that identifies this one TV */
function tvDetails() {
  const chrome = navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/);
  return [
    ['TV model', read(() => window.webapis.productinfo.getRealModel())],
    [
      'Tizen',
      read(() =>
        window.tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version')
      ),
    ],
    ['Browser engine', chrome ? `Chromium ${chrome[1]}` : 'unknown'],
  ];
}

export default function PlaybackTest({ client, onBack }) {
  const controllerRef = useRef(null);
  const videoRef = useRef(null);
  const runRef = useRef(0);
  const [diagnostics, setDiagnostics] = useState(EMPTY_DIAGNOSTICS);
  const [status, setStatus] = useState('Nothing playing');
  const [vod, setVod] = useState(null);
  const [vodError, setVodError] = useState('');
  const details = useMemo(tvDetails, []);

  useEffect(() => {
    let mounted = true;
    const controller = createPlayerController({
      onDiagnostics: (next) => mounted && setDiagnostics(next),
      onError: (e) => {
        if (mounted) setStatus(`Failed: ${errorText(e)}`);
      },
      onEnded: () => {
        controller.close();
        if (mounted) setStatus('Finished');
      },
      // The video shows through a window in the page, next to the log
      displayRect: () => {
        const r = videoRef.current.getBoundingClientRect();
        // AVPlay always counts in 1920x1080; an HTML5 video uses page pixels
        const scale = controller.hasAvplay() ? 1920 / window.innerWidth : 1;
        return {
          left: Math.round(r.left * scale),
          top: Math.round(r.top * scale),
          width: Math.round(r.width * scale),
          height: Math.round(r.height * scale),
        };
      },
    });
    controllerRef.current = controller;
    return () => {
      mounted = false;
      runRef.current += 1;
      controller.close();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const categories = await client.getVodCategories();
        const first = Array.isArray(categories) && categories[0];
        const streams = await client.getVodStreams(first ? first.category_id : '');
        const movie = Array.isArray(streams) && streams[0];
        if (!movie) throw new Error('No movies available');
        const url = client.movieUrl(movie.stream_id, movie.container_extension);
        if (!cancelled) {
          setVod({
            id: 'provider',
            label: `Your provider: ${movie.name || 'first movie'} (${detectUrlKind(url)})`,
            url,
          });
        }
      } catch (e) {
        if (!cancelled) setVodError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  async function run(test) {
    const controller = controllerRef.current;
    runRef.current += 1;
    const id = runRef.current;
    controller.close();
    setStatus(`Opening ${test.label}…`);
    try {
      await controller.open(test.url);
      if (runRef.current === id) setStatus(`Playing ${test.label}`);
    } catch (e) {
      if (runRef.current !== id) return;
      controller.close();
      setStatus(`${test.label} failed: ${errorText(e)}`);
      toast(`${test.label} did not play`, 'error');
    }
  }

  function stop() {
    runRef.current += 1;
    controllerRef.current.close();
    setStatus('Stopped');
  }

  const { context } = diagnostics;
  // Newest first, so the latest event is never cut off
  const entries = diagnostics.entries.slice().reverse();

  return (
    <div className="screen playback-test">
      <ScreenHeader
        title="Playback test"
        subtitle="Plays one sample at a time and shows what the TV reports"
        onBack={onBack}
      />

      <div className="playback-test-body">
        <div className="playback-test-side">
          {(vod ? SAMPLES.concat(vod) : SAMPLES).map((test) => (
            <button
              key={test.id}
              type="button"
              className="btn focusable"
              data-focusable="true"
              onClick={() => run(test)}
            >
              {test.label}
            </button>
          ))}
          <button type="button" className="btn focusable" data-focusable="true" onClick={stop}>
            Stop
          </button>

          <div className="playback-test-details">
            {!vod ? (
              <div>
                {vodError ? `Your provider: ${vodError}` : 'Finding a movie from your provider…'}
              </div>
            ) : null}
            {details.map(([label, value]) => (
              <div key={label}>
                {label}: {value}
              </div>
            ))}
          </div>
        </div>

        <div className="playback-test-main">
          <div className="playback-test-video" ref={videoRef} />
          <div className="playback-test-log">
            <div className="playback-test-status">{status}</div>
            {context.url ? (
              <div className="playback-test-url">
                {context.playerType} · {context.urlKind} · {context.url}
              </div>
            ) : null}
            {entries.map((entry, i) => (
              <div key={i} className="playback-test-line">
                {formatDiagnosticsEntry(entry)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
