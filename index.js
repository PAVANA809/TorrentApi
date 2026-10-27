/**
 * @file index.js
 * @description Main application server entry point.
 * 
 * Architecture:
 * - server/config.js: Configuration constants, paths, and MIME/file-type utilities.
 * - server/services/torrentEngine.js: WebTorrent lifecycle, integrity checks, and piece management.
 * - server/services/storageService.js: JSON persistence for active torrent streams.
 * - server/services/searchService.js: Multi-provider search and SSE log streamer.
 * - server/services/subtitleService.js: Subtitle format conversion and FFmpeg/FFprobe extraction.
 * - server/services/vlcService.js: Local VLC player path detection and process launcher.
 * - server/routes/searchRoutes.js: SSE search endpoints.
 * - server/routes/torrentRoutes.js: Torrent streaming, files, batch actions, and stats endpoints.
 */

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const { PORT } = require('./server/config');
const { initTorrentEngine } = require('./server/services/torrentEngine');
const searchRoutes = require('./server/routes/searchRoutes');
const torrentRoutes = require('./server/routes/torrentRoutes');

const app = express();

// Middleware
app.use(bodyParser.json());
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// Root Route
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Mount Routes
app.use('/', searchRoutes);
app.use('/api/stream', torrentRoutes);

// Server Startup
(async () => {
    try {
        console.log('[INFO] Initializing WebTorrent Engine...');
        await initTorrentEngine();
        console.log('[INFO] WebTorrent Engine initialized.');

        app.listen(PORT, '0.0.0.0', () => {
            console.log(`Server is running on port:${PORT}`);
        });
    } catch (err) {
        console.error('[FATAL] Failed to start server:', err);
        process.exit(1);
    }
})();
