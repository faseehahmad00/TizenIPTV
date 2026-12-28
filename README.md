# HomeTV (TizenIPTV)

An IPTV player for Samsung Smart TVs (Tizen), built with **React** and **Vite**. It signs in to any **Xtream Codes** compatible provider and is designed for the TV remote.

> **This app contains no channels, playlists or subscriptions.** You need your own login from an IPTV provider, and you are responsible for having the right to watch what it streams.

## Features

- **Live TV** by category, with channel switching from the player
- **Now and next** for the highlighted channel and in the player, if your provider sends a program guide
- **Movies and series** with detail pages, seasons and episodes; each episode shows its picture, length, progress and whether you watched it
- **Next episode** starts after a countdown, also into the next season, unless you cancel it
- **Continue watching**, which resumes movies and episodes where you stopped
- **Quick start**: Home opens at once from the lists saved on the TV, which are refreshed in the background
- **Several playlists**: save more than one login and switch between them in Settings; each has its own favorites and watch progress
- **Search** across live channels, movies and series, with recent searches
- **Favorites**
- **Themes**: 10 color themes in Settings, each with a full-screen preview before you apply it
- **Editable login**: change the server, username or password without losing favorites or watch progress
- **Audio and subtitles**: choose a track in the player when the video has several
- **Samsung AVPlay** playback on the TV, with an HTML5 video fallback elsewhere
- **Remote control navigation**, including the media, channel and color keys; hold an arrow to keep moving
- **Format fallback**: if a movie or episode does not open, the app tries the other formats your provider may offer
- **Playback test** in Settings, with sample videos and a log of what the TV reports

## What you need

- A Samsung TV running Tizen 5.0 or later
- An Xtream Codes login: server URL, username and password
- [Node.js](https://nodejs.org) 18, or 20 and later
- [VS Code](https://code.visualstudio.com) with [Samsung's Tizen TV extension](https://developer.samsung.com/smarttv/develop/tools/additional-tools/vscode-extension.html), which provides the packaging and certificate tools
- A computer on the same network as the TV

## Install on your TV

### 1. Get the code and build it

```bash
git clone https://github.com/faseehahmad00/TizenIPTV.git
cd TizenIPTV
npm install
npm run build
```

### 2. Turn on Developer Mode on the TV

1. Open the **Apps** panel on the TV and enter **12345** with the number keys.
2. Switch **Developer mode** on and enter your computer's IP address.
3. Restart the TV.

Menus differ between TV models. Samsung's [quick-start guide](https://developer.samsung.com/smarttv/develop/getting-started/quick-start-guide.html) has the details.

### 3. Create a signing certificate

A TV only installs signed apps. In VS Code, open the command palette, start the Tizen **Certificate Manager**, and create a Samsung certificate profile that includes your TV. Make it the active profile, or put its name in `signing_profile` in `tizen_web_project.yaml`.

Keep the certificate files and their passwords out of the repository.

The packaged `.wgt` file can also contain your local `.git` folder, including the email address on your commits, so check its contents before you share one.

### 4. Install and launch

Open the project folder in VS Code and run it on the TV with the Tizen extension.

On macOS or Linux you can use the included script instead. It builds, packages, installs and launches the app:

```bash
./scripts/tv-run.sh <tv-ip>:26101
```

To avoid typing the address each time, set `TV_DEVICE`:

```bash
export TV_DEVICE=<tv-ip>:26101
```

The script expects the extension's tools in `~/.tizen-extension-platform`.

### 5. Sign in

| Field | Example |
| --- | --- |
| Playlist name | Any name you like |
| Server URL | `http://example.com:8080` |
| Username | From your provider |
| Password | From your provider |

## Remote control

| Key | Action |
| --- | --- |
| Arrows | Move between items |
| OK | Select, or play and pause in the player |
| Left / Right on the seek bar | Seek |
| Play, Pause, Stop, Rewind, Fast forward | Control playback |
| Channel up / down | Next or previous channel while watching Live TV |
| Red, Green, Yellow, Blue | Open Live TV, Movies, Series or Search; Back then goes Home |
| Yellow in the player | Show or hide playback details |
| Back | Previous screen; asks before closing the app from Home |

## Your data

- Your logins, favorites, watch progress and a copy of your provider's lists are saved only in the app's storage on the TV. The app has no analytics and no server of its own.
- Logins are stored unencrypted. The Xtream Codes API also sends the username and password inside each request URL, so use an `https://` server address if your provider offers one.
- **Settings → Logout & clear account data** removes everything the app saved for that login. With several playlists, **Remove this playlist** does so for the one in use.

## Development

```bash
npm run dev
```

This opens the interface at `http://localhost:5173`. Signing in does not work there yet, because the `/xtream-proxy` helper in `vite.config.js` does not forward requests to your provider. Test sign-in and playback on a TV.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm run build` | Builds the app and copies it to the paths Tizen packages |
| `npm run preview` | Serves the last build locally |

### Themes

Every color is a variable in `src/styles/themes.css`. To add a theme, copy one of the `[data-theme]` blocks there, change its values, and add its id and label to `src/theme/themes.js`. Other files must use the variables instead of literal colors.

### Project layout

```
src/
  api/          Xtream Codes API client
  catalog/      Channel, movie and series lists, and the copy saved on the TV
  components/   Player, posters, dialogs and other shared parts
  guide/        Program guide: what is on now and next
  navigation/   Remote key handling and focus movement
  player/       AVPlay controller with HTML5 fallback
  screens/      Home, Live, Movies, Series, Search, Favorites, Settings
  storage/      Playlists, favorites and watch progress
  styles/       Shared styles; every color is in themes.css
  theme/        Theme list and the saved choice
scripts/        Build and TV install helpers
config.xml      Tizen app manifest
```

`index.html`, `js/main.js` and `css/style.css` are **generated by the build**. Edit the files in `src/` instead, then run `npm run build`.

Tizen 5 TVs use an old browser engine, and the build does not add polyfills, so avoid newer JavaScript built-ins and CSS features.

## Troubleshooting

- **The TV does not connect:** check that Developer Mode is on, that the IP address entered on the TV is your computer's current one, and that both are on the same network.
- **The install fails with a signature or certificate error:** make sure the certificate profile is active and includes this TV. If the app was installed earlier with a different certificate, remove it from the TV first.
- **A video does not play:** open **Settings → Playback test**. If the samples play but your provider's movie does not, the problem is with that stream or its format. The log hides your provider's address and login.
- **Sign-in fails:** check the server URL, including `http://` or `https://` and the port.
