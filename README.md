# Songarr

**Music discovery, album & single-song request manager for Lidarr.**

Songarr sits alongside **Lidarr**, **Sonarr**, and **Radarr** in your *arr media stack. Search artists, albums, and **individual songs** via MusicBrainz, and request them directly into Lidarr with one click — without monitoring an entire artist discography.

## Key Features

- **Single-Song Search & Request**: Search individual tracks via MusicBrainz recordings (`All | Artists | Albums | Songs`). When a song has an official **Single** release on MusicBrainz, Songarr requests that standalone Single in Lidarr so you download just that song instead of a full album (and clearly badges `Single` vs `Via Album` when no standalone single exists).
- **Drop-In Lidarr Integration**: Works with your existing Lidarr + Prowlarr + qBittorrent/SABnzbd stack.
- **Hardened Reliability**:
  - Startup decryption for Fernet-encrypted `lidarr_api_key` in `config.json` (no more `401 Unauthorized` loops after container restarts).
  - Non-retriable handling for HTTP `400`/`401`/`403`/`404` responses from Lidarr (prevents retry storms and runaway log files).
  - Safe Lucene query escaping for special characters in MusicBrainz artist, album, and song searches.
- **Discovery, Charts & Players**: ListenBrainz, Last.fm, Plex, Jellyfin, Navidrome, and local library support.
- **Drop-In Config Compatible**: Uses `/app/config`, `/app/cache`, `/music`, and port `8688`.

## Desktop downloads

[Download SongArr Desktop from GitHub Releases](https://github.com/ridhgrg-dev/songarr/releases?q=desktop-v).
The desktop app connects to an existing SongArr server. Install it on your computer,
then enter the address you use in your browser. For example, use
`http://elite-omv:8688` when your computer can reach that server. Use HTTPS for a
server accessed over the public internet. To switch servers, choose
**SongArr → Change Server** from the app menu.

| Platform | Package |
| --- | --- |
| macOS | `.dmg` for Apple Silicon (arm64) or Intel (x64) |
| Linux | `.AppImage` for x64 or arm64. Mark it executable before opening it. |
| Windows | `.exe` installer for x64 |

Desktop preview builds are ad-hoc signed on macOS and unsigned on Windows.
macOS Gatekeeper and Windows SmartScreen may flag them. Compare your download
with the release's `SHA256SUMS.txt` before running it.

## Quick Start (Docker Compose)

```yaml
services:
  songarr:
    image: ghcr.io/ridhgrg-dev/songarr:latest
    container_name: songarr
    environment:
      - PUID=1000
      - PGID=1000
      - PORT=8688
      - TZ=America/New_York
    ports:
      - "8688:8688"
    volumes:
      - ./config:/app/config
      - ./cache:/app/cache
      - /path/to/music:/music:ro
    restart: unless-stopped
```

## License & Attribution

Songarr is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

Songarr is an independent fork based on **MusicSeerr v1.4.2** (Copyright © 2025 Harvey Bragg, AGPL-3.0) created to preserve and improve the Lidarr-based music requesting workflow. It is not affiliated with or endorsed by MusicSeerr or DroppedNeedle.

## SongArr Player

Open **`/listen`** on your SongArr server for a focused library and requests view.
It uses the music sources and request permissions you set up in SongArr Web.
On Android or iPhone, you can also install this view from your browser’s
**Install app** or **Add to Home Screen** menu.

The desktop and native mobile clients ask for the SongArr server address once.
The native mobile clients use HTTPS and require the server to be reachable
from the device. Sign-in opens in the device’s browser. Confirm that the code
there matches the one shown in the player, then return to the app.

To offer Google sign-in, configure **Settings → Security → Single Sign-On (OIDC)** in SongArr
Web using a Google OAuth **Web application** client:

- Issuer `https://accounts.google.com`
- Scopes `openid profile email`
- Authorized redirect URI `https://YOUR-SONGARR-HOST/api/v1/auth/oidc/callback`

Enter the matching client ID, client secret, and redirect URI in SongArr and
enable OIDC. Use your server’s actual browser-facing address for the callback.
Google sign-in uses this server configuration across the web and player clients.

### Build the native mobile clients

- **Android 8 or newer.** With the Android SDK and JDK installed, run
  `ANDROID_HOME=/path/to/android-sdk sh mobile/android/build-apk.sh`.
  The debug-signed APK lands in `mobile/android/build/` and can be installed
  with `adb install -r mobile/android/build/SongArr-debug.apk`.
  The script supports the `ANDROID_PLATFORM` and `ANDROID_BUILD_TOOLS_VERSION` SDK selections.
- **iOS 17 or newer.** Open `mobile/ios/SongArr.xcodeproj` in Xcode and run
  **SongArr** on a simulator. Select a development team under **Signing &
  Capabilities** to run on an iPhone.

### Fire TV and Android TV

Build the TV APK with the Android SDK, JDK, and FFmpeg installed.

```sh
sh mobile/firetv/build-firetv-apk.sh
adb install -r mobile/firetv/build/SongArr-FireTV-debug.apk
```

Enter the SongArr address your TV can reach. Home shows mixes, favorites,
recently played tracks, and the last playback position saved on that TV.
Open Now Playing for a larger player, repeat controls, and a sleep timer.
Press the Sleep button to cycle through 15, 30, 45, or 60 minutes, stop at the
end of the track, or turn the timer off. Use the play queue to move, remove,
or shuffle upcoming tracks. Library, Search, Playlists, and
Requests stay available while music plays. In Library, sort albums by
recently added, title, or release year. Local Music also supports filtering by
album or artist name. The remote’s **Menu**
button also opens the server connection and the full web app. **Sign in with
your phone** lets you approve the TV from a phone or computer that can reach
the server. The APK runs on Android-based Fire OS and Android TV.
