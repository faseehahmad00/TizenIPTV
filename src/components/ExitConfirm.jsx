import { useEffect, useRef } from 'react';
import { bindRemoteKeys, focusSelector } from '../navigation/focus';
import './ExitConfirm.css';

export default function ExitConfirm({ onConfirm, onCancel }) {
  const rootRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => focusSelector('[data-exit-cancel="true"]'), 40);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    return bindRemoteKeys({
      root: () => rootRef.current,
      onBack: () => onCancel(),
      onEnter: () => {
        const el = document.activeElement;
        if (el && typeof el.click === 'function') el.click();
      },
    });
  }, [onCancel]);

  return (
    <div ref={rootRef} className="exit-overlay" role="dialog" aria-modal="true" aria-label="Exit app">
      <div className="exit-card">
        <h2>Exit HomeTV?</h2>
        <p>Are you sure you want to close the app?</p>
        <div className="exit-actions">
          <button
            type="button"
            className="btn focusable"
            data-focusable="true"
            data-exit-cancel="true"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn danger focusable"
            data-focusable="true"
            onClick={onConfirm}
          >
            Exit
          </button>
        </div>
      </div>
    </div>
  );
}
