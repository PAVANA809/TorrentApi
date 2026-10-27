const express = require("express");
const bodyParser = require('body-parser');
const cors = require('cors');
const scrapeImdb = require('./ScrapeImdb.js');
const fs = require('fs');
const { exec } = require('child_process');
const path = require('path');

require("dotenv").config();

const app = express();
app.use(bodyParser.json());
app.use(cors());
app.use(express.static('public'));

app.get('/', (req, res) => {
    res.sendFile(__dirname + '/public/index.html');
});

const TorrentSearchApi = require('torrent-search-api');

const providers = ['ThePirateBay', '1337x', 'Torrentz2', 'Eztv', 'Yts']; // Add more if needed

const categories = ['All'];

// SSE-enabled search that streams live log messages to the client
async function SearchWithLogs(searchQuery, logFn, cancelSignal) {
    for (const provider of providers) {
        if (cancelSignal.cancelled) throw new Error('Search cancelled by user');
        try {
            logFn('INFO', `Trying provider: ${provider}`);
            TorrentSearchApi.enableProvider(provider);
            let allTorrents = [];
            for (const category of categories) {
                if (cancelSignal.cancelled) throw new Error('Search cancelled by user');
                logFn('INFO', `Searching for "${searchQuery}" in category "${category}" on ${provider}`);
                const torrents = await TorrentSearchApi.search(searchQuery, category, 20);
                logFn('INFO', `Found ${torrents.length} torrents from ${provider} (${category})`);
                allTorrents = [...allTorrents, ...torrents];
            }
            if (cancelSignal.cancelled) throw new Error('Search cancelled by user');
            allTorrents.sort((a, b) => b.seeds - a.seeds);
            const torrentsWithImdb = allTorrents.filter(torrent => torrent.imdb);
            const torrentsWithoutImdb = allTorrents.filter(torrent => !torrent.imdb);
            let prioritizedTorrents = [];
            if (torrentsWithImdb.length > 0) {
                logFn('SUCCESS', `Found ${torrentsWithImdb.length} torrents with IMDB info from ${provider}`);
                try {
                    torrentsWithImdb[0]["imgurl"] = await scrapeImdb.getImdbImg(torrentsWithImdb[0].imdb);
                } catch (imgErr) {
                    logFn('WARN', `Could not fetch IMDB image: ${imgErr.message}`);
                }
            }
            prioritizedTorrents = [...torrentsWithImdb, ...torrentsWithoutImdb];
            if (prioritizedTorrents.length > 0) {
                return prioritizedTorrents;
            } else {
                logFn('WARN', `No torrents found from ${provider}`);
            }
        } catch (error) {
            if (cancelSignal.cancelled) throw error;
            logFn('ERROR', `Error fetching from ${provider}: ${error.message || error}`);
        }
    }
    logFn('ERROR', 'All providers failed or returned no results.');
    return [];
}

// Set a realistic User-Agent for all outgoing HTTP requests
const REALISTIC_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';

// Patch global fetch if available (node-fetch v3+)
if (typeof fetch !== 'undefined') {
    const originalFetch = fetch;
    global.fetch = (url, options = {}) => {
        options.headers = options.headers || {};
        if (!options.headers['User-Agent'] && !options.headers['user-agent']) {
            options.headers['User-Agent'] = REALISTIC_USER_AGENT;
        }
        return originalFetch(url, options);
    };
}

// Patch global http(s) request for libraries using http/https
const http = require('http');
const https = require('https');

function patchAgentRequest(agent) {
    const originalRequest = agent.request;
    agent.request = function patchedRequest(options, callback) {
        if (typeof options === 'object') {
            options.headers = options.headers || {};
            if (!options.headers['User-Agent'] && !options.headers['user-agent']) {
                options.headers['User-Agent'] = REALISTIC_USER_AGENT;
            }
        }
        return originalRequest.call(this, options, callback);
    };
}
patchAgentRequest(http.Agent.prototype);
patchAgentRequest(https.Agent.prototype);

// SSE endpoint: streams live logs + final results to the frontend
app.get('/search/stream/:query', async (req, res) => {
    const query = req.params.query;
    console.log(`[SSE] /search/stream/${query}`);

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const cancelSignal = { cancelled: false };

    // Helper to send an SSE event
    function sendEvent(eventName, data) {
        if (!res.writableEnded) {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        }
    }

    // Log function passed into search
    function logFn(level, message) {
        const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
        const logLine = `[${ts}] [${level}] ${message}`;
        console.log(logLine);
        sendEvent('log', { level, message, timestamp: ts });
    }

    // Cancel if client disconnects
    req.on('close', () => {
        cancelSignal.cancelled = true;
        console.log(`[SSE] Client disconnected, cancelling search for: ${query}`);
    });

    try {
        sendEvent('log', { level: 'INFO', message: `Starting search for "${query}"...`, timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) });
        const data = await SearchWithLogs(query, logFn, cancelSignal);

        if (cancelSignal.cancelled) {
            sendEvent('cancelled', { message: 'Search was cancelled by user.' });
        } else if (!data || data.length === 0) {
            sendEvent('error', { error: 'No torrents found or all providers failed (may be blocked on this host).' });
        } else {
            sendEvent('log', { level: 'SUCCESS', message: `Search complete! Returning ${data.length} results.`, timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) });
            sendEvent('results', { data });
        }
    } catch (error) {
        if (cancelSignal.cancelled) {
            sendEvent('cancelled', { message: 'Search was cancelled by user.' });
        } else {
            console.error(`[SSE ERROR] ${error.message}`);
            sendEvent('error', { error: error.message || 'Internal server error.' });
        }
    } finally {
        if (!res.writableEnded) res.end();
    }
});

// ==================== TORRENT STREAMING ====================
(async () => {
    const { default: WebTorrent } = await import('webtorrent');
    let PieceClass = null;
    try {
        const { default: Piece } = await import('torrent-piece');
        PieceClass = Piece;
    } catch (e) {
        console.warn('[WARN] Could not import torrent-piece:', e.message);
    }

    const client = new WebTorrent();

    // Ensures that any piece with bitfield === false (not verified/not downloaded) has a valid Piece object
    // in torrent.pieces array. This prevents WebTorrent's downloaded & progress getters from throwing TypeError: Cannot read properties of null (reading 'length'/'missing').
    function ensureTorrentPiecesIntegrity(torrent) {
        if (!torrent || !torrent.pieces || !torrent.bitfield) return;
        const totalPieces = torrent.pieces.length;
        for (let i = 0; i < totalPieces; i++) {
            if (!torrent.bitfield.get(i) && !torrent.pieces[i]) {
                const len = (i === totalPieces - 1) ? torrent.lastPieceLength : torrent.pieceLength;
                torrent.pieces[i] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
            }
        }
    }

    // Resolve bundled FFmpeg/FFprobe binary paths (ffmpeg-static + @ffprobe-installer)
    let FFMPEG_PATH = 'ffmpeg';
    let FFPROBE_PATH = 'ffprobe';
    try {
        FFMPEG_PATH = require('ffmpeg-static');
        console.log(`[INFO] Using bundled ffmpeg: ${FFMPEG_PATH}`);
    } catch { console.warn('[WARN] ffmpeg-static not found, falling back to system ffmpeg'); }
    try {
        FFPROBE_PATH = require('@ffprobe-installer/ffprobe').path;
        console.log(`[INFO] Using bundled ffprobe: ${FFPROBE_PATH}`);
    } catch { console.warn('[WARN] @ffprobe-installer not found, falling back to system ffprobe'); }

    // Store active torrents info
    const activeTorrents = new Map();
    const streamsFilePath = path.join(__dirname, 'active_streams.json');

    function saveActiveStreamsToDisk() {
        try {
            const data = [];
            for (const [infoHash, meta] of activeTorrents.entries()) {
                const torrent = client.get(infoHash);
                data.push({
                    infoHash: infoHash,
                    magnet: meta.magnet,
                    addedAt: meta.addedAt,
                    paused: torrent ? torrent.paused : false,
                    selectedFiles: Array.from(meta.selectedFiles || [])
                });
            }
            fs.writeFileSync(streamsFilePath, JSON.stringify(data, null, 2), 'utf-8');
            console.log(`[INFO] Saved ${data.length} active streams to disk.`);
        } catch (err) {
            console.error('[ERROR] Failed to save active streams:', err.message);
        }
    }

    // Load persisted torrents from disk
    async function loadActiveStreamsFromDisk() {
        try {
            if (fs.existsSync(streamsFilePath)) {
                const raw = fs.readFileSync(streamsFilePath, 'utf-8');
                const data = JSON.parse(raw);
                console.log(`[INFO] Found ${data.length} persisted streams. Restoring...`);
                for (const item of data) {
                    try {
                        console.log(`[INFO] Restoring torrent: ${item.infoHash}`);
                        const torrent = client.add(item.magnet, { deselect: true });
                        const selectedFiles = new Set(item.selectedFiles || []);
                        
                        activeTorrents.set(item.infoHash, {
                            addedAt: item.addedAt || Date.now(),
                            magnet: item.magnet,
                            selectedFiles: selectedFiles
                        });
                        
                        torrent.on('ready', () => {
                            if (selectedFiles.size > 0) {
                                torrent.files.forEach((f, idx) => {
                                    if (selectedFiles.has(idx)) {
                                        f.select();
                                    } else {
                                        f.deselect();
                                    }
                                });
                            }
                            if (item.paused) {
                                torrent.pause();
                            }
                        });
                    } catch (addErr) {
                        console.error(`[ERROR] Failed to restore torrent ${item.infoHash}:`, addErr.message);
                    }
                }
            }
        } catch (err) {
            console.error('[ERROR] Failed to load active streams:', err.message);
        }
    }

    // Restore persisted streams immediately
    await loadActiveStreamsFromDisk();

    const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.flv', '.wmv', '.m4v', '.mpeg', '.mpg'];
    const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'];
    const SUBTITLE_EXTS = ['.srt', '.vtt', '.ass', '.ssa', '.sub'];

    function getExt(filename) {
        const idx = filename.lastIndexOf('.');
        return idx === -1 ? '' : filename.slice(idx).toLowerCase();
    }

    function isVideo(filename) {
        return VIDEO_EXTS.includes(getExt(filename));
    }

    function isImage(filename) {
        return IMAGE_EXTS.includes(getExt(filename));
    }

    function isSubtitle(filename) {
        return SUBTITLE_EXTS.includes(getExt(filename));
    }

    // Convert SRT/ASS/SSA subtitle text to WebVTT format for browser compatibility
    function convertToVTT(text, ext) {
        if (ext === '.vtt') return text; // already VTT

        if (ext === '.srt') {
            // SRT -> VTT conversion
            let vtt = 'WEBVTT\n\n';
            // Replace SRT timestamp format (00:00:00,000) with VTT (00:00:00.000)
            const converted = text
                .replace(/\r\n/g, '\n')
                .replace(/\r/g, '\n')
                .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
            // Remove sequence numbers at start of cues
            const cues = converted.split(/\n\n+/);
            for (const cue of cues) {
                const lines = cue.trim().split('\n');
                if (lines.length === 0 || !lines[0]) continue;
                // Skip pure numeric sequence number lines
                const startIdx = /^\d+$/.test(lines[0]) ? 1 : 0;
                const cuePart = lines.slice(startIdx).join('\n').trim();
                if (cuePart) vtt += cuePart + '\n\n';
            }
            return vtt;
        }

        if (ext === '.ass' || ext === '.ssa') {
            // Basic ASS/SSA -> VTT: extract dialogue lines only
            let vtt = 'WEBVTT\n\n';
            const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
            // Parse format header to find field indices
            let formatFields = [];
            for (const line of lines) {
                if (line.startsWith('Format:')) {
                    formatFields = line.replace('Format:', '').split(',').map(f => f.trim());
                }
                if (line.startsWith('Dialogue:')) {
                    const values = line.replace('Dialogue:', '').split(',');
                    const startIdx = formatFields.indexOf('Start');
                    const endIdx = formatFields.indexOf('End');
                    const textIdx = formatFields.indexOf('Text');
                    if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;

                    const start = values[startIdx]?.trim();
                    const end = values[endIdx]?.trim();
                    // Text may contain commas, rejoin from textIdx onward
                    const rawText = values.slice(textIdx).join(',').trim()
                        .replace(/\{[^}]*\}/g, '') // remove ASS tags
                        .replace(/\\N/g, '\n')     // line breaks
                        .replace(/\\n/g, '\n');

                    if (!start || !end || !rawText) continue;

                    // Convert ASS time 0:00:00.00 to VTT 00:00:00.000
                    function assToVttTime(t) {
                        const parts = t.split(':');
                        if (parts.length !== 3) return t;
                        const [h, m, s] = parts;
                        const [sec, cs] = s.split('.');
                        return `${h.padStart(2,'0')}:${m.padStart(2,'0')}:${sec.padStart(2,'0')}.${(cs||'00').padEnd(3,'0')}`;
                    }

                    vtt += `${assToVttTime(start)} --> ${assToVttTime(end)}\n${rawText}\n\n`;
                }
            }
            return vtt;
        }

        // .sub (MicroDVD or plain text) — serve as-is with VTT header as best effort
        return 'WEBVTT\n\n' + text;
    }

    function getMimeType(filename) {
        const ext = getExt(filename);
        const mimeTypes = {
            '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
            '.mov': 'video/quicktime', '.webm': 'video/webm', '.flv': 'video/x-flv',
            '.wmv': 'video/x-ms-wmv', '.m4v': 'video/mp4', '.mpeg': 'video/mpeg', '.mpg': 'video/mpeg',
            '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
            '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml'
        };
        return mimeTypes[ext] || 'application/octet-stream';
    }

    function formatFilesResponse(torrent, meta) {
        ensureTorrentPiecesIntegrity(torrent);
        const selectedFiles = meta?.selectedFiles || new Set();
        return (torrent.files || []).map((f, i) => {
            let downloaded = 0;
            let progress = 0;
            try { downloaded = f.downloaded || 0; } catch (_) {}
            try { progress = f.progress || 0; } catch (_) {}
            const normPath = (f.path || f.name).replace(/\\/g, '/');
            return {
                index: i,
                name: f.name,
                path: normPath,
                size: f.length,
                downloaded,
                progress,
                selected: selectedFiles.has(i),
                type: isVideo(f.name) ? 'video' : isImage(f.name) ? 'image' : isSubtitle(f.name) ? 'subtitle' : 'other'
            };
        });
    }

    // Add torrent from magnet link
    app.post('/api/stream/add', async (req, res) => {
        const { magnet } = req.body;
        if (!magnet) {
            return res.status(400).json({ error: 'Magnet link is required' });
        }

        try {
            // Check if already added by magnet URI
            let existing = await client.get(magnet);
            if (existing && existing.files) {
                let meta = activeTorrents.get(existing.infoHash);
                if (!meta) {
                    meta = {
                        addedAt: Date.now(),
                        magnet: magnet,
                        selectedFiles: new Set()
                    };
                    activeTorrents.set(existing.infoHash, meta);
                    saveActiveStreamsToDisk();
                }
                const files = formatFilesResponse(existing, meta);
                return res.json({
                    infoHash: existing.infoHash,
                    name: existing.name,
                    files: files,
                    progress: existing.progress,
                    paused: existing.paused,
                    status: 'existing'
                });
            }

            // Add with deselect: true so it doesn't automatically download all files
            const torrent = client.add(magnet, { deselect: true });
            
            // Wait for ready event (metadata + store ready)
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Timeout fetching metadata (no peers or bad link)')), 60000);
                
                const onReady = () => {
                    clearTimeout(timeout);
                    cleanup();
                    resolve();
                };
                const onError = (err) => {
                    clearTimeout(timeout);
                    cleanup();
                    reject(err);
                };
                const cleanup = () => {
                    torrent.off('ready', onReady);
                    torrent.off('error', onError);
                };
                
                torrent.on('ready', onReady);
                torrent.on('error', onError);
            });

            if (!torrent.files || !Array.isArray(torrent.files)) {
                return res.status(500).json({ error: 'Torrent has no files' });
            }

            const meta = {
                addedAt: Date.now(),
                magnet: magnet,
                selectedFiles: new Set()
            };
            activeTorrents.set(torrent.infoHash, meta);
            saveActiveStreamsToDisk();

            const files = formatFilesResponse(torrent, meta);

            res.json({
                infoHash: torrent.infoHash,
                name: torrent.name,
                files: files,
                progress: torrent.progress,
                paused: torrent.paused,
                status: 'added'
            });
        } catch (error) {
            console.error('[ERROR] Adding torrent:', error.message);
            try {
                // If it timed out or failed, make sure we clean it up so we don't leave dead torrents in client
                const pendingTorrent = await client.get(magnet);
                if (pendingTorrent) {
                    await client.remove(pendingTorrent, { destroyStore: true });
                }
            } catch (cleanupErr) {
                console.error('[ERROR] Cleanup torrent failed:', cleanupErr.message);
            }
            res.status(500).json({ error: error.message || 'Failed to add torrent' });
        }
    });

    // Get all active torrents running on the server
    app.get('/api/stream', async (req, res) => {
        const torrentsList = [];
        for (const [infoHash, meta] of activeTorrents.entries()) {
            const torrent = await client.get(infoHash);
            if (torrent) {
                ensureTorrentPiecesIntegrity(torrent);
                let progress = 0;
                let downloaded = 0;
                try { progress = torrent.progress || 0; } catch (_) {}
                try { downloaded = torrent.downloaded || 0; } catch (_) {}
                torrentsList.push({
                    infoHash: torrent.infoHash,
                    name: torrent.name,
                    progress,
                    downloadSpeed: torrent.downloadSpeed || 0,
                    uploadSpeed: torrent.uploadSpeed || 0,
                    numPeers: torrent.numPeers || 0,
                    length: torrent.length || 0,
                    downloaded,
                    paused: torrent.paused,
                    addedAt: meta.addedAt
                });
            } else {
                // Remove inactive from server state if it disappeared
                activeTorrents.delete(infoHash);
            }
        }
        res.json({ torrents: torrentsList });
    });

    // Get torrent files
    app.get('/api/stream/:infoHash/files', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        const meta = activeTorrents.get(torrent.infoHash);
        const files = formatFilesResponse(torrent, meta);

        res.json({
            infoHash: torrent.infoHash,
            name: torrent.name,
            files: files,
            progress: torrent.progress,
            downloadSpeed: torrent.downloadSpeed,
            uploadSpeed: torrent.uploadSpeed,
            numPeers: torrent.numPeers,
            paused: torrent.paused
        });
    });

    // Stream video file with range support
    app.get('/api/stream/:infoHash/stream/:fileIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files[fileIndex];
        if (!file) {
            return res.status(404).json({ error: 'File not found' });
        }

        // Auto-select this file for download
        const meta = activeTorrents.get(torrent.infoHash);
        if (meta) {
            meta.selectedFiles = meta.selectedFiles || new Set();
            meta.selectedFiles.add(fileIndex);
            saveActiveStreamsToDisk();
        }
        if (torrent.paused) {
            torrent.resume();
        }
        file.select();

        const range = req.headers.range;
        const mimeType = getMimeType(file.name);

        if (!range) {
            res.setHeader('Content-Type', mimeType);
            res.setHeader('Content-Length', file.length);
            res.setHeader('Accept-Ranges', 'bytes');
            const stream = file.createReadStream();
            stream.pipe(res);
            stream.on('error', (err) => {
                console.error('[STREAM ERROR]', err.message);
            });
            res.on('close', () => {
                stream.destroy();
            });
            return;
        }

        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : file.length - 1;
        const chunksize = (end - start) + 1;

        res.setHeader('Content-Range', `bytes ${start}-${end}/${file.length}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', chunksize);
        res.setHeader('Content-Type', mimeType);
        res.status(206);

        const stream = file.createReadStream({ start, end });
        stream.pipe(res);
        stream.on('error', (err) => {
            console.error('[STREAM ERROR (range)]', err.message);
        });
        res.on('close', () => {
            stream.destroy();
        });
    });

    // Serve subtitle file as WebVTT (converts SRT/ASS on-the-fly)
    app.get('/api/stream/:infoHash/subtitle/:fileIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files[fileIndex];
        if (!file) {
            return res.status(404).json({ error: 'File not found' });
        }

        try {
            const ext = getExt(file.name);
            const chunks = [];
            const stream = file.createReadStream();

            stream.on('data', chunk => chunks.push(chunk));
            stream.on('end', () => {
                try {
                    const rawText = Buffer.concat(chunks).toString('utf-8');
                    const vttContent = convertToVTT(rawText, ext);
                    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.send(vttContent);
                } catch (convErr) {
                    console.error('[SUBTITLE CONV ERROR]', convErr.message);
                    res.status(500).json({ error: 'Failed to convert subtitle' });
                }
            });
            stream.on('error', err => {
                console.error('[SUBTITLE STREAM ERROR]', err.message);
                res.status(500).json({ error: 'Subtitle stream error' });
            });
        } catch (err) {
            console.error('[SUBTITLE ERROR]', err.message);
            res.status(500).json({ error: err.message });
        }
    });

    // ---- FFmpeg helpers ----
    const { spawn } = require('child_process');

    // Probe embedded subtitle tracks in a video file using ffprobe
    // GET /api/stream/:infoHash/probe-subs/:fileIndex
    app.get('/api/stream/:infoHash/probe-subs/:fileIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files[fileIndex];
        if (!file) return res.status(404).json({ error: 'File not found' });

        const port = process.env.PORT || 3000;
        const streamUrl = `http://127.0.0.1:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

        try {
            const result = await new Promise((resolve, reject) => {
                const args = [
                    '-v', 'quiet',
                    '-print_format', 'json',
                    '-show_streams',
                    '-select_streams', 's',   // only subtitle streams
                    '-i', streamUrl
                ];
                const proc = spawn(FFPROBE_PATH, args);
                let stdout = '';
                let stderr = '';
                proc.stdout.on('data', d => stdout += d);
                proc.stderr.on('data', d => stderr += d);
                proc.on('close', code => {
                    if (stdout) {
                        try { resolve(JSON.parse(stdout)); }
                        catch (e) { reject(new Error('ffprobe JSON parse error')); }
                    } else {
                        reject(new Error(`ffprobe exited (${code}): ${stderr.slice(0, 200)}`));
                    }
                });
                proc.on('error', err => reject(new Error('ffprobe not found: ' + err.message)));
                // Timeout safety
                setTimeout(() => { proc.kill(); reject(new Error('ffprobe timeout')); }, 30000);
            });

            // Build a clean list of subtitle tracks
            const tracks = (result.streams || []).map((s, i) => {
                const lang = s.tags?.language || s.tags?.LANGUAGE || null;
                const title = s.tags?.title || s.tags?.TITLE || null;
                const codec = s.codec_name || 'unknown';
                const label = [title, lang ? `[${lang}]` : null].filter(Boolean).join(' ') || `Track ${s.index}`;
                return {
                    trackIndex: i,          // subtitle-stream index (0-based among subtitle streams)
                    streamIndex: s.index,   // absolute stream index in file
                    label,
                    lang,
                    title,
                    codec
                };
            });

            res.json({ tracks });
        } catch (err) {
            console.error('[PROBE-SUBS ERROR]', err.message);
            res.status(500).json({ error: err.message });
        }
    });

    // Extract an embedded subtitle track as WebVTT via ffmpeg
    // GET /api/stream/:infoHash/embedded-sub/:fileIndex/:trackIndex
    app.get('/api/stream/:infoHash/embedded-sub/:fileIndex/:trackIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

        const fileIndex = parseInt(req.params.fileIndex);
        const trackIndex = parseInt(req.params.trackIndex); // subtitle-stream index (0-based)
        const file = torrent.files[fileIndex];
        if (!file) return res.status(404).json({ error: 'File not found' });

        const port = process.env.PORT || 3000;
        const streamUrl = `http://127.0.0.1:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');

        // ffmpeg: read the stream URL, pick subtitle stream s:trackIndex, output as webvtt to stdout
        const args = [
            '-v', 'error',
            '-i', streamUrl,
            '-map', `0:s:${trackIndex}`,
            '-f', 'webvtt',
            'pipe:1'
        ];

        console.log(`[EMBEDDED-SUB] ffmpeg -map 0:s:${trackIndex} (track ${trackIndex})`);
        const proc = spawn(FFMPEG_PATH, args);

        proc.stdout.pipe(res);

        proc.stderr.on('data', d => {
            console.error('[FFMPEG SUBTITLE STDERR]', d.toString().slice(0, 200));
        });

        proc.on('error', err => {
            console.error('[FFMPEG ERROR]', err.message);
            if (!res.headersSent) {
                res.status(500).json({ error: 'ffmpeg not found or failed: ' + err.message });
            }
        });

        res.on('close', () => {
            proc.kill('SIGKILL');
        });
    });

    // Serve image or other file

    app.get('/api/stream/:infoHash/file/:fileIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files[fileIndex];
        if (!file) {
            return res.status(404).json({ error: 'File not found' });
        }

        res.setHeader('Content-Type', getMimeType(file.name));
        res.setHeader('Content-Length', file.length);
        const stream = file.createReadStream();
        stream.pipe(res);
        stream.on('error', (err) => {
            console.error('[FILE STREAM ERROR]', err.message);
        });
        res.on('close', () => {
            stream.destroy();
        });
    });

    // Remove torrent
    app.delete('/api/stream/:infoHash', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }
        
        try {
            await client.remove(req.params.infoHash, { destroyStore: true });
            activeTorrents.delete(req.params.infoHash);
            saveActiveStreamsToDisk();
            res.json({ message: 'Torrent removed' });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Pause torrent
    app.post('/api/stream/:infoHash/pause', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }
        try {
            torrent.pause();
            saveActiveStreamsToDisk();
            res.json({ message: 'Torrent paused', paused: true });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Resume torrent
    app.post('/api/stream/:infoHash/resume', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }
        try {
            torrent.resume();
            saveActiveStreamsToDisk();
            res.json({ message: 'Torrent resumed', paused: false });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Pause all files download (deselect all pieces)
    app.post('/api/stream/:infoHash/files/pause-all', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        try {
            if (torrent.pieces && torrent.pieces.length > 0) {
                torrent.deselect(0, torrent.pieces.length - 1);
            }
            if (torrent.files) {
                torrent.files.forEach(f => f.deselect());
            }
            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) {
                meta.selectedFiles = meta.selectedFiles || new Set();
                meta.selectedFiles.clear();
                saveActiveStreamsToDisk();
            }
            res.json({ message: 'All file downloads paused', count: torrent.files ? torrent.files.length : 0 });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Resume all files download (select all pieces)
    app.post('/api/stream/:infoHash/files/resume-all', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        try {
            if (torrent.paused) {
                torrent.resume();
            }
            if (torrent.pieces && torrent.pieces.length > 0) {
                torrent.select(0, torrent.pieces.length - 1);
            }
            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) {
                meta.selectedFiles = meta.selectedFiles || new Set();
                if (torrent.files) {
                    torrent.files.forEach((f, i) => {
                        f.select();
                        meta.selectedFiles.add(i);
                    });
                }
                saveActiveStreamsToDisk();
            }
            res.json({ message: 'All file downloads resumed', count: torrent.files ? torrent.files.length : 0 });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Select a specific file to download
    app.post('/api/stream/:infoHash/files/:fileIndex/select', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files && torrent.files[fileIndex];
        if (!file) return res.status(404).json({ error: 'File not found' });

        try {
            if (torrent.paused) {
                torrent.resume();
            }
            file.select();
            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) {
                meta.selectedFiles = meta.selectedFiles || new Set();
                meta.selectedFiles.add(fileIndex);
                saveActiveStreamsToDisk();
            }
            res.json({ message: 'File selected for download', fileIndex });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Deselect a specific file from downloading
    app.post('/api/stream/:infoHash/files/:fileIndex/deselect', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files && torrent.files[fileIndex];
        if (!file) return res.status(404).json({ error: 'File not found' });

        try {
            file.deselect();
            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) {
                meta.selectedFiles = meta.selectedFiles || new Set();
                meta.selectedFiles.delete(fileIndex);
                saveActiveStreamsToDisk();
            }
            res.json({ message: 'File paused from download', fileIndex });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Select only this specific file (pause/deselect all others)
    app.post('/api/stream/:infoHash/files/:fileIndex/select-only', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files && torrent.files[fileIndex];
        if (!file) return res.status(404).json({ error: 'File not found' });

        try {
            if (torrent.pieces && torrent.pieces.length > 0) {
                torrent.deselect(0, torrent.pieces.length - 1);
            }
            if (torrent.files) {
                torrent.files.forEach(f => f.deselect());
            }
            if (torrent.paused) {
                torrent.resume();
            }
            file.select();

            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) {
                meta.selectedFiles = meta.selectedFiles || new Set();
                meta.selectedFiles.clear();
                meta.selectedFiles.add(fileIndex);
                saveActiveStreamsToDisk();
            }
            res.json({ message: 'Only file selected for download/streaming', fileIndex });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Batch select or deselect files (e.g. for an entire folder/season)
    app.post('/api/stream/:infoHash/files/batch', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const { action, indices } = req.body;
        if (!Array.isArray(indices)) return res.status(400).json({ error: 'indices array required' });

        try {
            const meta = activeTorrents.get(torrent.infoHash);
            if (meta) meta.selectedFiles = meta.selectedFiles || new Set();

            if (action === 'select') {
                if (torrent.paused) torrent.resume();
                indices.forEach(idx => {
                    const f = torrent.files && torrent.files[idx];
                    if (f) {
                        f.select();
                        if (meta) meta.selectedFiles.add(idx);
                    }
                });
            } else if (action === 'deselect') {
                indices.forEach(idx => {
                    const f = torrent.files && torrent.files[idx];
                    if (f) {
                        f.deselect();
                        if (meta) meta.selectedFiles.delete(idx);
                    }
                });
            }
            saveActiveStreamsToDisk();
            res.json({ message: `Batch ${action} completed`, count: indices.length });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Helper function to clear downloaded content of an individual file from disk & memory
    function clearSingleFileContent(torrent, meta, fileIndex) {
        const file = torrent.files && torrent.files[fileIndex];
        if (!file) return { success: false, error: 'File not found' };

        try {
            // 1. Delete or truncate file on disk to reclaim storage FIRST
            const candidatePaths = [
                torrent.path ? path.join(torrent.path, file.path) : null,
                torrent.path ? path.join(torrent.path, file.name) : null,
                file.path
            ].filter(Boolean);

            let deletedOnDisk = false;
            for (const p of candidatePaths) {
                if (fs.existsSync(p)) {
                    try {
                        fs.unlinkSync(p);
                        deletedOnDisk = true;
                        console.log(`[CLEAR CONTENT] Deleted file from disk: ${p}`);
                        break;
                    } catch (unlinkErr) {
                        try {
                            fs.truncateSync(p, 0);
                            deletedOnDisk = true;
                            console.log(`[CLEAR CONTENT] Truncated file to 0 bytes: ${p}`);
                            break;
                        } catch (trErr) {
                            console.warn(`[CLEAR CONTENT] Could not delete/truncate ${p}:`, trErr.message);
                        }
                    }
                }
            }

            // 2. Deselect file first
            try { file.deselect(); } catch (_) {}
            if (torrent.deselect && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
                try { torrent.deselect(file._startPiece, file._endPiece, false); } catch (_) {}
            }

            // 3. Mark pieces unverified in WebTorrent without leaving null pieces in torrent.pieces
            if (torrent.pieces && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
                for (let p = file._startPiece; p <= file._endPiece; p++) {
                    try {
                        if (typeof torrent._markUnverified === 'function') {
                            torrent._markUnverified(p);
                        } else {
                            if (torrent.bitfield) torrent.bitfield.set(p, false);
                            const len = (p === torrent.pieces.length - 1) ? torrent.lastPieceLength : torrent.pieceLength;
                            torrent.pieces[p] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
                        }
                    } catch (err) {
                        if (torrent.bitfield) {
                            try { torrent.bitfield.set(p, false); } catch (_) {}
                        }
                        const len = (p === torrent.pieces.length - 1) ? torrent.lastPieceLength : torrent.pieceLength;
                        torrent.pieces[p] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
                    }
                }
            }

            // 4. Deselect again (in case _markUnverified marked it selected)
            try { file.deselect(); } catch (_) {}
            if (torrent.deselect && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
                try { torrent.deselect(file._startPiece, file._endPiece, false); } catch (_) {}
            }

            // 5. Ensure overall piece integrity
            ensureTorrentPiecesIntegrity(torrent);

            // 6. Reset progress and downloaded counters
            file.downloaded = 0;
            file.progress = 0;
            file.done = false;

            // 7. Update metadata tracking
            if (meta && meta.selectedFiles) {
                meta.selectedFiles.delete(fileIndex);
            }

            return { success: true, fileIndex, deletedOnDisk };
        } catch (err) {
            console.error(`[CLEAR CONTENT ERROR] File ${fileIndex}:`, err.message);
            return { success: false, error: err.message };
        }
    }

    // Clear content of a specific file (e.g. watched episode) to reclaim disk space
    app.post('/api/stream/:infoHash/files/:fileIndex/clear', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const fileIndex = parseInt(req.params.fileIndex);
        const meta = activeTorrents.get(torrent.infoHash);
        const result = clearSingleFileContent(torrent, meta, fileIndex);
        if (!result.success) return res.status(500).json({ error: result.error });
        saveActiveStreamsToDisk();
        res.json({ message: 'Episode content cleared successfully', fileIndex, result });
    });

    // Batch clear content for multiple files (e.g. all watched episodes)
    app.post('/api/stream/:infoHash/files/clear-batch', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
        const { indices } = req.body;
        if (!Array.isArray(indices)) return res.status(400).json({ error: 'indices array required' });
        const meta = activeTorrents.get(torrent.infoHash);
        const results = indices.map(idx => clearSingleFileContent(torrent, meta, idx));
        saveActiveStreamsToDisk();
        res.json({ message: `Cleared content for ${indices.length} files`, results });
    });

    // Get stats for a torrent
    app.get('/api/stream/:infoHash/stats', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        ensureTorrentPiecesIntegrity(torrent);

        const meta = activeTorrents.get(torrent.infoHash);
        const selectedSet = meta?.selectedFiles || new Set();
        const filesStats = (torrent.files || []).map((f, i) => {
            let progress = 0;
            let downloaded = 0;
            try { progress = f.progress || 0; } catch (_) {}
            try { downloaded = f.downloaded || 0; } catch (_) {}
            return {
                index: i,
                progress,
                downloaded,
                selected: selectedSet.has(i)
            };
        });

        let torrentProgress = 0;
        let torrentDownloaded = 0;
        try { torrentProgress = torrent.progress || 0; } catch (_) {}
        try { torrentDownloaded = torrent.downloaded || 0; } catch (_) {}

        res.json({
            infoHash: torrent.infoHash,
            name: torrent.name,
            progress: torrentProgress,
            downloadSpeed: torrent.downloadSpeed || 0,
            uploadSpeed: torrent.uploadSpeed || 0,
            numPeers: torrent.numPeers || 0,
            length: torrent.length || 0,
            downloaded: torrentDownloaded,
            paused: torrent.paused,
            files: filesStats
        });
    });

    // Helper function to find a VLC executable for the current platform
    function getVlcPath() {
        return new Promise((resolve) => {
            const configuredPath = process.env.VLC_PATH;
            if (configuredPath) {
                return resolve(configuredPath);
            }

            const commonPaths = process.platform === 'win32' ? [
                'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
                'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe'
            ] : [
                '/usr/bin/vlc',
                '/usr/bin/cvlc',
                '/bin/vlc',
                '/bin/cvlc'
            ];

            for (const p of commonPaths) {
                if (fs.existsSync(p)) {
                    return resolve(p);
                }
            }

            if (process.platform === 'win32') {
                // Try querying Windows registry
                exec('reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\vlc.exe" /ve', (err, stdout) => {
                    if (!err && stdout) {
                        const match = stdout.match(/REG_SZ\s+(.+)/);
                        if (match && match[1]) {
                            const registryPath = match[1].trim();
                            if (fs.existsSync(registryPath)) {
                                return resolve(registryPath);
                            }
                        }
                    }

                    resolve('vlc');
                });
            } else {
                resolve('cvlc');
            }
        });
    }

    // Launch VLC for a video stream locally
    app.post('/api/stream/:infoHash/play-vlc/:fileIndex', async (req, res) => {
        const torrent = await client.get(req.params.infoHash);
        if (!torrent) {
            return res.status(404).json({ error: 'Torrent not found' });
        }

        const fileIndex = parseInt(req.params.fileIndex);
        const file = torrent.files[fileIndex];
        if (!file) {
            return res.status(404).json({ error: 'File not found' });
        }

        const port = process.env.PORT || 3000;
        const host = req.hostname === 'localhost' || req.hostname === '127.0.0.1' ? req.hostname : 'localhost';
        const streamUrl = `http://${host}:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

        try {
            const vlcPath = await getVlcPath();
            console.log(`[VLC Launcher] Spawning VLC from path: ${vlcPath} with URL: ${streamUrl}`);
            
            // Spawn VLC in the background (detached so it doesn't block node)
            const command = `"${vlcPath}" "${streamUrl}"`;
            exec(command, (err) => {
                if (err) {
                    console.error('[VLC Launcher Error]', err.message);
                }
            });

            res.json({ message: 'VLC launcher triggered successfully', streamUrl });
        } catch (err) {
            console.error('[VLC Launcher Error]', err.message);
            res.status(500).json({ error: 'Failed to launch VLC player: ' + err.message });
        }
    });

    const port = process.env.PORT || 3000;
    app.listen(port, '0.0.0.0', () => {
        console.log(`Server is running on port:${port}`);
    });
})();
