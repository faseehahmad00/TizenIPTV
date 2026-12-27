import { useEffect } from 'react';
import { focusDefault } from '../navigation/focus';

/** Shown at startup when the server can't be reached. The saved login is kept. */
export default function ConnectionError({ detail, onRetry, onEditLogin }) {
  useEffect(() => {
    const t = setTimeout(() => focusDefault(), 40);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="screen connection-error">
      <h1>Can’t reach your server</h1>
      <p>Your login is saved. Check your internet connection, then try again.</p>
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
      </div>
    </div>
  );
}
