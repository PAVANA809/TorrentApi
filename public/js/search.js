/**
 * @file search.js
 * @description Torrent provider search logic, incremental SSE stream receiver, deduplication,
 * provider filtering, sorting, and frontend pagination.
 *
 * State:
 * - activeSearchEventSource: Current SSE connection to /search/stream/:query.
 * - searchResults: Deduplicated list of torrent search results streamed from all providers.
 * - currentPageItems: Currently displayed page slice for safe index-based actions.
 *
 * Functions:
 * - search(): Initiates SSE search, handles live terminal logs, provider status, and chunked results.
 * - cancelSearch(): Closes active SSE stream and stops pending search.
 * - sortSearchResults(mode): Sorts results by seeds, peers, size, or name (toggling asc/desc).
 * - selectProviderFilter(provider): Filters results by a specific provider or All.
 * - goToSearchPage(page): Navigates to a given page of results.
 * - changeSearchPageSize(size): Updates page size and re-renders from page 1.
 * - renderResults(torrents): Renders search result cards with seeds, peers, sizes, and actions.
 * - copyMagnetText(index): Copies magnet/torrent URI of a search result to clipboard.
 * - streamResultByIndex(index): Streams a result (resolving magnet if needed).
 */

let searchResults = [];
let resultsByKey = new Map();
let rawResultsCount = 0;
let providerStatusMap = new Map();
let providerOrder = [];

let activeProviderFilter = 'All';
let resultsFilterQuery = '';
let currentSortMode = 'seeds';
let currentSortDir = 'desc';
let currentPage = 1;
let searchPageSize = 20;
let currentPageItems = [];

let activeSearchEventSource = null;
let renderDebounceTimer = null;

function appendLogLine(level, message, timestamp) {
    const output = document.getElementById('search-log-output');
    if (!output) return;
    const line = document.createElement('div');
    line.className = 'log-line';
    line.innerHTML = `
        <span class="log-ts">${escapeHtml(timestamp || '')}</span>
        <span class="log-level ${escapeHtml(level)}">${escapeHtml(level)}</span>
        <span class="log-msg">${escapeHtml(message)}</span>
    `;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
}

function setTerminalStatus(state, text) {
    const dot = document.getElementById('terminalPulseDot');
    const label = document.getElementById('terminalStatusText');
    if (dot) dot.className = 'terminal-pulse ' + (state || '');
    if (label) label.textContent = text || '';
}

function showTerminalPanel() {
    const wrapper = document.getElementById('search-terminal-wrapper');
    const output = document.getElementById('search-log-output');
    if (wrapper) wrapper.classList.add('visible');
    if (output) output.innerHTML = '';
}

function resetSearchButtons() {
    const btn = document.getElementById('searchBtn');
    const cancelBtn = document.getElementById('cancelSearchBtn');
    if (btn) {
        btn.disabled = false;
        btn.innerHTML = '🔍 Search';
    }
    if (cancelBtn) {
        cancelBtn.style.display = 'none';
    }
}

function hideSearchControls() {
    document.getElementById('search-sort-container').style.display = 'none';
    document.getElementById('provider-filter-bar').style.display = 'none';
    document.getElementById('search-pagination-top').style.display = 'none';
    document.getElementById('search-pagination-bottom').style.display = 'none';
}

function cancelSearch() {
    if (activeSearchEventSource) {
        activeSearchEventSource.close();
        activeSearchEventSource = null;
    }
    if (renderDebounceTimer) {
        clearTimeout(renderDebounceTimer);
        renderDebounceTimer = null;
    }

    setTerminalStatus('idle', searchResults.length > 0 ? `stopped — ${searchResults.length} results` : 'cancelled');
    appendLogLine('WARN', 'Search cancelled by user.', new Date().toISOString().replace('T', ' ').slice(0, 19));
    resetSearchButtons();

    for (const [p, info] of providerStatusMap.entries()) {
        if (info.status === 'loading') {
            providerStatusMap.set(p, { ...info, status: 'cancelled' });
        }
    }

    if (searchResults.length > 0) {
        renderProviderFilterBar();
        renderResultsPage();
        showToast(`Search stopped. Keeping ${searchResults.length} results already loaded.`, 'warning');
    } else {
        hideSearchControls();
        document.getElementById('results').innerHTML = `<div class="no-data">🚫 Search was cancelled. Try a new search.</div>`;
        showToast('Search cancelled.', 'warning');
    }
}

function getItemDedupeKey(item) {
    if (item.infoHash && item.infoHash.length >= 32) {
        return `hash:${item.infoHash.toLowerCase()}`;
    }
    if (item.magnet) {
        const match = String(item.magnet).match(/btih:([a-zA-Z0-9]{32,40})/i);
        if (match) return `hash:${match[1].toLowerCase()}`;
    }
    return `raw:${item.provider || ''}:${(item.title || '').toLowerCase()}:${item.sizeBytes || item.size || ''}`;
}

function mergeResultChunk(items) {
    if (!Array.isArray(items) || items.length === 0) return;

    for (const item of items) {
        rawResultsCount += 1;
        const key = getItemDedupeKey(item);
        const existing = resultsByKey.get(key);
        const providerName = item.provider || 'Unknown';

        if (!existing) {
            const entry = {
                ...item,
                seeds: Number(item.seeds) || 0,
                peers: Number(item.peers) || 0,
                sizeBytes: Number(item.sizeBytes) || parseSizeToBytes(item.size),
                sources: [providerName]
            };
            resultsByKey.set(key, entry);
            searchResults.push(entry);
        } else {
            if (!existing.sources.includes(providerName)) {
                existing.sources.push(providerName);
            }
            const newSeeds = Number(item.seeds) || 0;
            const newPeers = Number(item.peers) || 0;
            if (newSeeds > existing.seeds) existing.seeds = newSeeds;
            if (newPeers > existing.peers) existing.peers = newPeers;
            if (!existing.sizeBytes && (item.sizeBytes || item.size)) {
                existing.sizeBytes = Number(item.sizeBytes) || parseSizeToBytes(item.size);
                if (item.size && existing.size === 'N/A') existing.size = item.size;
            }
            if (!existing.magnet && item.magnet) existing.magnet = item.magnet;
            if (!existing.link && item.link) existing.link = item.link;
            if (!existing.desc && item.desc) existing.desc = item.desc;
            if (!existing.imgurl && item.imgurl) existing.imgurl = item.imgurl;
            if (!existing.category && item.category) existing.category = item.category;
            if (!existing.downloads && item.downloads) existing.downloads = item.downloads;
            if (!existing.origin && item.origin) existing.origin = item.origin;
        }
    }
}

function scheduleResultsRefresh(immediate = false) {
    if (immediate) {
        if (renderDebounceTimer) {
            clearTimeout(renderDebounceTimer);
            renderDebounceTimer = null;
        }
        renderProviderFilterBar();
        renderResultsPage();
        return;
    }

    if (renderDebounceTimer) return;
    renderDebounceTimer = setTimeout(() => {
        renderDebounceTimer = null;
        renderProviderFilterBar();
        renderResultsPage();
    }, 100);
}

async function search() {
    const query = document.getElementById('query').value.trim();
    const btn = document.getElementById('searchBtn');
    const cancelBtn = document.getElementById('cancelSearchBtn');
    const results = document.getElementById('results');

    if (!query) {
        showToast('Please type a search query first!', 'warning');
        return;
    }

    if (activeSearchEventSource) {
        activeSearchEventSource.close();
        activeSearchEventSource = null;
    }
    if (renderDebounceTimer) {
        clearTimeout(renderDebounceTimer);
        renderDebounceTimer = null;
    }

    // Reset state
    searchResults = [];
    resultsByKey = new Map();
    rawResultsCount = 0;
    providerStatusMap = new Map();
    providerOrder = [];
    activeProviderFilter = 'All';
    resultsFilterQuery = '';
    currentSortMode = 'seeds';
    currentSortDir = 'desc';
    currentPage = 1;
    currentPageItems = [];

    const filterInput = document.getElementById('resultsFilterInput');
    if (filterInput) filterInput.value = '';
    const clearBtn = document.getElementById('clearResultsFilterBtn');
    if (clearBtn) clearBtn.style.display = 'none';
    updateSortButtonsUI();

    btn.disabled = true;
    btn.innerHTML = `<span>⏳ Searching...</span>`;
    cancelBtn.style.display = '';
    hideSearchControls();
    results.innerHTML = `
        <div class="loading-spinner">
            <div class="spinner"></div>
            <p>Streaming search results from all providers for "${escapeHtml(query)}"...</p>
        </div>
    `;

    showTerminalPanel();
    setTerminalStatus('', 'searching providers...');

    const evtSource = new EventSource('/search/stream/' + encodeURIComponent(query));
    activeSearchEventSource = evtSource;

    evtSource.addEventListener('providers', (e) => {
        const d = JSON.parse(e.data);
        providerOrder = Array.isArray(d.providers) ? d.providers : [];
        for (const p of providerOrder) {
            providerStatusMap.set(p, { status: 'loading', count: 0 });
        }
        renderProviderFilterBar();
    });

    evtSource.addEventListener('log', (e) => {
        const d = JSON.parse(e.data);
        appendLogLine(d.level, d.message, d.timestamp);
    });

    evtSource.addEventListener('provider_status', (e) => {
        const d = JSON.parse(e.data);
        if (d.provider) {
            if (!providerOrder.includes(d.provider)) providerOrder.push(d.provider);
            providerStatusMap.set(d.provider, {
                status: d.status || 'done',
                count: Number(d.count) || 0,
                error: d.error || ''
            });
            scheduleResultsRefresh(false);
        }
    });

    evtSource.addEventListener('results_chunk', (e) => {
        const d = JSON.parse(e.data);
        const wasEmpty = searchResults.length === 0;
        mergeResultChunk(d.items || []);

        if (searchResults.length > 0) {
            document.getElementById('search-sort-container').style.display = 'flex';
            document.getElementById('provider-filter-bar').style.display = 'flex';
            setTerminalStatus('', `streaming — ${searchResults.length} results`);
        }

        // Render immediately on first batch so the user sees results right away
        scheduleResultsRefresh(wasEmpty);
    });

    evtSource.addEventListener('done', (e) => {
        const d = JSON.parse(e.data);
        evtSource.close();
        activeSearchEventSource = null;
        resetSearchButtons();

        const elapsedSec = d.elapsedMs ? (d.elapsedMs / 1000).toFixed(2) : '';
        const statusMsg = elapsedSec
            ? `done — ${searchResults.length} unique (${rawResultsCount} total) in ${elapsedSec}s`
            : `done — ${searchResults.length} unique results`;
        setTerminalStatus('done', statusMsg);

        document.getElementById('search-sort-container').style.display = 'flex';
        document.getElementById('provider-filter-bar').style.display = 'flex';
        scheduleResultsRefresh(true);
        showToast(`Found ${searchResults.length} unique results across providers.`, 'success');
    });

    evtSource.addEventListener('error', (e) => {
        let errMsg = 'No results found across providers.';
        try {
            const d = JSON.parse(e.data);
            if (d && d.error) errMsg = d.error;
        } catch {
            return; // Ignore native EventSource error event without payload; handled by onerror
        }

        evtSource.close();
        activeSearchEventSource = null;
        resetSearchButtons();
        appendLogLine('ERROR', errMsg, new Date().toISOString().replace('T', ' ').slice(0, 19));

        if (searchResults.length > 0) {
            setTerminalStatus('done', `done — ${searchResults.length} results`);
            scheduleResultsRefresh(true);
        } else {
            setTerminalStatus('error', 'no results');
            hideSearchControls();
            results.innerHTML = `<div class="error-banner">❌ ${escapeHtml(errMsg)}</div>`;
            showToast('Search returned no results.', 'warning');
        }
    });

    evtSource.addEventListener('cancelled', () => {
        evtSource.close();
        activeSearchEventSource = null;
        resetSearchButtons();
        setTerminalStatus('idle', 'cancelled');
        if (searchResults.length === 0) {
            hideSearchControls();
            results.innerHTML = `<div class="no-data">🚫 Search was cancelled.</div>`;
        }
    });

    evtSource.onerror = () => {
        if (!activeSearchEventSource) return;
        evtSource.close();
        activeSearchEventSource = null;
        resetSearchButtons();

        if (searchResults.length > 0) {
            setTerminalStatus('done', `partial — ${searchResults.length} results`);
            scheduleResultsRefresh(true);
            showToast(`Connection closed early. Showing ${searchResults.length} results received.`, 'warning');
        } else {
            setTerminalStatus('error', 'connection error');
            hideSearchControls();
            results.innerHTML = `<div class="error-banner">❌ Failed to connect to search server. Is it running?</div>`;
            showToast('Connection error during search.', 'error');
        }
    };
}

function getFilteredAndSortedResults() {
    let list = searchResults;

    if (activeProviderFilter !== 'All') {
        list = list.filter(t => Array.isArray(t.sources) && t.sources.includes(activeProviderFilter));
    }

    if (resultsFilterQuery) {
        const q = resultsFilterQuery.toLowerCase();
        list = list.filter(t =>
            (t.title && t.title.toLowerCase().includes(q)) ||
            (t.category && t.category.toLowerCase().includes(q)) ||
            (t.origin && t.origin.toLowerCase().includes(q))
        );
    }

    const dir = currentSortDir === 'asc' ? 1 : -1;
    const sorted = [...list].sort((a, b) => {
        if (currentSortMode === 'seeds') {
            const diff = (a.seeds - b.seeds) * dir;
            if (diff !== 0) return diff;
            return (b.peers - a.peers) || ((b.downloads || 0) - (a.downloads || 0));
        }
        if (currentSortMode === 'peers') {
            const diff = (a.peers - b.peers) * dir;
            if (diff !== 0) return diff;
            return b.seeds - a.seeds;
        }
        if (currentSortMode === 'size') {
            const sa = a.sizeBytes || parseSizeToBytes(a.size);
            const sb = b.sizeBytes || parseSizeToBytes(b.size);
            const diff = (sa - sb) * dir;
            if (diff !== 0) return diff;
            return b.seeds - a.seeds;
        }
        if (currentSortMode === 'name') {
            return (a.title || '').localeCompare(b.title || '') * dir;
        }
        return 0;
    });

    return sorted;
}

function updateSortButtonsUI() {
    const labels = {
        seeds: '🌱 Seeds',
        peers: '🔻 Peers',
        size: '📦 Size',
        name: '🔤 Name'
    };
    const arrow = currentSortDir === 'asc' ? '↑' : '↓';

    ['seeds', 'peers', 'size', 'name'].forEach(mode => {
        const btn = document.getElementById(`sort-btn-${mode}`);
        if (!btn) return;
        const isActive = mode === currentSortMode;
        btn.classList.toggle('active', isActive);
        btn.textContent = isActive ? `${labels[mode]} ${arrow}` : labels[mode];
    });
}

function sortSearchResults(mode) {
    if (currentSortMode === mode) {
        currentSortDir = currentSortDir === 'desc' ? 'asc' : 'desc';
    } else {
        currentSortMode = mode;
        currentSortDir = mode === 'name' ? 'asc' : 'desc';
    }
    currentPage = 1;
    updateSortButtonsUI();
    renderResultsPage();
}

function selectProviderFilter(provider) {
    activeProviderFilter = provider;
    currentPage = 1;
    renderProviderFilterBar();
    renderResultsPage();
}

function onResultsFilterChange(value) {
    resultsFilterQuery = (value || '').trim();
    const clearBtn = document.getElementById('clearResultsFilterBtn');
    if (clearBtn) clearBtn.style.display = resultsFilterQuery ? '' : 'none';
    currentPage = 1;
    renderResultsPage();
}

function clearResultsFilter() {
    const input = document.getElementById('resultsFilterInput');
    if (input) input.value = '';
    onResultsFilterChange('');
}

function changeSearchPageSize(size) {
    const parsed = parseInt(size, 10);
    if (!parsed || parsed <= 0) return;
    searchPageSize = parsed;
    currentPage = 1;
    renderResultsPage();
}

function goToSearchPage(page, shouldScroll = true) {
    const filtered = getFilteredAndSortedResults();
    const totalPages = Math.max(1, Math.ceil(filtered.length / searchPageSize));
    const target = Math.min(Math.max(1, page), totalPages);
    if (target === currentPage && !shouldScroll) return;
    currentPage = target;
    renderResultsPage();

    if (shouldScroll) {
        const anchor = document.getElementById('search-sort-container') || document.getElementById('results');
        if (anchor) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

function renderProviderFilterBar() {
    const bar = document.getElementById('provider-filter-bar');
    if (!bar) return;

    if (providerOrder.length === 0 && searchResults.length === 0) {
        bar.style.display = 'none';
        return;
    }

    bar.style.display = 'flex';
    const countsByProvider = {};
    for (const item of searchResults) {
        for (const src of (item.sources || [item.provider])) {
            countsByProvider[src] = (countsByProvider[src] || 0) + 1;
        }
    }

    const pills = [];
    pills.push(`
        <button class="provider-pill ${activeProviderFilter === 'All' ? 'active' : ''}" onclick="selectProviderFilter('All')">
            <span>All Providers</span>
            <span class="provider-count">${searchResults.length}</span>
        </button>
    `);

    for (const provider of providerOrder) {
        const info = providerStatusMap.get(provider) || { status: 'done', count: 0 };
        const uniqueCount = countsByProvider[provider] || 0;
        const displayCount = uniqueCount || info.count || 0;
        const isActive = activeProviderFilter === provider;

        let badge = '';
        if (info.status === 'loading') {
            badge = `<span class="provider-status-dot loading" title="Searching...">⏳</span>`;
        } else if (info.status === 'error') {
            badge = `<span class="provider-status-dot error" title="${escapeHtml(info.error || 'Failed')}">✕</span>`;
        } else {
            badge = `<span class="provider-count">${displayCount}</span>`;
        }

        pills.push(`
            <button class="provider-pill ${isActive ? 'active' : ''} ${info.status === 'error' ? 'failed' : ''}"
                    onclick="selectProviderFilter('${escapeHtml(provider)}')"
                    ${info.error ? `title="${escapeHtml(info.error)}"` : ''}>
                <span>${escapeHtml(provider)}</span>
                ${badge}
            </button>
        `);
    }

    bar.innerHTML = pills.join('');
}

function getPaginationSequence(current, total) {
    if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages = [1];
    const start = Math.max(2, current - 2);
    const end = Math.min(total - 1, current + 2);

    if (start > 2) pages.push('...');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('...');
    pages.push(total);
    return pages;
}

function renderPaginationBar(containerId, totalItems, totalPages, startIdx, endIdx) {
    const el = document.getElementById(containerId);
    if (!el) return;

    if (totalItems === 0) {
        el.style.display = 'none';
        el.innerHTML = '';
        return;
    }

    el.style.display = 'flex';
    const seq = getPaginationSequence(currentPage, totalPages);

    const pageButtonsHtml = totalPages > 1 ? `
        <div class="pagination-controls">
            <button class="page-btn" onclick="goToSearchPage(1)" ${currentPage <= 1 ? 'disabled' : ''} title="First page">«</button>
            <button class="page-btn" onclick="goToSearchPage(${currentPage - 1})" ${currentPage <= 1 ? 'disabled' : ''}>‹ Prev</button>
            <div class="page-numbers">
                ${seq.map(item => item === '...'
                    ? `<span class="page-ellipsis">…</span>`
                    : `<button class="page-btn ${item === currentPage ? 'active' : ''}" onclick="goToSearchPage(${item})">${item}</button>`
                ).join('')}
            </div>
            <button class="page-btn" onclick="goToSearchPage(${currentPage + 1})" ${currentPage >= totalPages ? 'disabled' : ''}>Next ›</button>
            <button class="page-btn" onclick="goToSearchPage(${totalPages})" ${currentPage >= totalPages ? 'disabled' : ''} title="Last page">»</button>
        </div>
    ` : '';

    el.innerHTML = `
        <div class="pagination-summary">
            Showing <strong>${startIdx + 1}–${endIdx}</strong> of <strong>${totalItems}</strong> results
            ${totalPages > 1 ? `<span class="pagination-page-label">• Page ${currentPage} of ${totalPages}</span>` : ''}
        </div>
        ${pageButtonsHtml}
    `;
}

function renderResultsPage() {
    const resultsEl = document.getElementById('results');
    const filtered = getFilteredAndSortedResults();
    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / searchPageSize));

    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIdx = (currentPage - 1) * searchPageSize;
    const endIdx = Math.min(startIdx + searchPageSize, totalItems);
    currentPageItems = filtered.slice(startIdx, endIdx);

    renderPaginationBar('search-pagination-top', totalItems, totalPages, startIdx, endIdx);
    renderPaginationBar('search-pagination-bottom', totalItems, totalPages, startIdx, endIdx);

    if (totalItems === 0) {
        if (activeSearchEventSource && searchResults.length === 0) return;
        resultsEl.innerHTML = `<div class="no-data">🔍 No results match the current filter.</div>`;
        return;
    }

    renderResults(currentPageItems);
}

function renderResults(torrents) {
    currentPageItems = torrents;
    const results = document.getElementById('results');

    results.innerHTML = torrents.map((t, i) => {
        const uri = t.magnet || t.link || t.desc || '';
        const providerBadge = Array.isArray(t.sources) && t.sources.length > 1
            ? t.sources.join(', ')
            : (t.origin ? `${t.provider} • ${t.origin}` : (t.provider || 'Unknown'));

        const downloadsHtml = t.downloads
            ? `<span>⬇️ ${Number(t.downloads).toLocaleString()} Downloads</span>`
            : '';
        const categoryHtml = t.category
            ? `<span>📂 ${escapeHtml(String(t.category))}</span>`
            : '';
        const detailsLinkHtml = t.desc && /^https?:\/\//i.test(t.desc)
            ? `<a class="torrent-details-link" href="${escapeHtml(t.desc)}" target="_blank" rel="noopener noreferrer" title="Open details page">🔗 Details</a>`
            : '';
        const copyLabel = t.magnet ? '📋 Copy Magnet' : (t.link ? '📋 Copy Link' : '📋 Copy URL');

        return `
            <div class="glass-card torrent-card">
                ${t.imgurl ? `<img src="${escapeHtml(t.imgurl)}" class="poster" alt="poster" loading="lazy" onerror="this.style.display='none'">` : ''}
                <div class="torrent-info-block">
                    <div class="torrent-title" title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</div>
                    <div class="torrent-meta">
                        <span class="seed">🌱 ${t.seeds || 0} Seeds</span>
                        <span class="peer">🔻 ${t.peers || 0} Peers</span>
                        <span>📦 ${escapeHtml(t.size || 'N/A')}</span>
                        <span>🏷️ ${escapeHtml(providerBadge)}</span>
                        ${categoryHtml}
                        ${downloadsHtml}
                        ${detailsLinkHtml}
                    </div>
                    <div class="magnet-action-row">
                        <input type="text" class="magnet-input" id="magnet-${i}" value="${escapeHtml(uri)}" readonly onclick="this.select()">
                        <button class="action-btn secondary" id="btn-${i}" onclick="copyMagnetText(${i})">${copyLabel}</button>
                        <button class="action-btn primary" id="stream-btn-${i}" onclick="streamResultByIndex(${i})">▶️ Stream</button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

async function streamResultByIndex(index) {
    const item = currentPageItems[index];
    if (!item) {
        showToast('Result not found.', 'error');
        return;
    }

    if (item.magnet) {
        loadMagnet(item.magnet);
        return;
    }

    if (item.link) {
        loadMagnet(item.link);
        return;
    }

    if (item.desc) {
        const btn = document.getElementById(`stream-btn-${index}`);
        const prevText = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '⏳ Resolving...';
        }
        try {
            const res = await fetch('/search/resolve-magnet', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(item)
            });
            const data = await res.json();
            if (!res.ok || !data.magnet) {
                throw new Error(data.error || 'Could not resolve magnet link');
            }
            item.magnet = data.magnet;
            const input = document.getElementById(`magnet-${index}`);
            if (input) input.value = data.magnet;
            loadMagnet(data.magnet);
        } catch (err) {
            showToast(err.message || 'Could not resolve magnet link.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = prevText;
            }
        }
        return;
    }

    showToast('No magnet or torrent link available for this item.', 'error');
}

function loadMagnet(magnet) {
    if (!magnet) {
        showToast('Invalid magnet link.', 'error');
        return;
    }
    document.getElementById('magnetInput').value = magnet;
    switchTabDirect('stream');
    addTorrent(null);
}

async function copyMagnetText(index) {
    const input = document.getElementById('magnet-' + index);
    const btn = document.getElementById('btn-' + index);
    if (!input || !input.value) return;

    const originalLabel = btn ? btn.textContent : '📋 Copy Magnet';

    try {
        await navigator.clipboard.writeText(input.value);
        showToast('Link copied to clipboard!', 'success');
        if (btn) {
            btn.textContent = 'Copied!';
            btn.style.background = 'rgba(16, 185, 129, 0.2)';
            btn.style.color = 'var(--accent-green)';
            setTimeout(() => {
                btn.textContent = originalLabel;
                btn.style.background = '';
                btn.style.color = '';
            }, 1800);
        }
    } catch {
        input.select();
        document.execCommand('copy');
        showToast('Copied to clipboard (fallback).', 'success');
    }
}
