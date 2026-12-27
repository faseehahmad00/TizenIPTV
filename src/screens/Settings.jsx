import { useEffect } from 'react';
import { clearAllUserData } from '../storage/session';
import { focusFirst } from '../navigation/focus';
import { toast } from '../components/Toast';
import ScreenHeader from '../components/ScreenHeader';
import { getSavedTheme, themeLabel } from '../theme/themes';
import './Settings.css';

export default function Settings({
  session,
  onBack,
  onOpenThemes,
  onEditLogin,
  onPlaybackTest,
  onLogout,
}) {
  useEffect(() => {
    focusFirst();
  }, []);

  const info = session?.userInfo || {};

  return (
    <div className="screen settings-screen">
      <ScreenHeader title="Settings" subtitle={session.playlistName} onBack={onBack} />

      <div className="settings-body">
        <section className="settings-section">
          <h2>Theme</h2>
          <div className="settings-actions" data-focus-row>
            <button
              type="button"
              className="btn focusable"
              data-focusable="true"
              data-focus-key="settings-theme"
              onClick={onOpenThemes}
            >
              Change theme
            </button>
          </div>
          <p className="settings-note">Now using {themeLabel(getSavedTheme())}</p>
        </section>

        <section className="settings-section">
          <h2>Playback</h2>
          <div className="settings-actions" data-focus-row>
            <button
              type="button"
              className="btn focusable"
              data-focusable="true"
              data-focus-key="settings-playback-test"
              onClick={onPlaybackTest}
            >
              Open playback test
            </button>
          </div>
          <p className="settings-note">
            Plays sample videos and shows what the TV reports, to find out why something does not play.
          </p>
        </section>

        <section className="settings-section">
          <h2>Account</h2>
          <div className="settings-account">
            <div>
              <strong>Server:</strong> {session.server}
            </div>
            <div>
              <strong>Username:</strong> {session.username}
            </div>
            <div>
              <strong>Status:</strong> {info.status || info.auth || '—'}
            </div>
            <div>
              <strong>Expiry:</strong>{' '}
              {info.exp_date
                ? new Date(Number(info.exp_date) * 1000).toLocaleString()
                : '—'}
            </div>
            <div>
              <strong>Connections:</strong> {info.active_cons || '—'} / {info.max_connections || '—'}
            </div>
          </div>

          <div className="settings-actions" data-focus-row>
            <button
              type="button"
              className="btn focusable"
              data-focusable="true"
              data-focus-key="settings-login"
              onClick={onEditLogin}
            >
              Edit login
            </button>
            <button
              type="button"
              className="btn danger focusable"
              data-focusable="true"
              onClick={() => {
                clearAllUserData();
                toast('Logged out', 'success');
                onLogout();
              }}
            >
              Logout &amp; clear account data
            </button>
          </div>
          <p className="settings-note">
            Edit login keeps your favorites and watch progress. Logout removes them, along with
            the saved login, from this TV.
          </p>
        </section>
      </div>
    </div>
  );
}
