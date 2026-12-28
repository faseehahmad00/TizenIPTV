import { useEffect, useRef, useState } from 'react';
import { authenticate } from '../api/xtream';
import { findSameLogin, normalizeServerUrl, saveSession } from '../storage/session';
import { toast } from '../components/Toast';
import { bindRemoteKeys, focusFirst, moveFocus } from '../navigation/focus';
import './Login.css';

/**
 * Sign-in form. With an `initial.id` it changes that saved playlist: nothing is saved until
 * the new details have signed in, so a typo cannot lose the old login. Without one it adds a
 * playlist. `editing` and `adding` open it as a page to go back from.
 * `initial.problem` is why the saved login was refused. A problem stays on the form until
 * the next try: a toast alone is gone before everyone has read it.
 */
export default function Login({ initial, editing = false, adding = false, onSuccess, onBack }) {
  const [playlistName, setPlaylistName] = useState(initial?.playlistName || '');
  const [server, setServer] = useState(initial?.server || '');
  const [username, setUsername] = useState(initial?.username || '');
  const [password, setPassword] = useState(initial?.password || '');
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState(initial?.problem || '');
  const openRef = useRef(true);

  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => focusFirst(), 40);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    return bindRemoteKeys({
      onBack: () => {
        if (onBack) onBack();
      },
      onArrow: (dir) => {
        // Vertical form: always step between fields with up/down
        if (dir === 'up' || dir === 'down') {
          moveFocus(dir);
          return true;
        }
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
          const start = el.selectionStart;
          const end = el.selectionEnd;
          const len = String(el.value || '').length;
          const caretOk = typeof start === 'number' && start === end;
          if (dir === 'left' && caretOk && start > 0) {
            try {
              el.setSelectionRange(start - 1, start - 1);
            } catch (_) {
              /* ignore */
            }
            return true;
          }
          if (dir === 'right' && caretOk && start < len) {
            try {
              el.setSelectionRange(start + 1, start + 1);
            } catch (_) {
              /* ignore */
            }
            return true;
          }
        }
        moveFocus(dir);
        return true;
      },
      onEnter: () => {
        const el = document.activeElement;
        if (!el) return;
        if (el.tagName === 'BUTTON' || el.getAttribute('type') === 'submit') {
          el.click();
          return;
        }
        if (el.tagName === 'INPUT') {
          moveFocus('down');
        }
      },
    });
  }, [onBack]);

  async function handleSubmit(e) {
    e?.preventDefault?.();
    if (loading) return;
    if (!playlistName.trim() || !server.trim() || !username.trim() || !password) {
      setProblem('Please fill in all fields');
      return;
    }
    const normalized = normalizeServerUrl(server);
    const same = findSameLogin({ id: initial?.id, server: normalized, username: username.trim() });
    if (same) {
      setProblem(`This login is already saved as ${same.playlistName}`);
      return;
    }
    setProblem('');
    setLoading(true);
    try {
      const data = await authenticate(normalized, username.trim(), password);
      // Left with Back or Cancel while connecting: nothing changes
      if (!openRef.current) return;
      const session = saveSession({
        id: initial?.id,
        playlistName: playlistName.trim(),
        server: normalized,
        username: username.trim(),
        password,
        userInfo: data.user_info || {},
        serverInfo: data.server_info || {},
        savedAt: Date.now(),
      });
      toast(editing ? 'Login updated' : adding ? 'Playlist added' : 'Logged in successfully', 'success');
      onSuccess(session);
    } catch (err) {
      if (!openRef.current) return;
      const message = err.message || 'Login failed';
      setProblem(err.isAuthError ? message : `${message}. Check the server address.`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="screen login-screen">
      <form className="login-card" onSubmit={handleSubmit}>
        <h1>{editing ? 'Edit login' : adding ? 'Add playlist' : 'HomeTV'}</h1>
        <p className={`subtitle ${problem ? 'login-problem' : ''}`}>
          {problem ||
            (editing
              ? 'Your favorites and watch progress are kept'
              : adding
                ? 'It gets its own favorites and watch progress'
                : 'Sign in with your Xtream Codes playlist')}
        </p>

        <div className="field">
          <label className="label" htmlFor="playlistName">
            Playlist name
          </label>
          <input
            id="playlistName"
            className="input focusable"
            data-focusable="true"
            data-login-field="true"
            value={playlistName}
            onChange={(e) => setPlaylistName(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="server">
            Server URL
          </label>
          <input
            id="server"
            className="input focusable"
            data-focusable="true"
            data-login-field="true"
            placeholder="http://example.com:8080"
            value={server}
            onChange={(e) => setServer(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="username">
            Username
          </label>
          <input
            id="username"
            className="input focusable"
            data-focusable="true"
            data-login-field="true"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            className="input focusable"
            data-focusable="true"
            data-login-field="true"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
          />
        </div>

        <button
          type="submit"
          className="btn primary focusable login-submit"
          data-focusable="true"
        >
          {loading ? 'Connecting…' : editing ? 'Save changes' : adding ? 'Add playlist' : 'Login'}
        </button>
        {editing || adding ? (
          <button
            type="button"
            className="btn focusable login-cancel"
            data-focusable="true"
            onClick={onBack}
          >
            Cancel
          </button>
        ) : null}
      </form>
    </div>
  );
}
