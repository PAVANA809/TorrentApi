/**
 * @file torrentRoutes.js
 * @description Express router for all torrent management, streaming, subtitle, and VLC endpoints.
 * 
 * Mounted at: /api/stream
 * 
 * Routes:
 * - POST /add: Adds a torrent via magnet URI and resolves metadata.
 * - GET /: Returns list of all active torrents running on the server.
 * - GET /:infoHash/files: Returns list of files in a specific torrent.
 * - GET /:infoHash/stats: Real-time progress, speed, peer count, and per-file statistics.
 * - GET /:infoHash/stream/:fileIndex: Streams video with HTTP Range header (seeking) support.
 * - GET /:infoHash/subtitle/:fileIndex: Serves converted WebVTT subtitle track.
 * - GET /:infoHash/probe-subs/:fileIndex: Probes embedded subtitle streams via ffprobe.
 * - GET /:infoHash/embedded-sub/:fileIndex/:trackIndex: Streams embedded subtitle as WebVTT via ffmpeg.
 * - GET /:infoHash/file/:fileIndex: Direct download or viewing of any file.
 * - DELETE /:infoHash: Stops and removes torrent from server memory and disk store.
 * - POST /:infoHash/pause: Pauses downloading for the torrent.
 * - POST /:infoHash/resume: Resumes downloading for the torrent.
 * - POST /:infoHash/files/pause-all: Deselects all pieces across the torrent.
 * - POST /:infoHash/files/resume-all: Selects all pieces across the torrent.
 * - POST /:infoHash/files/:fileIndex/select: Selects a specific file for download.
 * - POST /:infoHash/files/:fileIndex/deselect: Pauses/deselects a specific file.
 * - POST /:infoHash/files/:fileIndex/select-only: Deselects all files except the chosen episode.
 * - POST /:infoHash/files/batch: Batch selects or deselects an array of file indices.
 * - POST /:infoHash/files/:fileIndex/clear: Reclaims disk space by purging a single episode's content.
 * - POST /:infoHash/files/clear-batch: Batch purges downloaded content for watched episodes.
 * - POST /:infoHash/play-vlc/:fileIndex: Launches local VLC player pointing to the stream.
 */

const express = require('express');
const router = express.Router();
const { PORT, getExt, getMimeType } = require('../config');
const {
    getClient,
    getActiveTorrents,
    saveStreams,
    ensureTorrentPiecesIntegrity,
    formatFilesResponse,
    clearSingleFileContent
} = require('../services/torrentEngine');
const {
    convertToVTT,
    probeEmbeddedSubtitles,
    spawnSubtitleStream
} = require('../services/subtitleService');
const { launchVlc } = require('../services/vlcService');

// Add torrent from magnet link
router.post('/add', async (req, res) => {
    const { magnet } = req.body;
    if (!magnet) {
        return res.status(400).json({ error: 'Magnet link is required' });
    }

    const client = getClient();
    const activeTorrents = getActiveTorrents();

    try {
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
                saveStreams();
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

        const torrent = client.add(magnet, { deselect: true });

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
        saveStreams();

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
router.get('/', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            activeTorrents.delete(infoHash);
        }
    }
    res.json({ torrents: torrentsList });
});

// Get torrent files
router.get('/:infoHash/files', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
router.get('/:infoHash/stream/:fileIndex', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) {
        return res.status(404).json({ error: 'Torrent not found' });
    }

    const fileIndex = parseInt(req.params.fileIndex);
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) {
        return res.status(404).json({ error: 'File not found' });
    }

    const meta = activeTorrents.get(torrent.infoHash);
    if (meta) {
        meta.selectedFiles = meta.selectedFiles || new Set();
        meta.selectedFiles.add(fileIndex);
        saveStreams();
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
        stream.on('error', (err) => console.error('[STREAM ERROR]', err.message));
        res.on('close', () => stream.destroy());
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
    stream.on('error', (err) => console.error('[STREAM ERROR (range)]', err.message));
    res.on('close', () => stream.destroy());
});

// Serve subtitle file as WebVTT
router.get('/:infoHash/subtitle/:fileIndex', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) {
        return res.status(404).json({ error: 'Torrent not found' });
    }

    const fileIndex = parseInt(req.params.fileIndex);
    const file = torrent.files && torrent.files[fileIndex];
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

// Probe embedded subtitle tracks via ffprobe
router.get('/:infoHash/probe-subs/:fileIndex', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

    const fileIndex = parseInt(req.params.fileIndex);
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) return res.status(404).json({ error: 'File not found' });

    const port = PORT;
    const streamUrl = `http://127.0.0.1:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

    try {
        const tracks = await probeEmbeddedSubtitles(streamUrl);
        res.json({ tracks });
    } catch (err) {
        console.error('[PROBE-SUBS ERROR]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Extract embedded subtitle track as WebVTT via ffmpeg
router.get('/:infoHash/embedded-sub/:fileIndex/:trackIndex', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

    const fileIndex = parseInt(req.params.fileIndex);
    const trackIndex = parseInt(req.params.trackIndex);
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) return res.status(404).json({ error: 'File not found' });

    const port = PORT;
    const streamUrl = `http://127.0.0.1:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');

    const proc = spawnSubtitleStream(streamUrl, trackIndex);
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

// Serve static file directly
router.get('/:infoHash/file/:fileIndex', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

    const fileIndex = parseInt(req.params.fileIndex);
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) return res.status(404).json({ error: 'File not found' });

    res.setHeader('Content-Type', getMimeType(file.name));
    res.setHeader('Content-Length', file.length);
    const stream = file.createReadStream();
    stream.pipe(res);
    stream.on('error', (err) => console.error('[FILE STREAM ERROR]', err.message));
    res.on('close', () => stream.destroy());
});

// Remove torrent
router.delete('/:infoHash', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });

    try {
        await client.remove(req.params.infoHash, { destroyStore: true });
        activeTorrents.delete(req.params.infoHash);
        saveStreams();
        res.json({ message: 'Torrent removed' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Pause torrent
router.post('/:infoHash/pause', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
    try {
        torrent.pause();
        saveStreams();
        res.json({ message: 'Torrent paused', paused: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Resume torrent
router.post('/:infoHash/resume', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
    try {
        torrent.resume();
        saveStreams();
        res.json({ message: 'Torrent resumed', paused: false });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Pause all file downloads (deselect all pieces)
router.post('/:infoHash/files/pause-all', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            saveStreams();
        }
        res.json({ message: 'All file downloads paused', count: torrent.files ? torrent.files.length : 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Resume all file downloads (select all pieces)
router.post('/:infoHash/files/resume-all', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            saveStreams();
        }
        res.json({ message: 'All file downloads resumed', count: torrent.files ? torrent.files.length : 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Select a specific file to download
router.post('/:infoHash/files/:fileIndex/select', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            saveStreams();
        }
        res.json({ message: 'File selected for download', fileIndex });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Deselect a specific file from downloading
router.post('/:infoHash/files/:fileIndex/deselect', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            saveStreams();
        }
        res.json({ message: 'File paused from download', fileIndex });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Select only this specific file (pause/deselect all others)
router.post('/:infoHash/files/:fileIndex/select-only', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
            saveStreams();
        }
        res.json({ message: 'Only file selected for download/streaming', fileIndex });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Batch select or deselect files (e.g. for an entire folder/season)
router.post('/:infoHash/files/batch', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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
        saveStreams();
        res.json({ message: `Batch ${action} completed`, count: indices.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Clear content of a specific file (e.g. watched episode) to reclaim disk space
router.post('/:infoHash/files/:fileIndex/clear', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
    const fileIndex = parseInt(req.params.fileIndex);
    const meta = activeTorrents.get(torrent.infoHash);
    const result = clearSingleFileContent(torrent, meta, fileIndex);
    if (!result.success) return res.status(500).json({ error: result.error });
    saveStreams();
    res.json({ message: 'Episode content cleared successfully', fileIndex, result });
});

// Batch clear content for multiple files (e.g. all watched episodes)
router.post('/:infoHash/files/clear-batch', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) return res.status(404).json({ error: 'Torrent not found' });
    const { indices } = req.body;
    if (!Array.isArray(indices)) return res.status(400).json({ error: 'indices array required' });
    const meta = activeTorrents.get(torrent.infoHash);
    const results = indices.map(idx => clearSingleFileContent(torrent, meta, idx));
    saveStreams();
    res.json({ message: `Cleared content for ${indices.length} files`, results });
});

// Get stats for a torrent
router.get('/:infoHash/stats', async (req, res) => {
    const client = getClient();
    const activeTorrents = getActiveTorrents();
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

// Launch VLC for a video stream locally
router.post('/:infoHash/play-vlc/:fileIndex', async (req, res) => {
    const client = getClient();
    const torrent = await client.get(req.params.infoHash);
    if (!torrent) {
        return res.status(404).json({ error: 'Torrent not found' });
    }

    const fileIndex = parseInt(req.params.fileIndex);
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) {
        return res.status(404).json({ error: 'File not found' });
    }

    const port = PORT;
    const host = req.hostname === 'localhost' || req.hostname === '127.0.0.1' ? req.hostname : 'localhost';
    const streamUrl = `http://${host}:${port}/api/stream/${torrent.infoHash}/stream/${fileIndex}`;

    try {
        const { vlcPath } = await launchVlc(streamUrl);
        res.json({ message: 'VLC launcher triggered successfully', streamUrl, vlcPath });
    } catch (err) {
        console.error('[VLC Launcher Error]', err.message);
        res.status(500).json({ error: 'Failed to launch VLC player: ' + err.message });
    }
});

module.exports = router;
