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
