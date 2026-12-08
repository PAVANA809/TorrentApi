# Architecture & Codebase Map

> **AI-Friendly Reference**: This document provides an exhaustive, fast-lookup directory map of the TorrentApi codebase. Use this guide to find functions, routes, state variables, and services without having to read through large files.

---

## 📁 Repository Structure

```
TorrentApi/
├── index.js                     # Main Express server entry point (< 50 lines)
├── ScrapeImdb.js                # Helper to fetch IMDb poster images
├── active_streams.json          # Persisted torrent streams on disk
├── ARCHITECTURE.md              # Fast lookup architecture guide (this file)
├── server/
│   ├── config.js                # Centralized constants, paths, MIME types, and file helpers
│   ├── services/
│   │   ├── torrentEngine.js     # WebTorrent client lifecycle, piece verification, disk purge
│   │   ├── storageService.js    # JSON serialization of active streams
│   │   ├── searchService.js     # Multi-provider torrent search & SSE log streamer
│   │   ├── subtitleService.js   # SRT/ASS -> WebVTT conversion, ffprobe & ffmpeg extraction
│   │   └── vlcService.js        # Local VLC executable discovery & background launcher
│   └── routes/
│       ├── searchRoutes.js      # SSE search route: GET /search/stream/:query
│       └── torrentRoutes.js     # All /api/stream routes (stream, stats, files, clear, VLC)
└── public/
    ├── index.html               # Clean HTML markup (free of inline CSS and heavy scripts)
    ├── css/
    │   └── style.css            # Dark glassmorphic design system, animations, badges
    └── js/
        ├── utils.js             # General utilities (toast notifications, formatting, escaping)
        ├── subtitles.js         # Subtitle track selection, appearance styling, and cue CSS
        ├── player.js            # Video playback, HTML5 player mounting, watched status
        ├── torrent-files.js     # Folder tree explorer, episode rows, batch & clear actions
        ├── search.js            # Torrent search bar, SSE live terminal, results sorting
        └── app.js               # Main client controller, tab navigation, 3s stats polling
```

---

## ⚡ Quick Lookup: "Where is...?"

| Need to find or modify... | Location | Key Function / Variable |
| :--- | :--- | :--- |
| **Server port & binary paths** | [server/config.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/config.js) | `PORT`, `FFMPEG_PATH`, `FFPROBE_PATH` |
| **File extensions & MIME types** | [server/config.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/config.js) | `VIDEO_EXTS`, `getMimeType()`, `isVideo()` |
| **WebTorrent client initialization** | [server/services/torrentEngine.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/torrentEngine.js) | `initTorrentEngine()`, `getClient()` |
| **Piece integrity (`null` check)** | [server/services/torrentEngine.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/torrentEngine.js) | `ensureTorrentPiecesIntegrity()` |
| **Delete file content from disk** | [server/services/torrentEngine.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/torrentEngine.js) | `clearSingleFileContent()` |
| **Active streams JSON load/save** | [server/services/storageService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/storageService.js) | `saveActiveStreamsToDisk()`, `loadActiveStreamsFromDisk()` |
| **Torrent indexer searching (TPB, 1337x...)** | [server/services/searchService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/searchService.js) | `SearchWithLogs()`, `providers` |
| **SRT/ASS to WebVTT subtitle conversion** | [server/services/subtitleService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/subtitleService.js) | `convertToVTT()` |
| **Detect embedded subtitles with FFprobe** | [server/services/subtitleService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/subtitleService.js) | `probeEmbeddedSubtitles()` |
| **Extract embedded subtitle with FFmpeg** | [server/services/subtitleService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/subtitleService.js) | `spawnSubtitleStream()` |
| **Launch VLC Media Player locally** | [server/services/vlcService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/vlcService.js) | `getVlcPath()`, `launchVlc()` |
| **Search SSE route** | [server/routes/searchRoutes.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/routes/searchRoutes.js) | `GET /search/stream/:query` |
| **Torrent streaming / API endpoints** | [server/routes/torrentRoutes.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/routes/torrentRoutes.js) | `POST /api/stream/add`, `GET /:infoHash/stats`... |
| **Toast notifications & Byte formatting** | [public/js/utils.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/utils.js) | `showToast()`, `formatBytes()`, `escapeHtml()` |
| **Search frontend & live terminal** | [public/js/search.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/search.js) | `search()`, `appendLogLine()`, `renderResults()` |
| **Subtitle appearance & `localStorage`** | [public/js/subtitles.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/subtitles.js) | `loadSavedSubStyle()`, `setSubStyle()`, `buildCueCSS()` |
| **In-Player Subtitle Modal (Netflix style)** | [public/js/subtitles.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/subtitles.js) | `toggleInplayerSubModal()`, `switchInplayerTab()`, `renderSubtitlePanel()` |
| **Video player & in-player overlay** | [public/js/player.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/player.js) | `injectVideoTag()`, `togglePlayerFullscreen()`, `showInplayerControls()` |
| **Hierarchical folder tree & Episode rows** | [public/js/torrent-files.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/torrent-files.js) | `buildFileTree()`, `renderFileRow()`, `clearFileContent()` |
| **Client tabs, torrent load & polling** | [public/js/app.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/app.js) | `switchTab()`, `loadActiveStreams()`, `startStatsPolling()` |
| **Styles, themes & CSS design tokens** | [public/css/style.css](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/css/style.css) | `:root`, `.torrent-card`, `.file-row`, `.tree-node` |

---

## 🛠️ Backend Architecture

### 1. [server/config.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/config.js)
Contains all environment settings, binary discovery for `ffmpeg-static` and `@ffprobe-installer`, extension definitions, and MIME type resolution.
- **Exported Properties**: `PORT`, `STREAMS_FILE_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`, `REALISTIC_USER_AGENT`, `VIDEO_EXTS`, `IMAGE_EXTS`, `SUBTITLE_EXTS`, `MIME_TYPES`.
- **Exported Helpers**: `getExt(filename)`, `isVideo(filename)`, `isImage(filename)`, `isSubtitle(filename)`, `getMimeType(filename)`.

### 2. [server/services/torrentEngine.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/torrentEngine.js)
The core WebTorrent client manager. Protects against null piece crashes and provides disk reclamation logic.
- `initTorrentEngine()`: Dynamically imports ESM `webtorrent` & `torrent-piece` and restores streams.
- `ensureTorrentPiecesIntegrity(torrent)`: Fixes WebTorrent issue where deselected pieces left as `null` cause `TypeError: Cannot read properties of null (reading 'length'/'missing')`.
- `clearSingleFileContent(torrent, meta, fileIndex)`: Unlinks or truncates the file on disk to free storage space, deselects pieces, and marks bits unverified.
- `formatFilesResponse(torrent, meta)`: Maps file metadata for API responses.

### 3. [server/services/storageService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/storageService.js)
Manages saving and loading active torrents to `active_streams.json`.
- `saveActiveStreamsToDisk(activeTorrents, client, filePath)`: Serializes current torrent state.
- `loadActiveStreamsFromDisk(activeTorrents, client, filePath, onTorrentReady)`: Re-adds torrents upon server restart.

### 4. [server/services/searchService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/searchService.js)
Integrates with `torrent-search-api` across multiple providers (`ThePirateBay`, `1337x`, `Torrentz2`, `Eztv`, `Yts`).
- `patchGlobalUserAgent()`: Spoofs User-Agent on all `http.Agent`, `https.Agent`, and `fetch` requests.
- `SearchWithLogs(searchQuery, logFn, cancelSignal)`: Iterates providers with real-time logging callbacks.

### 5. [server/services/subtitleService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/subtitleService.js)
Handles conversion and extraction of subtitle formats.
- `convertToVTT(text, ext)`: Transcodes `.srt`, `.ass`, or `.ssa` subtitles into standard WebVTT.
- `probeEmbeddedSubtitles(streamUrl)`: Executes `ffprobe` to list internal subtitle tracks in video files.
- `spawnSubtitleStream(streamUrl, trackIndex)`: Spawns an `ffmpeg` process to pipe WebVTT subtitle data on stdout.

### 6. [server/services/vlcService.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/services/vlcService.js)
Handles local desktop VLC playback.
- `getVlcPath()`: Checks custom env, standard Windows/Linux installation folders, and Windows registry.
- `launchVlc(streamUrl)`: Launches VLC detached in the background.

### 7. [server/routes/searchRoutes.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/routes/searchRoutes.js)
Express router for search functionality:
- `GET /search/stream/:query`: Opens an SSE channel, streams live progress lines, and delivers final results.

### 8. [server/routes/torrentRoutes.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/server/routes/torrentRoutes.js)
Express router mounted at `/api/stream`:
- `/add`, `/`, `/:infoHash/files`, `/:infoHash/stats`
- `/:infoHash/stream/:fileIndex`, `/:infoHash/file/:fileIndex`
- `/:infoHash/pause`, `/:infoHash/resume`
- `/:infoHash/files/pause-all`, `/resume-all`, `/batch`, `/:fileIndex/select`, `/:fileIndex/deselect`, `/:fileIndex/select-only`
- `/:infoHash/files/:fileIndex/clear`, `/:infoHash/files/clear-batch`
- `/:infoHash/subtitle/:fileIndex`, `/:infoHash/probe-subs/:fileIndex`, `/:infoHash/embedded-sub/:fileIndex/:trackIndex`
- `/:infoHash/play-vlc/:fileIndex`, `DELETE /:infoHash`

---

## 🎨 Frontend Architecture

### 1. [public/js/utils.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/utils.js)
General shared helpers:
- `showToast(message, type)`: Animated toasts with icons.
- `escapeHtml(text)`, `escapeId(str)`: String sanitizers.
- `formatBytes(bytes)`, `parseSizeToBytes(sizeStr)`: Size converters.
- `scrollToPlayer()`: Viewport navigation helper.

### 2. [public/js/search.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/search.js)
Search tab logic:
- Manages `EventSource` connection for `/search/stream/:query`.
- Live terminal log animations (`appendLogLine()`, `setTerminalStatus()`).
- Renders results cards and handles sorting by seeds, peers, size, or title.

### 3. [public/js/subtitles.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/subtitles.js)
Full subtitle management and styling engine:
- Persists user preferences (`torrent_sub_style`) in `localStorage`.
- Dynamically creates and updates `<style id="cue-style-tag">` with customized `::cue` CSS rules.
- Manages standalone subtitle files as well as embedded MKV tracks via `ffprobe`/`ffmpeg`.

### 4. [public/js/player.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/player.js)
Video playback and watched history:
- Mounts HTML5 `<video>` tag with byte-range streaming support.
- Watched episodes tracking in `localStorage` under `watched_episodes_<infoHash>`. Automatically marks episodes watched upon reaching ≥85% duration or playback finish (`ended` event).
- Local VLC launcher and stream URL clipboard helpers.

### 5. [public/js/torrent-files.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/torrent-files.js)
Hierarchical file explorer and episode manager:
- `buildFileTree(files)` converts flat file paths into nested season/directory trees.
- Folder collapsible tree view with batch download, batch pause, and folder badges.
- Single-episode prioritized streaming (`playFileOnly()`: downloads only the selected episode).
- Single and batch disk cleanup (`clearFileContent()`, `clearAllWatchedFiles()`).

### 6. [public/js/app.js](file:///c:/Users/Pavana%20H%20A/OneDrive/Desktop/oopsera/my%20site/TorrentApi/public/js/app.js)
Application orchestrator:
- Tab navigation (`switchTab()`).
- Active torrents sidebar loader and 3-second live stats polling (`startStatsPolling()`).
- Torrent pause/resume and global keyboard shortcuts (Enter to search, Esc to close player).

---

## 📡 API Route Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Serves main UI (`public/index.html`) |
| `GET` | `/search/stream/:query` | SSE live search logs + final torrent results |
| `POST` | `/api/stream/add` | Adds magnet URI, awaits metadata, returns files list |
| `GET` | `/api/stream` | Lists all active torrents running on server |
| `GET` | `/api/stream/:infoHash/files` | Lists files and download status for a torrent |
| `GET` | `/api/stream/:infoHash/stats` | Real-time progress, speed, peers, and file stats |
| `GET` | `/api/stream/:infoHash/stream/:fileIndex` | HTTP range streaming for video playback |
| `GET` | `/api/stream/:infoHash/subtitle/:fileIndex` | Converts and serves standalone subtitle as WebVTT |
| `GET` | `/api/stream/:infoHash/probe-subs/:fileIndex` | Probes internal subtitle streams via ffprobe |
| `GET` | `/api/stream/:infoHash/embedded-sub/:fileIndex/:trackIndex` | Extracts embedded subtitle stream as WebVTT via ffmpeg |
| `GET` | `/api/stream/:infoHash/file/:fileIndex` | Direct download / view of any file |
| `DELETE` | `/api/stream/:infoHash` | Stops torrent and removes from server |
| `POST` | `/api/stream/:infoHash/pause` | Pauses entire torrent session |
| `POST` | `/api/stream/:infoHash/resume` | Resumes entire torrent session |
| `POST` | `/api/stream/:infoHash/files/pause-all` | Deselects all pieces across torrent |
| `POST` | `/api/stream/:infoHash/files/resume-all` | Selects all pieces across torrent |
| `POST` | `/api/stream/:infoHash/files/:fileIndex/select` | Selects a single file to download |
| `POST` | `/api/stream/:infoHash/files/:fileIndex/deselect` | Pauses download for a single file |
| `POST` | `/api/stream/:infoHash/files/:fileIndex/select-only` | Selects ONLY this file (pauses all other files) |
| `POST` | `/api/stream/:infoHash/files/batch` | Batch selects/deselects array of indices |
| `POST` | `/api/stream/:infoHash/files/:fileIndex/clear` | Purges downloaded data of a single file from disk |
| `POST` | `/api/stream/:infoHash/files/clear-batch` | Batch purges downloaded data for multiple files |
| `POST` | `/api/stream/:infoHash/play-vlc/:fileIndex` | Launches local VLC Player pointing to stream URL |
