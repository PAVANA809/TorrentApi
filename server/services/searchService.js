/**
 * @file searchService.js
 * @description Multi-provider torrent searching via torrent-search-api with live SSE logging and User-Agent spoofing.
 * 
 * Functions:
 * - patchGlobalUserAgent(): Injects realistic Chrome User-Agent header into all outbound HTTP/HTTPS requests.
 * - SearchWithLogs(searchQuery, logFn, cancelSignal): Searches enabled torrent providers sequentially with live status callbacks.
 */

const http = require('http');
const https = require('https');
const TorrentSearchApi = require('torrent-search-api');
const scrapeImdb = require('../../ScrapeImdb.js');
const { REALISTIC_USER_AGENT } = require('../config');

const providers = ['ThePirateBay', '1337x', 'Torrentz2', 'Eztv', 'Yts'];
const categories = ['All'];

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

/**
 * Executes a search across torrent providers while streaming live log messages.
 * 
 * @param {string} searchQuery The user's query string
 * @param {Function} logFn Callback function (level, message) => void
 * @param {Object} cancelSignal Object with .cancelled boolean property
 * @returns {Promise<Array>} List of torrent search results sorted by seeders
 */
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

module.exports = {
    patchGlobalUserAgent,
    SearchWithLogs
};
