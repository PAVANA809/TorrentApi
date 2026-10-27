/**
 * @file search.js
 * @description Torrent provider search logic, SSE live stream terminal, and results rendering.
 * 
 * State:
 * - activeSearchEventSource: Current SSE connection to /search/stream/:query.
 * - searchResults: Cached list of torrent search results.
 * 
 * Functions:
 * - search(): Initiates SSE search, handles live terminal log events and final results.
 * - cancelSearch(): Closes active SSE stream and stops pending search.
 * - appendLogLine(level, message, timestamp): Adds animated line to the live terminal log.
 * - setTerminalStatus(status, text): Updates status badge of terminal.
 * - showTerminalPanel(): Displays the live search terminal.
 * - renderResults(torrents): Renders search result cards with seeds, peers, sizes.
 * - sortSearchResults(mode, btn): Sorts results by seeds, peers, size, or title.
 * - copyMagnetText(index): Copies magnet link of a search result to clipboard.
 */

let searchResults = [];

        let activeSearchEventSource = null; // Track current SSE connection

        function appendLogLine(level, message, timestamp) {
            const output = document.getElementById('search-log-output');
            const line = document.createElement('div');
            line.className = 'log-line';
            line.innerHTML = `
                <span class="log-ts">${timestamp || ''}</span>
                <span class="log-level ${level}">${level}</span>
                <span class="log-msg">${escapeHtml(message)}</span>
            `;
            output.appendChild(line);
            output.scrollTop = output.scrollHeight;
        }

        function setTerminalStatus(state, text) {
            const dot = document.getElementById('terminalPulseDot');
            const label = document.getElementById('terminalStatusText');
            dot.className = 'terminal-pulse ' + (state || '');
            label.textContent = text || '';
        }

        function showTerminalPanel() {
            document.getElementById('search-terminal-wrapper').classList.add('visible');
            document.getElementById('search-log-output').innerHTML = '';
        }

        function cancelSearch() {
            if (activeSearchEventSource) {
                activeSearchEventSource.close();
                activeSearchEventSource = null;
            }
            setTerminalStatus('idle', 'cancelled');
            appendLogLine('WARN', 'Search cancelled by user.', new Date().toISOString().replace('T',' ').slice(0,19));

            const btn = document.getElementById('searchBtn');
            const cancelBtn = document.getElementById('cancelSearchBtn');
            btn.disabled = false;
            btn.innerHTML = '🔍 Search';
            cancelBtn.style.display = 'none';

            const results = document.getElementById('results');
            results.innerHTML = `<div class="no-data">🚫 Search was cancelled. Try a new search.</div>`;
            showToast('Search cancelled.', 'warning');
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

            // Close any existing SSE connection
            if (activeSearchEventSource) {
                activeSearchEventSource.close();
                activeSearchEventSource = null;
            }

            // Update UI
            btn.disabled = true;
            btn.innerHTML = `<span>⏳ Searching...</span>`;
            cancelBtn.style.display = '';
            results.innerHTML = `
                <div class="loading-spinner">
                    <div class="spinner"></div>
                    <p>Searching providers for "${escapeHtml(query)}"...</p>
                </div>
            `;
            document.getElementById('search-sort-container').style.display = 'none';

            // Show terminal panel
            showTerminalPanel();
            setTerminalStatus('', 'searching...');

            // Open SSE connection
            const evtSource = new EventSource('/search/stream/' + encodeURIComponent(query));
            activeSearchEventSource = evtSource;

            evtSource.addEventListener('log', (e) => {
                const d = JSON.parse(e.data);
                appendLogLine(d.level, d.message, d.timestamp);
            });

            evtSource.addEventListener('results', (e) => {
                const d = JSON.parse(e.data);
                evtSource.close();
                activeSearchEventSource = null;
                btn.disabled = false;
                btn.innerHTML = '🔍 Search';
                cancelBtn.style.display = 'none';
                setTerminalStatus('done', `done — ${d.data.length} results`);

                searchResults = d.data;
                document.querySelectorAll('#search-sort-container .tab-btn').forEach(b => b.classList.remove('active'));
                document.getElementById('sort-btn-seeds').classList.add('active');
                renderResults(searchResults);
                document.getElementById('search-sort-container').style.display = 'flex';
                showToast(`Found ${d.data.length} results.`, 'success');
            });

            evtSource.addEventListener('error', (e) => {
                try {
                    const d = JSON.parse(e.data);
                    results.innerHTML = `<div class="error-banner">❌ ${escapeHtml(d.error || 'No results found.')}</div>`;
                    appendLogLine('ERROR', d.error || 'No results found.', new Date().toISOString().replace('T',' ').slice(0,19));
                    showToast('Search returned no results.', 'warning');
                } catch {
                    results.innerHTML = `<div class="error-banner">❌ No results found.</div>`;
                }
                evtSource.close();
                activeSearchEventSource = null;
                btn.disabled = false;
                btn.innerHTML = '🔍 Search';
                cancelBtn.style.display = 'none';
                setTerminalStatus('error', 'failed');
            });

            evtSource.addEventListener('cancelled', (e) => {
                evtSource.close();
                activeSearchEventSource = null;
                btn.disabled = false;
                btn.innerHTML = '🔍 Search';
                cancelBtn.style.display = 'none';
                setTerminalStatus('idle', 'cancelled');
                results.innerHTML = `<div class="no-data">🚫 Search was cancelled.</div>`;
            });

            // Handle connection-level errors (server offline etc.)
            evtSource.onerror = () => {
                if (!activeSearchEventSource) return; // already handled
                evtSource.close();
                activeSearchEventSource = null;
                btn.disabled = false;
                btn.innerHTML = '🔍 Search';
                cancelBtn.style.display = 'none';
                setTerminalStatus('error', 'connection error');
                results.innerHTML = `<div class="error-banner">❌ Failed to connect to search server. Is it running?</div>`;
                showToast('Connection error during search.', 'error');
            };
        }

        function renderResults(torrents) {
            const results = document.getElementById('results');
            results.innerHTML = torrents.map((t, i) => {
                const cleanMagnet = t.magnet ? t.magnet.replace(/"/g, '&quot;') : '';
                return `
                    <div class="glass-card torrent-card">
                        ${t.imgurl ? `<img src="${escapeHtml(t.imgurl)}" class="poster" alt="poster" onerror="this.style.display='none'">` : ''}
                        <div class="torrent-info-block">
                            <div class="torrent-title" title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</div>
                            <div class="torrent-meta">
                                <span class="seed">🌱 ${t.seeds || 0} Seeds</span>
                                <span class="peer">🔻 ${t.peers || 0} Peers</span>
                                <span>📦 ${t.size || 'N/A'}</span>
                                <span>🏷️ ${escapeHtml(t.provider || 'Unknown')}</span>
                            </div>
                            <div class="magnet-action-row">
                                <input type="text" class="magnet-input" id="magnet-${i}" value="${escapeHtml(t.magnet || '')}" readonly onclick="this.select()">
                                <button class="action-btn secondary" id="btn-${i}" onclick="copyMagnetText(${i})">📋 Copy Magnet</button>
                                <button class="action-btn primary" onclick="loadMagnet('${escapeHtml(cleanMagnet)}')">▶️ Stream</button>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function loadMagnet(magnet) {
            if (!magnet) {
                showToast('Invalid magnet link.', 'error');
                return;
            }
            document.getElementById('magnetInput').value = magnet;
            switchTabDirect('stream');
            
            // Programmatically call addTorrent without event parameter
            addTorrent(null);
        }

        async function copyMagnetText(index) {
            const input = document.getElementById('magnet-' + index);
            const btn = document.getElementById('btn-' + index);
            if (!input.value) return;

            try {
                await navigator.clipboard.writeText(input.value);
                showToast('Magnet link copied to clipboard!', 'success');
                btn.textContent = 'Copied!';
                btn.style.background = 'rgba(16, 185, 129, 0.2)';
                btn.style.color = 'var(--accent-green)';
                setTimeout(() => {
                    btn.textContent = '📋 Copy Magnet';
                    btn.style.background = '';
                    btn.style.color = '';
                }, 1800);
            } catch {
                input.select();
                document.execCommand('copy');
                showToast('Copied to clipboard (fallback).', 'success');
            }
        }



