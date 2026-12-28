import { useEffect } from 'react';
import { focusDefault } from '../navigation/focus';

/**
 * Shown at startup when the server can't be reached. The saved login is kept.
 * `refused` is for a login the server does not accept, when there are other playlists to use.
 */
export default function ConnectionError({
  detail,
  refused = false,
  name,
  others = [],
  onUse,
  onRetry,
  onEditLogin,
}) {
  useEffect(() => {
    const t = setTimeout(() => focusDefault(), 40);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="screen connection-error">
      <h1>
        {refused ? 'Could not sign in' : 'Can’t reach your server'}
        {others.length ? `: ${name}` : ''}
      </h1>
      <p>
        {refused
          ? 'Correct the login, or use another playlist.'
          : 'Your login is saved. Check your internet connection, then try again.'}
      </p>
      <p>{detail}</p>
      <div className="connection-error-actions">
        <button
          type="button"
          className="btn primary focusable"
          data-focusable="true"
          data-autofocus="true"
          onClick={onRetry}
        >
          Retry
        </button>
        <button type="button" className="btn focusable" data-focusable="true" onClick={onEditLogin}>
          Edit login
        </button>
        {others.map((p) => (
          <button
            key={p.id}
            type="button"
            className="btn focusable"
            data-focusable="true"
            onClick={() => onUse(p.id)}
          >
            Use {p.playlistName}
          </button>
        ))}
      </div>
    </div>
  );
}
