/**
 * @file searchService.js
 * @description Multi-provider torrent searching across ApiBay, Knaben, Archive.org, and torrent-search-api
 * with parallel execution, AbortController cancellation, per-provider timeouts, and chunked result streaming.
 *
 * Functions:
 * - patchGlobalUserAgent(): Injects realistic Chrome User-Agent header into all outbound HTTP/HTTPS requests.
 * - getSupportedProviders(): Returns the ordered list of configured torrent providers.
 * - resolveTorrentMagnet(torrent): Resolves a magnet URI for providers that only return detail page links (e.g., 1337x).
 * - SearchStream(searchQuery, options): Searches all providers concurrently and streams result chunks in real time.
 * - SearchWithLogs(searchQuery, logFn, cancelSignal): Backward-compatible wrapper returning aggregated results.
 */

const http = require('http');
const https = require('https');
const axios = require('axios');
const TorrentSearchApi = require('torrent-search-api');
const { REALISTIC_USER_AGENT } = require('../config');

const DIRECT_PROVIDERS = ['ApiBay', 'Knaben', 'Archive.org'];
const TORRENT_SEARCH_API_PROVIDERS = ['ThePirateBay', '1337x', 'Torrentz2', 'Eztv', 'Yts'];
const ALL_PROVIDERS = [...DIRECT_PROVIDERS, ...TORRENT_SEARCH_API_PROVIDERS];

const PROVIDER_TIMEOUT_MS = 12000;
const STREAM_CHUNK_SIZE = 50;
const KNABEN_PAGE_SIZE = 300;
const KNABEN_MAX_PAGES = 2; // Up to 600 results from Knaben
const ARCHIVE_MAX_ROWS = 300;
const TORRENT_SEARCH_API_LIMIT = 100;

const DEFAULT_TRACKERS = [
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.stealth.si:80/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://tracker.bittor.pw:1337/announce',
    'udp://public.popcorn-tracker.org:6969/announce',
    'udp://tracker.dler.org:6969/announce',
    'udp://exodus.desync.com:6969/announce',
    'udp://open.demonii.com:1337/announce'
];

const ARCHIVE_TRACKERS = [
    'http://bt1.archive.org:6969/announce',
    'http://bt2.archive.org:6969/announce',
    'udp://tracker.opentrackr.org:1337/announce'
];

/**
 * Patches global fetch and http(s).Agent to avoid scraper blocks from torrent indexers.
 */
function patchGlobalUserAgent() {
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
}

// Apply request patch immediately
patchGlobalUserAgent();

function formatBytes(bytes) {
    const num = Number(bytes);
    if (!num || num <= 0 || Number.isNaN(num)) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(num) / Math.log(k)), sizes.length - 1);
    return `${parseFloat((num / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function parseSizeToBytes(sizeStr) {
    if (typeof sizeStr === 'number' && !Number.isNaN(sizeStr)) return sizeStr;
    if (!sizeStr) return 0;
    const clean = String(sizeStr).replace(/,/g, '').trim();
    const match = clean.match(/^([0-9.]+)\s*([A-Za-z]+)?$/);
    if (!match) return 0;
    const value = parseFloat(match[1]);
    if (Number.isNaN(value)) return 0;
    const unit = (match[2] || 'B').toUpperCase().charAt(0);
    const multipliers = {
        B: 1,
        K: 1024,
        M: 1024 * 1024,
        G: 1024 * 1024 * 1024,
        T: 1024 * 1024 * 1024 * 1024
    };
    return Math.round(value * (multipliers[unit] || 1));
}

function extractInfoHash(magnet) {
    if (!magnet) return '';
    const match = String(magnet).match(/btih:([a-zA-Z0-9]{32,40})/i);
    return match ? match[1].toLowerCase() : '';
}

function buildMagnet(infoHash, name, trackers = DEFAULT_TRACKERS, webSeeds = []) {
    if (!infoHash) return '';
    const dn = name ? `&dn=${encodeURIComponent(name)}` : '';
    const trList = Array.isArray(trackers) && trackers.length > 0 ? trackers : DEFAULT_TRACKERS;
    const tr = trList.map(t => `&tr=${encodeURIComponent(t)}`).join('');
    const ws = (Array.isArray(webSeeds) ? webSeeds : [])
        .map(w => `&ws=${encodeURIComponent(w)}`)
        .join('');
    return `magnet:?xt=urn:btih:${infoHash}${dn}${tr}${ws}`;
}

function escapeLuceneQuery(query) {
    const cleaned = String(query || '')
        .replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned) return cleaned;
    return `"${String(query || '').replace(/"/g, '').trim()}"`;
}

function getSupportedProviders() {
    return [...ALL_PROVIDERS];
}

function emitResultChunks(items, provider, onResultsChunk, cancelSignal) {
    if (!Array.isArray(items) || items.length === 0) return;
    for (let i = 0; i < items.length; i += STREAM_CHUNK_SIZE) {
        if (cancelSignal?.cancelled) return;
        const chunk = items.slice(i, i + STREAM_CHUNK_SIZE);
        onResultsChunk({ provider, items: chunk });
    }
}

/**
 * Searches ApiBay JSON endpoint (returns up to 100 results per query).
 */
async function searchApiBay(searchQuery, { cancelSignal, onResultsChunk }) {
    const url = `https://apibay.org/q.php?q=${encodeURIComponent(searchQuery)}&cat=0`;
    const response = await axios.get(url, {
        timeout: PROVIDER_TIMEOUT_MS,
        signal: cancelSignal?.abortController?.signal,
        headers: { 'User-Agent': REALISTIC_USER_AGENT }
    });

    const raw = Array.isArray(response.data) ? response.data : [];
    const normalized = [];

    for (const r of raw) {
        if (!r || r.id === '0' || r.name === 'No results returned') continue;
        const hash = String(r.info_hash || '').trim();
        if (!hash || /^0+$/.test(hash)) continue;

        const sizeBytes = parseInt(r.size, 10) || 0;
        const title = r.name || 'Untitled';
        const magnet = buildMagnet(hash, title, DEFAULT_TRACKERS);
        const addedSec = parseInt(r.added, 10);

        normalized.push({
            provider: 'ApiBay',
            id: r.id,
            title,
            seeds: parseInt(r.seeders, 10) || 0,
            peers: parseInt(r.leechers, 10) || 0,
            size: formatBytes(sizeBytes),
            sizeBytes,
            magnet,
            infoHash: hash.toLowerCase(),
            time: addedSec ? new Date(addedSec * 1000).toUTCString() : '',
            category: r.category ? String(r.category) : '',
            imdb: r.imdb || '',
            numFiles: parseInt(r.num_files, 10) || 0
        });
    }

    emitResultChunks(normalized, 'ApiBay', onResultsChunk, cancelSignal);
    return normalized;
}

/**
 * Searches Knaben API v1 (POST JSON) across up to KNABEN_MAX_PAGES pages, streaming each page immediately.
 */
async function searchKnaben(searchQuery, { logFn, cancelSignal, onResultsChunk }) {
    const allNormalized = [];
    let totalReported = null;

    for (let page = 0; page < KNABEN_MAX_PAGES; page++) {
        if (cancelSignal?.cancelled) break;

        const from = page * KNABEN_PAGE_SIZE;
        const payload = {
            query: searchQuery,
            order_by: 'seeders',
            order_direction: 'desc',
            size: KNABEN_PAGE_SIZE,
            from,
            hide_unsafe: false,
            hide_xxx: false
        };

        const response = await axios.post('https://api.knaben.org/v1', payload, {
            timeout: PROVIDER_TIMEOUT_MS,
            signal: cancelSignal?.abortController?.signal,
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': REALISTIC_USER_AGENT
            }
        });

        const hits = Array.isArray(response.data?.hits) ? response.data.hits : [];
        if (totalReported === null && response.data?.total?.value !== undefined) {
            totalReported = Number(response.data.total.value);
        }

        const pageItems = [];
        for (const hit of hits) {
            if (!hit || !hit.title) continue;
            const hash = hit.hash ? String(hit.hash).trim() : '';
            const magnet = hit.magnetUrl || (hash ? buildMagnet(hash, hit.title, hit.trackers || DEFAULT_TRACKERS) : '');
            const link = hit.link || '';
            if (!magnet && !link) continue;

            const sizeBytes = Number(hit.bytes) || 0;
            const infoHash = (hash || extractInfoHash(magnet)).toLowerCase();

            pageItems.push({
                provider: 'Knaben',
                origin: hit.tracker || hit.cachedOrigin || '',
                id: hit.id || infoHash || hit.title,
                title: hit.title,
                seeds: Number(hit.seeders ?? hit.liveSeeders ?? 0) || 0,
                peers: Number(hit.peers ?? hit.livePeers ?? 0) || 0,
                size: formatBytes(sizeBytes),
                sizeBytes,
                magnet,
                link,
                desc: hit.details || '',
                infoHash,
                time: hit.date || '',
                category: hit.category || ''
            });
        }

        allNormalized.push(...pageItems);
        emitResultChunks(pageItems, 'Knaben', onResultsChunk, cancelSignal);

        if (hits.length < KNABEN_PAGE_SIZE) break;
        if (totalReported !== null && allNormalized.length >= totalReported) break;
    }

    if (totalReported !== null && totalReported > allNormalized.length) {
        logFn('INFO', `Knaben reported ${totalReported} total matches; fetched top ${allNormalized.length}.`);
    }

    return allNormalized;
}

/**
 * Searches Internet Archive (archive.org) for items with Archive BitTorrent manifests.
 */
async function searchArchiveOrg(searchQuery, { cancelSignal, onResultsChunk }) {
    const safeQuery = escapeLuceneQuery(searchQuery);
    const response = await axios.get('https://archive.org/advancedsearch.php', {
        timeout: PROVIDER_TIMEOUT_MS,
        signal: cancelSignal?.abortController?.signal,
        headers: { 'User-Agent': REALISTIC_USER_AGENT },
        params: {
            q: `(${safeQuery}) AND format:("Archive BitTorrent")`,
            'fl[]': ['identifier', 'title', 'item_size', 'downloads', 'mediatype', 'btih', 'publicdate'],
            'sort[]': 'downloads desc',
            rows: ARCHIVE_MAX_ROWS,
            page: 1,
            output: 'json'
        }
    });

    const docs = Array.isArray(response.data?.response?.docs) ? response.data.response.docs : [];
    const normalized = [];

    for (const doc of docs) {
        if (!doc || !doc.identifier) continue;
        const rawBtih = Array.isArray(doc.btih) ? doc.btih[0] : doc.btih;
        const btih = rawBtih ? String(rawBtih).trim() : '';
        const torrentUrl = `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(doc.identifier)}_archive.torrent`;
        if (!btih) continue;

        const rawTitle = Array.isArray(doc.title) ? doc.title[0] : doc.title;
        const title = rawTitle ? String(rawTitle) : String(doc.identifier);
        const rawSize = Array.isArray(doc.item_size) ? doc.item_size[0] : doc.item_size;
        const sizeBytes = Number(rawSize) || 0;
        const magnet = buildMagnet(btih, title, ARCHIVE_TRACKERS, ['https://archive.org/download/']);

        normalized.push({
            provider: 'Archive.org',
            id: doc.identifier,
            title,
            seeds: 1, // Archive.org items are backed by HTTP webseeds + bt1/bt2 trackers
            peers: 0,
            size: sizeBytes > 0 ? formatBytes(sizeBytes) : 'N/A',
            sizeBytes,
            magnet,
            link: torrentUrl,
            desc: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
            imgurl: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
            infoHash: btih.toLowerCase(),
            downloads: Number(doc.downloads) || 0,
            time: doc.publicdate || '',
            category: doc.mediatype || ''
        });
    }

    emitResultChunks(normalized, 'Archive.org', onResultsChunk, cancelSignal);
    return normalized;
}

/**
 * Searches a single torrent-search-api provider with timeout protection.
 */
async function searchTorrentSearchApiProvider(provider, searchQuery, { cancelSignal, onResultsChunk }) {
    TorrentSearchApi.enableProvider(provider);

    let timeoutHandle = null;
    const rawResults = await Promise.race([
        TorrentSearchApi.search([provider], searchQuery, 'All', TORRENT_SEARCH_API_LIMIT),
        new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => {
                reject(new Error(`Timed out after ${PROVIDER_TIMEOUT_MS / 1000}s`));
            }, PROVIDER_TIMEOUT_MS);
        })
    ]);
    if (timeoutHandle) clearTimeout(timeoutHandle);

    if (cancelSignal?.cancelled) return [];

    const list = Array.isArray(rawResults) ? rawResults : [];
    const normalized = [];

    for (const r of list) {
        if (!r || !r.title) continue;
        if (r.id === '0' || r.title === 'No results returned') continue;
        if (r.magnet && r.magnet.includes('0000000000000000000000000000000000000000')) continue;

        const sizeBytes = parseSizeToBytes(r.size);
        const magnet = r.magnet || '';
        const link = r.link || '';
        const desc = r.desc || '';
        if (!magnet && !link && !desc) continue;

        normalized.push({
            ...r,
            provider: r.provider || provider,
            title: r.title,
            seeds: Number(r.seeds) || 0,
            peers: Number(r.peers) || 0,
            size: r.size || (sizeBytes > 0 ? formatBytes(sizeBytes) : 'N/A'),
            sizeBytes,
            magnet,
            link,
            desc,
            infoHash: extractInfoHash(magnet)
        });
    }

    emitResultChunks(normalized, provider, onResultsChunk, cancelSignal);
    return normalized;
}

/**
 * Resolves a magnet URI for a torrent object that only has a detail URL (e.g. 1337x).
 */
async function resolveTorrentMagnet(torrent) {
    if (!torrent) throw new Error('Torrent details are required');
    if (torrent.magnet) return torrent.magnet;
    if (torrent.provider && torrent.desc) {
        TorrentSearchApi.enableProvider(torrent.provider);
        const magnet = await Promise.race([
            TorrentSearchApi.getMagnet(torrent),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Magnet resolution timed out')), 10000))
        ]);
        if (magnet) return magnet;
    }
    if (torrent.link) return torrent.link;
    throw new Error('Could not resolve magnet link for this torrent');
}

/**
 * Queries all providers concurrently and streams normalized result chunks as each provider resolves.
 *
 * @param {string} searchQuery
 * @param {Object} options
 * @param {Function} options.logFn - (level, message) => void
 * @param {Function} options.onResultsChunk - ({ provider, items }) => void
 * @param {Function} [options.onProviderDone] - ({ provider, status, count, error }) => void
 * @param {Object} [options.cancelSignal] - { cancelled: boolean, abortController?: AbortController }
 * @returns {Promise<Array>} Aggregated list of all results sorted by seeds descending
 */
async function SearchStream(searchQuery, {
    logFn = () => {},
    onResultsChunk = () => {},
    onProviderDone = () => {},
    cancelSignal = { cancelled: false }
} = {}) {
    const context = { logFn, onResultsChunk, cancelSignal };
    const aggregated = [];

    const tasks = ALL_PROVIDERS.map(async (provider) => {
        if (cancelSignal.cancelled) return;
        logFn('INFO', `Querying provider: ${provider}...`);
        const startedAt = Date.now();

        try {
            let items = [];
            if (provider === 'ApiBay') {
                items = await searchApiBay(searchQuery, context);
            } else if (provider === 'Knaben') {
                items = await searchKnaben(searchQuery, context);
            } else if (provider === 'Archive.org') {
                items = await searchArchiveOrg(searchQuery, context);
            } else {
                items = await searchTorrentSearchApiProvider(provider, searchQuery, context);
            }

            if (cancelSignal.cancelled) return;

            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
            if (items.length > 0) {
                logFn('SUCCESS', `${provider} returned ${items.length} results in ${elapsed}s.`);
                aggregated.push(...items);
            } else {
                logFn('WARN', `${provider} returned 0 results (${elapsed}s).`);
            }
            onProviderDone({ provider, status: 'done', count: items.length });
        } catch (error) {
            if (cancelSignal.cancelled || axios.isCancel?.(error) || error.name === 'CanceledError') {
                onProviderDone({ provider, status: 'cancelled', count: 0 });
                return;
            }
            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
            const msg = error.message || String(error);
            logFn('ERROR', `${provider} failed (${elapsed}s): ${msg}`);
            onProviderDone({ provider, status: 'error', count: 0, error: msg });
        }
    });

    await Promise.allSettled(tasks);

    aggregated.sort((a, b) => (b.seeds - a.seeds) || ((b.peers || 0) - (a.peers || 0)));
    return aggregated;
}

/**
 * Backward-compatible wrapper returning aggregated results across all providers.
 */
async function SearchWithLogs(searchQuery, logFn, cancelSignal) {
    return SearchStream(searchQuery, { logFn, cancelSignal });
}

module.exports = {
    patchGlobalUserAgent,
    getSupportedProviders,
    resolveTorrentMagnet,
    SearchStream,
    SearchWithLogs
};
