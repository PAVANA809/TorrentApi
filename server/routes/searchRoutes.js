/**
 * @file searchRoutes.js
 * @description Express router for torrent search endpoints and Server-Sent Events (SSE).
 * 
 * Routes:
 * - GET /search/stream/:query: Streams real-time search logs and results via SSE.
 */

const express = require('express');
const router = express.Router();
const { SearchWithLogs } = require('../services/searchService');

router.get('/search/stream/:query', async (req, res) => {
    const query = req.params.query;
    console.log(`[SSE] /search/stream/${query}`);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const cancelSignal = { cancelled: false };

    function sendEvent(eventName, data) {
        if (!res.writableEnded) {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        }
    }

    function logFn(level, message) {
        const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
        const logLine = `[${ts}] [${level}] ${message}`;
        console.log(logLine);
        sendEvent('log', { level, message, timestamp: ts });
    }

    req.on('close', () => {
        cancelSignal.cancelled = true;
        console.log(`[SSE] Client disconnected, cancelling search for: ${query}`);
    });

    try {
        sendEvent('log', {
            level: 'INFO',
            message: `Starting search for "${query}"...`,
            timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19)
        });

        const data = await SearchWithLogs(query, logFn, cancelSignal);

        if (cancelSignal.cancelled) {
            sendEvent('cancelled', { message: 'Search was cancelled by user.' });
        } else if (!data || data.length === 0) {
            sendEvent('error', { error: 'No torrents found or all providers failed (may be blocked on this host).' });
        } else {
            sendEvent('log', {
                level: 'SUCCESS',
                message: `Search complete! Returning ${data.length} results.`,
                timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19)
            });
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

module.exports = router;
