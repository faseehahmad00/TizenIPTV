import { useEffect, useRef, useState } from 'react';
import { toast } from '../components/Toast';
import ScreenHeader from '../components/ScreenHeader';
import { THEMES, getSavedTheme, saveTheme, showTheme, themeLabel } from '../theme/themes';
import './Themes.css';

/** OK on a tile previews it on the whole screen. Only Apply keeps it. */
export default function Themes({ onBack }) {
  const [current, setCurrent] = useState(getSavedTheme);
  const [preview, setPreview] = useState(current);
  const currentRef = useRef(null);

  useEffect(() => {
    // After the app's own focus-first on navigation, which picks the Back icon
    const t = setTimeout(() => currentRef.current && currentRef.current.focus(), 90);
    return () => {
      clearTimeout(t);
      // Leaving without Apply goes back to the applied theme
      showTheme(getSavedTheme());
    };
  }, []);

  function stateLabel(id) {
    if (id === current) return 'In use';
    return id === preview ? 'Preview' : '';
  }

  return (
    <div className="screen">
      <ScreenHeader
        title="Themes"
        subtitle="Press OK on a theme to preview it, then choose Apply to keep it"
        onBack={onBack}
      />

      <div className="themes-body">
        <div className="themes-list" data-focus-row>
          {THEMES.map((t) => (
            <button
              key={t.id}
              ref={t.id === current ? currentRef : null}
              type="button"
              className={`theme-option focusable ${t.id === preview ? 'is-previewed' : ''}`}
              data-focusable="true"
              aria-pressed={t.id === preview}
              onClick={() => {
                setPreview(t.id);
                showTheme(t.id);
              }}
            >
              {/* data-theme gives the swatch that theme's own colors */}
              <span className="theme-swatch" data-theme={t.id} aria-hidden="true">
                <span className="theme-swatch-live" />
                <span className="theme-swatch-movies" />
                <span className="theme-swatch-series" />
                <span className="theme-swatch-accent" />
              </span>
              <span className="theme-option-label">
                {t.label}
                <span className="theme-option-state">{stateLabel(t.id)}</span>
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn primary focusable themes-apply"
          data-focusable="true"
          onClick={() => {
            saveTheme(preview);
            setCurrent(preview);
            toast(`${themeLabel(preview)} theme applied`, 'success');
          }}
        >
          Apply {themeLabel(preview)}
        </button>
      </div>
    </div>
  );
}
