<div align="center">

<img src="app/build/icon.png" width="112" alt="Vinyl icon" />

# Vinyl

**An immersive desktop music player for Linux — a lossless local library, word-by-word karaoke lyrics, full-screen music clips and a vinyl studio wrapped in liquid glass.**

[![Platform](https://img.shields.io/badge/platform-Linux-1f2937?style=flat-square&logo=linux&logoColor=white)](#installation)
[![Electron](https://img.shields.io/badge/Electron-45-2b2e3b?style=flat-square&logo=electron&logoColor=9feaf9)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-0b1f2a?style=flat-square&logo=react&logoColor=61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-10202e?style=flat-square&logo=typescript&logoColor=3178c6)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/license-MIT-c9a35b?style=flat-square)](LICENSE)

[Download](https://github.com/wkeyhnk/vinyl/releases/latest) · [Playback](#playback) · [Features](#features) · [Screenshots](#screenshots) · [Sources](#online-sources) · [Shortcuts](#keyboard-shortcuts)

</div>

![Vinyl turntable playing a track with a spinning record, tonearm and synced lyrics](screenshots/vinyl-player.jpg)

> This repository contains the application code only. Music, lyrics, translations and video clips are not included and are never committed.

## Playback

![Vinyl track playback demo](demos/track-playback.gif)

## Features

- **Local library** — FLAC, WAV, MP3, M4A and OGG with sidecar `.lrc` lyrics, folder scanning and album artwork.
- **Vinyl Favorites** — a built-in Favorites playlist lives in Playlists and works without logging in to any service; the heart button adds tracks from every source purely inside Vinyl.
- **Queue drag & drop** — reorder the play queue by dragging rows with a liquid-glass floating card, smooth live reordering and a seamless landing; the currently playing track keeps playing.
- **Queue controls** — remove any track with the row cross (the playing track advances to the next one), restore it with Undo, and use the right-click track menu everywhere: play now, play next, add to queue, remove from queue, Favorites and add to playlist. The queue header shows and toggles shuffle / list repeat / single-track repeat; single-track repeat is session-only and resets when a new album or playlist starts.
- **SoundCloud sign-in** — desktop sign-in with OAuth popup support, session capture from cookies plus `/me` verification, restart-safe token persistence, clear error feedback, and the app proxy applied to sign-in windows and media tools.
- **Yandex Music sign-in** — the device-code page opens in a browser that supports Google sign-in (Firefox when Chromium is the Linux default), with copy-link/retry fallbacks if Google blocks the page.
- **Yandex Music full playback** — stream resolution uses the classic OAuth request headers again, so Yandex returns full tracks rather than 30-second previews; preview-only streams are never cached or preloaded, and merged tracks prefer another source's full stream over a preview.
- **Synced lyrics library** — time-synchronized LRC lyrics (no unsynced placeholders) are fetched from LRCLIB and NetEase first with Yandex as a last resort, stored in a persistent local index, and prefetched in the background for the whole library; cached lyrics appear instantly when a track starts. NetEase credit blocks (Producers/Writers/Sample and continuation lines) are stripped from new and cached lyrics.
- **Hybrid search across all sources** — search always queries every enabled source regardless of the active tab and shows tracks, albums, playlists and artists together. Duplicate recordings merge into one row with all source logos (SoundCloud, Yandex, etc.), while niche SoundCloud uploads/remixes stay separate. Clicking a source logo plays that specific source.
- **SoundCloud full playback** — SoundCloud metadata uses full_duration, preview-only (policy SNIP) tracks automatically look for a full SoundCloud upload first, HLS streams are streamed live through ffmpeg, and if no full version exists the app offers «Войти» to sign in to SoundCloud instead of silently playing 30 seconds. Playlist loading fetches all missing SoundCloud track IDs, so playlists show their real track count.
- **Audio cache** — played audio is stored in a persistent LRU cache (up to 1 GB, cleared together with other caches in Settings), so returning to a track starts instantly without re-downloading; SoundCloud HLS is saved while streaming.
- **Artist pages from all sources** — artist pages aggregate tracks, releases and SoundCloud playlists/uploads across connected services instead of showing only one service's limited discography.
- **YouTube Music sign-in** — Google sign-in opens in a real browser (Firefox when Chromium is the Linux default), and Vinyl reads the signed-in YouTube Music session through `yt-dlp --cookies-from-browser`; no blocked embedded Google window. Albums are searched through YouTube Music and open with complete track lists.
- **Stable playback visuals** — changing tracks keeps the current vinyl palette, cover and backdrop until the next artwork is ready. The tonearm stays on the record while a track is loading instead of swinging to park on every skip, and album sleeves use a preloaded cover stack so changing albums never flashes black. The last active library space is also restored after restarts, even after playing tracks from other sources.
- **Smooth track handoff** — the next track is resolved and preloaded into the idle audio deck while the current one plays; the current track stays audible until the next is ready, then fades smoothly. Transient buffer gaps no longer flash the buffering indicator.
- **Personalized Explore** — Yandex Music recommendations use the account's liked tracks, playlists and listening history via “Моя волна” and similar tracks instead of a generic chart; continuous radio loads fresh batches and works in the All sources view.
- **Sources hub** — animated source manager with clear statuses (connected / not connected / disabled), connected-source counters and up to three connected source logos on the “All sources” badge.
- **Library cleanup** — remove albums or singles from the library with Undo and restore them from Settings; read-only playlists can be hidden the same way.
- **Source controls** — disable or re-enable any connected source without signing out. Anonymous YouTube no longer auto-connects or fills the library with public charts.
- **Reliable playlists** — playlist changes are written to SQLite immediately with backup recovery and no longer wait for network refreshes.
- **Slow-network playback** — buffering and retry states, stream URL refresh, alternate source fallback, honest clock/vinyl animation, and an optional system/manual HTTP or SOCKS proxy.
- **Silent updates** — downloaded updates install in place on Windows without reopening the installer wizard and relaunch automatically; AppImage updates work the same way on Linux.
- **Guided setup** — a first-run welcome, live appearance preview (theme, vinyl disc, backdrop, glass material), source connection with a merge explainer and a volume check; replayable from Settings.
- **One library from all sources** — connected online accounts (up to 5 profiles) are merged into an “All sources” space: duplicate tracks and releases are grouped, and search shows every service that has the track with its logo.
- **Complete albums and singles** — all albums are shown without a 30-item cap, releases marked as singles or containing one track move to the Singles tab, and album track lists are loaded in full where the service API allows it.
- **Vinyl playlists** — create independent playlists inside Vinyl and mix tracks from every connected source; add, remove, reorder, rename, delete, set a custom cover image, and write a description. Editable service playlists (for example Yandex Music) write changes back to the account, while read-only ones can be saved as a Vinyl copy.
- **Comfortable volume** — new profiles start at 40% with a short fade-in, and the volume slider stays visible in the player and the bottom dock (mouse wheel and Ctrl/Cmd + ↑/↓ also work).
- **Online sources** — Yandex Music, YouTube Music, Spotify, SoundCloud, VK Music and a custom source (Subsonic/Navidrome or a JSON API).
- **Accounts and personal libraries** — sign in through the app to Yandex Music, YouTube Music, SoundCloud and VK Music; logged-in sources open on your own likes, playlists and recent tracks.
- **Auto-updates** — Linux AppImage and Windows installer check GitHub Releases, show an in-app update prompt and install the new version after a restart.
- **Next-line lyric preview** — the player shows the upcoming line softly blurred below the current line with a smooth centered vertical transition, and Yandex Music albums now retry/fallback automatically on transient API failures.
- **Lyric sync & source branding** — per-app lyric sync offset in Settings (for delayed or early lyrics) and official brand logos for every music source.
- **Synced lyrics** — clean whole-line white lyrics across the player, cinema mode, clock screensaver and desktop lyrics with live translations; a dedicated lyrics screen opens from the player, any track menu, or the L key and stays open across tracks. Full-screen clips keep word-by-word karaoke subtitles.
- **Full-screen clips** — local music videos from `.clips/` with original clip audio, smooth crossfade and per-word subtitles.
- **Vinyl playback** — a 3D turntable with a spinning record, animated tonearm and a liquid-glass dock that adapts to the album palette.
- **Liquid glass visuals** — 3D record shelf, album wall, Cover Flow, color wheel, clock screensaver and mini widget.
- **Sound** — 10-band equalizer, vinyl crackle, needle-drop sound effects, DSP effects and an audio output picker.
- **Multilingual interface** — switch the interface language in Settings; menus, tray and dialogs follow the selected language.

## Screenshots

### Highlights

<table>
  <tr>
    <td width="50%">
      <img src="screenshots/vinyl-shelf-ye.jpg" alt="3D record shelf with album covers" />
      <br />
      <sub><b>Record shelf</b> — browse your collection as a 3D Cover Flow and flip into album details.</sub>
    </td>
    <td width="50%">
      <img src="screenshots/vinyl-color-wheel.jpg" alt="Color wheel palette radio" />
      <br />
      <sub><b>Color wheel</b> — roam the library by album cover color, from deep sea blues to warm amber.</sub>
    </td>
  </tr>
</table>

![Album wall with a floating now-playing card and live lyrics](screenshots/vinyl-wall-clip.jpg)

### More

<table>
  <tr>
    <td width="50%">
      <img src="screenshots/vinyl-explore.jpg" alt="Explore recommendations" />
      <br />
      <sub><b>Explore</b> — personal picks, daily recommendations and listening statistics.</sub>
    </td>
    <td width="50%">
      <img src="demos/random-roulette.gif" alt="Random pick roulette demo" />
      <br />
      <sub><b>Random pick roulette</b> — spin through the library and let Vinyl pick the next record.</sub>
    </td>
  </tr>
</table>

**Auto-highlighted clip lyrics** — full-screen music clips with word-by-word karaoke subtitles.

![Auto-highlighted clip lyrics demo](demos/clip-autotext.gif)

## Installation

Prebuilt packages are attached to the [latest release](https://github.com/wkeyhnk/vinyl/releases/latest):

| Package | File | Notes |
| --- | --- | --- |
| AppImage | `Vinyl-1.1.6-linux-x86_64.AppImage` | Portable, runs on most modern x86_64 Linux distributions. |
| Debian package | `Vinyl-1.1.6-linux-amd64.deb` | For Debian, Ubuntu and their derivatives. |
| Windows installer | `Vinyl-1.1.6-win-x64-setup.exe` | Windows 10/11 (x64) installer with Start menu and desktop shortcuts. |
| Windows portable | `Vinyl-1.1.6-win-x64-portable.exe` | Windows 10/11 (x64) portable executable, no installation required. |

**AppImage**

```bash
chmod +x Vinyl-1.1.6-linux-x86_64.AppImage
./Vinyl-1.1.6-linux-x86_64.AppImage
```

If your system blocks the Electron sandbox, launch it with `--no-sandbox`.

**Debian / Ubuntu**

```bash
sudo apt install ./Vinyl-1.1.6-linux-amd64.deb
```

Then start **Vinyl** from your application launcher or run `/opt/Vinyl/vinyl-player` in a terminal.

**Windows 10/11**

Run `Vinyl-1.1.6-win-x64-setup.exe` to install Vinyl with Start menu and desktop shortcuts, or launch `Vinyl-1.1.6-win-x64-portable.exe` without installation.

The builds are currently unsigned, so Windows SmartScreen may show a warning — choose **More info → Run anyway**.

### Build from source

Requires Node.js 22 and npm.

```bash
cd app
npm ci
npm run package:linux   # AppImage + deb
npm run package:win     # NSIS installer + portable exe
```

The Linux build produces `app/dist/Vinyl-<version>-linux-x86_64.AppImage` and `app/dist/Vinyl-<version>-linux-amd64.deb`; the Windows build produces `app/dist/Vinyl-<version>-win-x64-setup.exe` and `app/dist/Vinyl-<version>-win-x64-portable.exe`. The Windows packaging step downloads a pinned LGPL static `ffmpeg.exe` into `app/build/ffmpeg/win32-x64/` (cached, SHA-256 verified) and embeds it into `resources/ffmpeg/ffmpeg.exe` for SoundCloud HLS playback.

For development:

```bash
cd app
npm install
npm run dev
```

## Online sources

- **YouTube Music** — searches the YouTube Music catalog (songs and albums, without regular YouTube videos). Requires `yt-dlp` on `PATH` (`yt-dlp.exe` on Windows; install it from your distribution's package manager or from the [yt-dlp releases](https://github.com/yt-dlp/yt-dlp)). Override the binary path with `VINYL_YTDLP_PATH`. Sign in through the app to load your liked music and playlists; without sign-in the catalog remains available.
- **Yandex Music** — sign in through the app with the Yandex confirmation code, or paste a Yandex Music OAuth token in the Sources window (a [token helper](https://ym-token.marshal.dev/) link is built in); without an account only 30-second previews are available.
- **Spotify** — sign in through the official Spotify page in a separate window; Vinyl plays the official preview stream and looks for the full track in your other connected sources.
- **SoundCloud** — sign in through the app to load your likes and playlists; works without sign-in as well. Progressive streams play directly, and HLS streams are transcoded with `ffmpeg` (bundled in Windows builds; on Linux install `ffmpeg` or set `VINYL_FFMPEG_PATH`).
- **VK Music** — sign in through the app to load your music library, playlists and recent tracks; audio streams through VK's web music endpoint.
- **Custom source** — Subsonic/Navidrome (OpenSubsonic) or a JSON API exposing `/albums`, `/playlists`, `/search?q=`, `/stream/:id` and optionally `/lyrics/:id`.

## Local library

Add a music folder in the Sources window. Application data is stored in `~/.config/vinyl-player/` (`vinyl.sqlite`, caches and encrypted credentials).

Optional files that live next to your music and are never committed to git:

- `<track>.lrc` — synchronized lyrics;
- `<track>.words.json` — word-level timings for karaoke;
- `.translations/<lang>/lines.json` — offline dictionary for lyric translations;
- `.clips/clips_meta.json`, `.clips/<index>.mp4`, `.clips/lyrics/<index>.json` — full-screen clips and their subtitles.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `V` | Toggle the full-screen clip / vinyl screen |
| `T` | Show / hide large clip subtitles |
| `R` | Switch clip subtitle language: original ↔ translation |
| `L` | Open or close song lyrics |
| `Esc` | Close a window or overlay |
| `Left` / `Right` (`Ctrl+Left` / `Ctrl+Right`) | Seek backward / forward |
| `F11` | Toggle full-screen |
| `Ctrl+K` | Open search |

## Project structure

```text
app/                 Electron + React + TypeScript application
  src/main/          Main process, source providers, storage, windows
  src/preload/       IPC bridge
  src/renderer/      React interface
  src/shared/        Shared types, LRC parser, localization dictionaries
  tests/             Unit tests
screenshots/         Screenshots used in this README
demos/               Animated feature demos used in this README
```

## License

MIT — see [LICENSE](LICENSE).
