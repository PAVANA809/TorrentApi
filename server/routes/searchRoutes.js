/**
 * @file searchRoutes.js
 * @description Express router for torrent search endpoints and Server-Sent Events (SSE).
 *
 * Routes:
 * - GET /search/stream/:query: Streams real-time search logs, provider statuses, and chunked results via SSE.
 * - POST /search/resolve-magnet: Resolves magnet URI for results that only include a detail URL.
 */

const express = require('express');
const router = express.Router();
const {
    getSupportedProviders,
    resolveTorrentMagnet,
    SearchStream
} = require('../services/searchService');

router.get('/search/stream/:query', async (req, res) => {
    const query = (req.params.query || '').trim();
    console.log(`[SSE] /search/stream/${query}`);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    if (!query) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'Search query cannot be empty.' })}\n\n`);
        return res.end();
    }

    const abortController = new AbortController();
    const cancelSignal = { cancelled: false, abortController };
    const startedAt = Date.now();
    const providersSummary = {};
    let totalStreamed = 0;
    let streamCompleted = false;

    function nowTimestamp() {
        return new Date().toISOString().replace('T', ' ').slice(0, 19);
    }

    function sendEvent(eventName, data) {
        if (!res.writableEnded) {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        }
    }

    function logFn(level, message) {
        const ts = nowTimestamp();
        console.log(`[${ts}] [${level}] ${message}`);
        sendEvent('log', { level, message, timestamp: ts });
    }

    req.on('close', () => {
        if (streamCompleted) return;
        cancelSignal.cancelled = true;
        abortController.abort();
        console.log(`[SSE] Client disconnected, cancelling search for: ${query}`);
    });

    try {
        const providers = getSupportedProviders();
        sendEvent('providers', { providers });
        logFn('INFO', `Starting parallel search across ${providers.length} providers (${providers.join(', ')}) for "${query}"...`);

        await SearchStream(query, {
            logFn,
            cancelSignal,
            onResultsChunk: ({ provider, items }) => {
                if (cancelSignal.cancelled || !items || items.length === 0) return;
                totalStreamed += items.length;
                sendEvent('results_chunk', { provider, items });
            },
            onProviderDone: (statusInfo) => {
                providersSummary[statusInfo.provider] = statusInfo;
                sendEvent('provider_status', statusInfo);
            }
        });

        const elapsedMs = Date.now() - startedAt;

        if (cancelSignal.cancelled) {
            streamCompleted = true;
            sendEvent('cancelled', { message: 'Search was cancelled by user.' });
        } else if (totalStreamed === 0) {
            streamCompleted = true;
            sendEvent('error', { error: 'No torrents found across any provider.' });
        } else {
            streamCompleted = true;
            logFn('SUCCESS', `All providers finished in ${(elapsedMs / 1000).toFixed(2)}s! Streamed ${totalStreamed} total results.`);
            sendEvent('done', {
                total: totalStreamed,
                elapsedMs,
                providersSummary
            });
        }
    } catch (error) {
        streamCompleted = true;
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

router.post('/search/resolve-magnet', async (req, res) => {
    try {
        const magnet = await resolveTorrentMagnet(req.body);
        res.json({ magnet });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to resolve magnet link' });
    }
});

module.exports = router;
