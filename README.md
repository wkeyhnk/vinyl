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
- **Online sources** — Yandex Music, YouTube, Spotify, SoundCloud and a custom source (Subsonic/Navidrome or a JSON API).
- **Karaoke lyrics** — word-level highlighting across the player, cinema mode, clock screensaver, Dynamic Island, desktop lyrics and full-screen clips, plus Russian line translations.
- **Full-screen clips** — local music videos from `.clips/` with original clip audio, smooth crossfade and per-word subtitles.
- **Vinyl playback** — a 3D turntable with a spinning record, animated tonearm and a liquid-glass dock that adapts to the album palette.
- **Liquid glass visuals** — 3D record shelf, album wall, Cover Flow, color wheel, clock screensaver, mini widget and Dynamic Island.
- **Sound** — 10-band equalizer, vinyl crackle, needle-drop sound effects, DSP effects and an audio output picker.
- **Two languages** — Russian (default) and English, switchable in Settings across the UI, menus, tray and dialogs.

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
| AppImage | `Vinyl-1.0.0-linux-x86_64.AppImage` | Portable, runs on most modern x86_64 Linux distributions. |
| Debian package | `Vinyl-1.0.0-linux-amd64.deb` | For Debian, Ubuntu and their derivatives. |

**AppImage**

```bash
chmod +x Vinyl-1.0.0-linux-x86_64.AppImage
./Vinyl-1.0.0-linux-x86_64.AppImage
```

If your system blocks the Electron sandbox, launch it with `--no-sandbox`.

**Debian / Ubuntu**

```bash
sudo apt install ./Vinyl-1.0.0-linux-amd64.deb
```

Then start **Vinyl** from your application launcher or run `/opt/Vinyl/vinyl-player` in a terminal.

### Build from source

Requires Node.js 22 and npm.

```bash
cd app
npm ci
npm run package:linux
```

The build produces `app/dist/Vinyl-<version>-linux-x86_64.AppImage` and `app/dist/Vinyl-<version>-linux-amd64.deb`.

For development:

```bash
cd app
npm install
npm run dev
```

## Online sources

- **YouTube** — requires `yt-dlp` on `PATH` (install it from your distribution's package manager or from the [yt-dlp releases](https://github.com/yt-dlp/yt-dlp)). Override the binary path with `VINYL_YTDLP_PATH`.
- **Yandex Music** — paste a Yandex Music OAuth token in the Sources window; without a token, only 30-second previews are available.
- **Spotify** — sign in through the official Spotify page in a separate window; Vinyl plays the official preview stream and looks for the full track in your other connected sources.
- **SoundCloud** — works without sign-in; progressive streams play directly and HLS streams are transcoded with `ffmpeg` (must be installed on your system).
- **Custom source** — Subsonic/Navidrome (OpenSubsonic) or a JSON API exposing `/albums`, `/playlists`, `/search?q=`, `/stream/:id` and optionally `/lyrics/:id`.

## Local library

Add a music folder in the Sources window. Application data is stored in `~/.config/vinyl-player/` (`vinyl.sqlite`, caches and encrypted credentials).

Optional files that live next to your music and are never committed to git:

- `<track>.lrc` — synchronized lyrics;
- `<track>.words.json` — word-level timings for karaoke;
- `.translations/ru/lines.json` — offline dictionary for Russian line translations;
- `.clips/clips_meta.json`, `.clips/<index>.mp4`, `.clips/lyrics/<index>.json` — full-screen clips and their subtitles.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `V` | Toggle the full-screen clip / vinyl screen |
| `T` | Show / hide large clip subtitles |
| `R` | Switch clip subtitle language: original ↔ Russian |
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
