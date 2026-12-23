<div align="center">

<img src="app/build/icon.png" width="112" alt="Vinyl icon" />

# Vinyl

**Listen to full tracks without a subscription.** Play music from Yandex Music, YouTube Music, Spotify, SoundCloud and VK Music, or import your own albums from folders on your computer.

[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-1f2937?style=flat-square)](#installation)
[![Electron](https://img.shields.io/badge/Electron-45-2b2e3b?style=flat-square&logo=electron&logoColor=9feaf9)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-0b1f2a?style=flat-square&logo=react&logoColor=61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-10202e?style=flat-square&logo=typescript&logoColor=3178c6)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/license-MIT-c9a35b?style=flat-square)](LICENSE)

<br />

[![Local files](https://img.shields.io/badge/Local%20files-6B7280?style=for-the-badge)](#local-files)
[![Yandex Music](https://img.shields.io/badge/Yandex%20Music-FFCC00?style=for-the-badge)](#online-sources)
[![YouTube Music](https://img.shields.io/badge/YouTube%20Music-FF0000?style=for-the-badge&logo=youtubemusic&logoColor=white)](#online-sources)
[![Spotify](https://img.shields.io/badge/Spotify-1DB954?style=for-the-badge&logo=spotify&logoColor=white)](#online-sources)
[![SoundCloud](https://img.shields.io/badge/SoundCloud-FF5500?style=for-the-badge&logo=soundcloud&logoColor=white)](#online-sources)
[![VK Music](https://img.shields.io/badge/VK%20Music-0077FF?style=for-the-badge&logo=vk&logoColor=white)](#online-sources)

[Download](https://github.com/wkeyhnk/vinyl/releases/latest) · [Online sources](#online-sources) · [Keyboard shortcuts](#keyboard-shortcuts)

</div>

![Vinyl turntable with a record, tonearm and synced lyrics](screenshots/vinyl-player.jpg)

Import your own albums by adding music folders. Connect Yandex Music, YouTube Music, Spotify, SoundCloud or VK Music to load saved music, liked tracks and playlists, or connect a custom Subsonic/Navidrome/JSON source. Everything plays in one library with synced lyrics, album wall, track wall and a floating player card.

This repository contains the application code only. Music, lyrics, translations and video clips are not included.

## What it does

- **Local library.** FLAC, WAV, MP3, M4A, AAC, OGG and Opus files, folder scanning, cover art and sidecar `.lrc` lyrics.
- **Online sources.** Yandex Music, YouTube Music, Spotify, SoundCloud, VK Music, and a custom Subsonic/Navidrome or JSON source. All play full tracks without a subscription.
- **One library.** Connected accounts appear in an "All sources" space. Duplicate tracks and releases are merged, and search checks every connected source.
- **Playlists.** Vinyl playlists accept tracks from any source. Editable service playlists write changes back to the account. Read-only playlists can be copied to Vinyl.
- **Album wall.** Bento mosaic of album covers with drag, auto-drift, a random album roulette and a search field that looks across all connected sources.
- **Track wall.** The same wall layout with tracks from albums, singles and playlists of the active source. Type on the keyboard to find a track, or use the random track roulette.
- **Floating player card.** Shows the current track, cover, synced lyrics, translation, progress, transport controls and volume on both walls.
- **Playback.** Queue reorder by drag, shuffle, repeat, crossfade, next-track preload, fallback to another connected source when a stream fails, and a persistent audio cache.
- **Lyrics.** Synced line lyrics, next-line preview, per-line translation with one master switch in Settings, desktop lyrics and a clock screensaver.
- **Clips.** Local `.clips` music videos with their own audio, word-by-word subtitles and a full-screen mode.
- **Sound.** 10-band equalizer, presets, vinyl crackle, needle sounds and output device selection.
- **Interface.** Russian and English, dark and light themes, adjustable glass material and tint, several turntable decks, 3D record shelf, color wheel, Explore feed and mini player widget.
- **Updates.** Linux AppImage and Windows installer check GitHub Releases and offer an in-app update.

## Screenshots

![Album wall with the floating player card](screenshots/vinyl-wall-clip.jpg)

<table>
  <tr>
    <td width="50%">
      <img src="screenshots/vinyl-shelf-ye.jpg" alt="Record shelf with album covers" />
      <br />
      <sub>Record shelf</sub>
    </td>
    <td width="50%">
      <img src="screenshots/vinyl-color-wheel.jpg" alt="Color wheel" />
      <br />
      <sub>Color wheel</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="screenshots/vinyl-explore.jpg" alt="Explore recommendations" />
      <br />
      <sub>Explore</sub>
    </td>
    <td width="50%">
      <img src="demos/random-roulette.gif" alt="Random album roulette" />
      <br />
      <sub>Random album roulette</sub>
    </td>
  </tr>
</table>

## Installation

Packages are attached to the [latest release](https://github.com/wkeyhnk/vinyl/releases/latest):

| Package | File | Notes |
| --- | --- | --- |
| AppImage | `Vinyl-1.2.0-linux-x86_64.AppImage` | Portable build for x86_64 Linux. |
| Debian package | `Vinyl-1.2.0-linux-amd64.deb` | For Debian, Ubuntu and derivatives. |
| Windows installer | `Vinyl-1.2.0-win-x64-setup.exe` | Windows 10/11 x64 installer with Start menu and desktop shortcuts. |
| Windows portable | `Vinyl-1.2.0-win-x64-portable.exe` | Windows 10/11 x64, no installation. |

**AppImage**

```bash
chmod +x Vinyl-1.2.0-linux-x86_64.AppImage
./Vinyl-1.2.0-linux-x86_64.AppImage
```

If the system blocks the Electron sandbox, start it with `--no-sandbox`.

**Debian / Ubuntu**

```bash
sudo apt install ./Vinyl-1.2.0-linux-amd64.deb
```

Start Vinyl from the application launcher, or run `/opt/Vinyl/vinyl-player`.

**Windows 10/11**

Run `Vinyl-1.2.0-win-x64-setup.exe` to install, or open `Vinyl-1.2.0-win-x64-portable.exe` directly. Builds are unsigned, so SmartScreen may show a warning.

### Build from source

Requires Node.js 22 and npm.

```bash
cd app
npm ci
npm test
npm run package:linux
npm run package:win
```

Linux builds go to `app/dist/Vinyl-<version>-linux-x86_64.AppImage` and `app/dist/Vinyl-<version>-linux-amd64.deb`. Windows builds go to `app/dist/Vinyl-<version>-win-x64-setup.exe` and `app/dist/Vinyl-<version>-win-x64-portable.exe`.

The Windows packaging step downloads a pinned LGPL FFmpeg build for x64, checks its SHA-256 and copies `ffmpeg.exe` into `app/build/ffmpeg/win32-x64/`. Electron Builder embeds it as `resources/ffmpeg/ffmpeg.exe` for SoundCloud HLS playback.

For development:

```bash
cd app
npm install
npm run dev
```

## Online sources

Every source plays full tracks without a subscription.

- **Yandex Music.** Sign in with the confirmation code or paste an OAuth token in the Sources window. Plays full tracks. The token helper is linked in the app.
- **YouTube Music.** Searches songs and albums in the YouTube Music catalog and plays full tracks. Requires `yt-dlp` on `PATH` (`yt-dlp.exe` on Windows) or `VINYL_YTDLP_PATH`. Sign-in loads liked music and playlists.
- **Spotify.** Sign in through the Spotify page in a separate window. Plays full tracks and checks your other connected sources when Spotify does not provide one.
- **SoundCloud.** Works without sign-in and plays full tracks. Sign-in loads likes and playlists. Progressive streams play directly; HLS streams use `ffmpeg`. Windows builds bundle it. On Linux install `ffmpeg` or set `VINYL_FFMPEG_PATH`.
- **VK Music.** Sign in through the VK desktop login window, including QR sign-in. Loads your music, playlists and recent tracks. Plays full tracks.
- **Custom source.** Subsonic/Navidrome (OpenSubsonic) or a JSON API with `/albums`, `/playlists`, `/search?q=`, `/stream/:id` and optional `/lyrics/:id`.

## Local files

Add a music folder in the Sources window. App data is stored in the Electron user data folder (`~/.config/vinyl-player/` on Linux) as `vinyl.sqlite`, caches and encrypted credentials.

Optional files next to your music:

- `<track>.lrc` for synchronized lyrics;
- `<track>.words.json` for word-level karaoke timing;
- `.translations/<lang>/lines.json` for offline lyric translations;
- `.clips/clips_meta.json`, `.clips/<index>.mp4`, `.clips/lyrics/<index>.json` for full-screen clips and subtitles.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play or pause |
| `V` | Switch between the full-screen clip and vinyl screen |
| `T` | Show or hide large clip subtitles |
| `R` | Switch clip subtitle language between original and translation |
| `L` | Open or close the lyrics screen |
| `Left` / `Right` (`Ctrl+Left` / `Ctrl+Right`) | Seek backward or forward |
| `F11` | Toggle full screen |
| `Ctrl+K` | Open search |
| `Esc` | Close the current window or overlay |

On the album wall and track wall, typing while no input is focused searches the wall. `Enter` plays or opens the selected item, `Tab` moves to the next match, and `Esc` clears the query. On the track wall, the mouse back and forward buttons (M4/M5) move through app history.

## Project structure

```text
app/                 Electron, React and TypeScript application
  src/main/          Main process, providers, storage, windows
  src/preload/       IPC bridge
  src/renderer/      Interface
  src/shared/        Shared types, LRC parser, translations
  tests/             Unit tests
screenshots/         README images
demos/               README demos
```

## License

MIT. See [LICENSE](LICENSE).
