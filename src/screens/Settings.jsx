import { useEffect } from 'react';
import { getPlaylists, removePlaylist } from '../storage/session';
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
  onAddPlaylist,
  onSwitchPlaylist,
  onPlaybackTest,
  onLogout,
}) {
  useEffect(() => {
    focusFirst();
  }, []);

  const info = session?.userInfo || {};
  const playlists = getPlaylists();
  const several = playlists.length > 1;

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
          <h2>Playlists</h2>
          {playlists.map((p) => {
            const active = p.id === session.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`btn focusable settings-playlist ${active ? 'active' : ''}`}
                data-focusable="true"
                data-focus-key={`settings-playlist-${p.id}`}
                onClick={() => {
                  if (active) toast(`${p.playlistName} is already in use`);
                  else onSwitchPlaylist(p.id);
                }}
              >
                <span className="settings-playlist-name">{p.playlistName}</span>
                <span className="settings-playlist-state">{active ? 'In use' : 'Switch to this'}</span>
              </button>
            );
          })}
          <div className="settings-actions" data-focus-row>
            <button
              type="button"
              className="btn focusable"
              data-focusable="true"
              data-focus-key="settings-add-playlist"
              onClick={onAddPlaylist}
            >
              Add playlist
            </button>
          </div>
          <p className="settings-note">
            Each playlist has its own login, favorites, watch progress and recent searches.
          </p>
        </section>

        <section className="settings-section">
          <h2>{several ? `Account of ${session.playlistName}` : 'Account'}</h2>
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
                const next = removePlaylist(session.id);
                toast(next ? `Removed. Now using ${next.playlistName}` : 'Logged out', 'success');
                onLogout(next);
              }}
            >
              {several ? 'Remove this playlist' : 'Logout & clear account data'}
            </button>
          </div>
          <p className="settings-note">
            Edit login keeps your favorites and watch progress.{' '}
            {several
              ? 'Removing a playlist deletes its login, favorites and watch progress from this TV. The others stay.'
              : 'Logout removes them, along with the saved login, from this TV.'}
          </p>
        </section>
      </div>
    </div>
  );
}
