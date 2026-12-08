/**
 * @file app.js
 * @description Main application controller: tabs, active streams, torrent lifecycle, polling, and event listeners.
 * 
 * State:
 * - currentInfoHash: InfoHash of the currently loaded torrent.
 * - currentMagnet: Magnet URI of the currently loaded torrent.
 * - isTorrentPaused: Boolean indicating if the torrent download is paused.
 * - statsInterval: Polling timer for real-time torrent speed and progress.
 * - activeStreamsInterval: Polling timer for active torrents sidebar list.
 * 
 * Functions:
 * - switchTab(tab): Switches between Search and Stream tabs.
 * - switchTabDirect(tab): Programmatically switches tabs.
 * - loadActiveStreams(): Fetches active torrents running on the server and updates sidebar card.
 * - selectActiveTorrent(infoHash, name): Loads a torrent from the active streams list into the main view.
 * - loadMagnet(magnet): Loads a magnet from search results into the stream tab.
 * - addTorrent(e): Submits a magnet link to the server and awaits metadata resolution.
 * - removeTorrent(): Stops and deletes a torrent from the server, reclaiming storage.
 * - copyStreamMagnet(): Copies current torrent magnet URI to clipboard.
 * - startStatsPolling(): Starts 3-second live stats polling (progress, peers, speed).
 * - updatePauseButtonUI(): Updates Resume/Stop button appearance and colors.
 * - togglePauseTorrent(): Pauses or resumes the entire torrent client session.
 */

let currentInfoHash = null;
let currentMagnet = null;
let statsInterval = null;
let activeStreamsInterval = null;
let isTorrentPaused = false;

        function switchTab(tab) {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            
            const activeBtn = Array.from(document.querySelectorAll('.tab-btn')).find(b => b.textContent.toLowerCase().includes(tab));
            if (activeBtn) activeBtn.classList.add('active');
            
            document.getElementById(tab + '-tab').classList.add('active');

            if (tab === 'stream') {
                loadActiveStreams();
                if (!activeStreamsInterval) {
                    activeStreamsInterval = setInterval(loadActiveStreams, 5000);
                }
            } else {
                if (activeStreamsInterval) {
                    clearInterval(activeStreamsInterval);
                    activeStreamsInterval = null;
                }
            }
        }

        // Helper to programmatically load streaming tab
        function switchTabDirect(tab) {
            switchTab(tab);
        }

        // Page Load Initializations
        window.addEventListener('DOMContentLoaded', () => {
            // Load active streams in background on startup
            loadActiveStreams();
            // Start listening to search query enter key
            document.getElementById('query').focus();
        });


        async function loadActiveStreams() {
            try {
                const res = await fetch('/api/stream');
                if (!res.ok) return;
                const data = await res.json();
                
                const container = document.getElementById('activeStreamsContainer');
                if (!data.torrents || data.torrents.length === 0) {
                    container.innerHTML = `<div class="no-active-streams">No active streams on server</div>`;
                    return;
                }

                container.innerHTML = data.torrents.map(t => {
                    const isSelected = t.infoHash === currentInfoHash ? 'selected' : '';
                    const progressPct = Math.round(t.progress * 100);
                    const speed = t.paused ? 'Paused' : formatBytes(t.downloadSpeed) + '/s';
                    const nameIcon = t.paused ? '⏸️ ' : '';
                    
                    return `
                        <div class="active-stream-item ${isSelected}" onclick="selectActiveTorrent('${t.infoHash}', '${escapeHtml(t.name)}')">
                            <div class="active-stream-name" title="${escapeHtml(t.name)}">${nameIcon}${escapeHtml(t.name)}</div>
                            <div class="active-stream-stats">
                                <span>📊 ${progressPct}%</span>
                                <span>🌐 ${t.numPeers} peers</span>
                                <span style="${t.paused ? 'color: var(--accent-red); font-weight: 600;' : ''}">⬇️ ${speed}</span>
                            </div>
                            <div class="active-stream-progress">
                                <div class="active-stream-progress-fill" style="width: ${progressPct}%; ${t.paused ? 'background: var(--accent-red);' : ''}"></div>
                            </div>
                        </div>
                    `;
                }).join('');
            } catch (err) {
                console.error('Error fetching active streams:', err);
            }
        }

        async function selectActiveTorrent(infoHash, name) {
            if (statsInterval) clearInterval(statsInterval);
            if (currentInfoHash !== infoHash) {
                if (typeof closePlayer === 'function') closePlayer();
                window._torrentSubtitleFiles = [];
            }
            
            currentInfoHash = infoHash;
            currentMagnet = `magnet:?xt=urn:btih:${infoHash}`;
            
            document.getElementById('torrentDetailCard').style.display = 'block';
            document.getElementById('torrentName').textContent = name;
            
            // Mark active stream item in list immediately
            document.querySelectorAll('.active-stream-item').forEach(el => el.classList.remove('selected'));
            loadActiveStreams(); // redraw lists

            // Load files
            try {
                const filesRes = await fetch(`/api/stream/${infoHash}/files`);
                if (!filesRes.ok) {
                    showToast('Failed to load active torrent file lists', 'error');
                    return;
                }
                const filesData = await filesRes.json();
                
                currentFiles = filesData.files;
                
                // Show statistics
                const pct = Math.round(filesData.progress * 100);
                document.getElementById('torrentProgressText').textContent = pct + '%';
                document.getElementById('progressBarFill').style.width = pct + '%';
                document.getElementById('torrentPeers').textContent = filesData.numPeers || 0;
                document.getElementById('torrentSpeed').textContent = formatBytes(filesData.downloadSpeed || 0) + '/s';
                document.getElementById('torrentSize').textContent = formatBytes(filesData.length || 0);

                // Set local pause state and UI
                isTorrentPaused = !!filesData.paused;
                updatePauseButtonUI();

                // Reset file sort select to default and show toolbar
                document.getElementById('fileSortSelect').value = 'default';
                currentSortOrder = 'default';
                fileSearchFilterQuery = '';
                document.getElementById('fileSearchInput').value = '';
                document.getElementById('clearFileSearchBtn').style.display = 'none';
                document.getElementById('file-explorer-toolbar').style.display = 'flex';
                
                renderFileList(getFilteredFiles());

                startStatsPolling();
            } catch (e) {
                showToast('Error loading active stream detail.', 'error');
            }
        }

        async function addTorrent(e) {
            const magnet = document.getElementById('magnetInput').value.trim();
            if (!magnet) {
                showToast('Please enter a valid magnet link or select a torrent to stream', 'warning');
                return;
            }

            // UI feedback
            document.getElementById('torrentDetailCard').style.display = 'block';
            document.getElementById('torrentName').textContent = 'Fetching torrent metadata... please wait';
            
            // Clear stats and lists
            document.getElementById('torrentSize').textContent = '0 B';
            document.getElementById('torrentPeers').textContent = '0';
            document.getElementById('torrentSpeed').textContent = '0 B/s';
            document.getElementById('torrentProgressText').textContent = '0%';
            document.getElementById('progressBarFill').style.width = '0%';
            document.getElementById('videoFilesSection').style.display = 'none';
            document.getElementById('imageFilesSection').style.display = 'none';
            document.getElementById('otherFilesSection').style.display = 'none';
            document.getElementById('folderTreeViewContainer').style.display = 'none';
            document.getElementById('flatFilesContainer').style.display = 'none';
            document.getElementById('torrentFilesSummaryBadge').style.display = 'none';
            
            if (typeof closePlayer === 'function') closePlayer();
            window._torrentSubtitleFiles = [];
            document.getElementById('file-explorer-toolbar').style.display = 'none';

            const loadBtn = document.getElementById('loadBtn');
            const originalBtnText = loadBtn.textContent;
            loadBtn.disabled = true;
            loadBtn.textContent = '⏳ Resolving Metadata...';

            showToast('Contacting trackers & peers to resolve magnet metadata. This can take up to 60 seconds...', 'info');

            try {
                const res = await fetch('/api/stream/add', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ magnet })
                });

                if (!res.ok) {
                    const errorData = await res.json();
                    throw new Error(errorData.error || 'Failed to add torrent');
                }

                const data = await res.json();
                
                currentInfoHash = data.infoHash;
                currentMagnet = magnet;
                currentFiles = data.files;
                isTorrentPaused = !!data.paused;
                updatePauseButtonUI();

                // Reset file sort select to default and show toolbar
                document.getElementById('fileSortSelect').value = 'default';
                currentSortOrder = 'default';
                fileSearchFilterQuery = '';
                document.getElementById('fileSearchInput').value = '';
                document.getElementById('clearFileSearchBtn').style.display = 'none';
                document.getElementById('file-explorer-toolbar').style.display = 'flex';

                document.getElementById('torrentName').textContent = data.name;
                renderFileList(getFilteredFiles());
                
                showToast('Torrent loaded successfully! Ready to stream.', 'success');
                loadActiveStreams();
                startStatsPolling();
            } catch (err) {
                console.error(err);
                document.getElementById('torrentDetailCard').style.display = 'none';
                showToast(err.message || 'Error parsing magnet link.', 'error');
            } finally {
                loadBtn.disabled = false;
                loadBtn.textContent = originalBtnText;
            }
        }


        function startStatsPolling() {
            if (statsInterval) clearInterval(statsInterval);
            statsInterval = setInterval(async () => {
                if (!currentInfoHash) return;
                try {
                    const res = await fetch(`/api/stream/${currentInfoHash}/stats`);
                    if (!res.ok) return;
                    const data = await res.json();

                    const pct = Math.round(data.progress * 100);
                    document.getElementById('torrentProgressText').textContent = pct + '%';
                    document.getElementById('progressBarFill').style.width = pct + '%';
                    document.getElementById('torrentPeers').textContent = data.numPeers || 0;
                    document.getElementById('torrentSpeed').textContent = formatBytes(data.downloadSpeed || 0) + '/s';
                    document.getElementById('torrentSize').textContent = formatBytes(data.length || 0);

                    // Update active pause state
                    isTorrentPaused = !!data.paused;
                    updatePauseButtonUI();

                    // Update live file download progress and folder badges
                    if (Array.isArray(data.files)) {
                        updateFilesStatsLive(data.files);
                    }

                    // Update active streams sidebar card if visible
                    loadActiveStreams();
                } catch (e) {
                    console.error('Stats polling failed:', e);
                }
            }, 3000);
        }

        function updatePauseButtonUI() {
            const pauseBtn = document.getElementById('pauseBtn');
            if (!pauseBtn) return;
            
            if (isTorrentPaused) {
                pauseBtn.innerHTML = '▶️ Resume';
                pauseBtn.className = 'primary action-btn';
                pauseBtn.style.boxShadow = '0 0 15px rgba(0, 212, 255, 0.2)';
                
                document.getElementById('torrentSpeed').textContent = 'Paused';
                document.getElementById('torrentSpeed').style.color = '#ef4444'; // Red
            } else {
                pauseBtn.innerHTML = '⏸️ Stop';
                pauseBtn.className = 'secondary action-btn';
                pauseBtn.style.boxShadow = '';
                
                document.getElementById('torrentSpeed').style.color = 'var(--accent-green)'; // Green
            }
        }

        async function togglePauseTorrent() {
            if (!currentInfoHash) return;
            
            const action = isTorrentPaused ? 'resume' : 'pause';
            const btn = document.getElementById('pauseBtn');
            
            btn.disabled = true;
            btn.textContent = isTorrentPaused ? '⏳ Resuming...' : '⏳ Stopping...';
            
            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/${action}`, {
                    method: 'POST'
                });
                
                if (!res.ok) {
                    throw new Error(`Failed to ${action} torrent`);
                }
                
                const data = await res.json();
                isTorrentPaused = !!data.paused;
                updatePauseButtonUI();
                showToast(`Torrent ${action === 'pause' ? 'stopped' : 'resumed'} successfully.`, 'success');
                
                loadActiveStreams();
            } catch (err) {
                showToast(`Error trying to ${action} torrent: ` + err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        }

        async function removeTorrent() {
            if (!currentInfoHash) return;
            if (!confirm('Are you sure you want to stop streaming and remove this torrent from the server? This will free up server disk space.')) return;

            try {
                const res = await fetch(`/api/stream/${currentInfoHash}`, { method: 'DELETE' });
                if (!res.ok) throw new Error('Delete request failed');

                showToast('Torrent removed from server successfully.', 'success');
                
                // Reset page view
                const removedInfoHash = currentInfoHash;
                if (statsInterval) clearInterval(statsInterval);
                if (typeof closePlayer === 'function') closePlayer();
                if (typeof clearTorrentSavedSubtitles === 'function') {
                    clearTorrentSavedSubtitles(removedInfoHash);
                }
                window._torrentSubtitleFiles = [];
                currentInfoHash = null;
                currentMagnet = null;
                currentFiles = [];
                activeFileIndex = null;
                isTorrentPaused = false;
                collapsedFolders.clear();
                
                document.getElementById('torrentDetailCard').style.display = 'none';
                document.getElementById('magnetInput').value = '';
                document.getElementById('file-explorer-toolbar').style.display = 'none';
                document.getElementById('folderTreeViewContainer').style.display = 'none';
                document.getElementById('flatFilesContainer').style.display = 'none';
                document.getElementById('torrentFilesSummaryBadge').style.display = 'none';
                
                loadActiveStreams();
            } catch (e) {
                showToast('Failed to remove torrent from server.', 'error');
            }
        }

        function copyStreamMagnet() {
            if (!currentMagnet) return;
            navigator.clipboard.writeText(currentMagnet).then(() => {
                showToast('Magnet link copied to clipboard!', 'success');
            }).catch(() => {
                showToast('Failed to copy magnet link.', 'error');
            });
        }


// Page Load Initializations & Keyboard Listeners
window.addEventListener('DOMContentLoaded', () => {
    // Load active streams in background on startup
    loadActiveStreams();

    // Initialize saved subtitle appearance styling
    if (typeof applySubtitleStyles === 'function') {
        applySubtitleStyles();
    }
    if (typeof syncSubtitleAppearanceUI === 'function') {
        syncSubtitleAppearanceUI();
    }

    // Enter key shortcuts
    const queryInput = document.getElementById('query');
    if (queryInput) {
        queryInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') search();
        });
        queryInput.focus();
    }

    const magnetInput = document.getElementById('magnetInput');
    if (magnetInput) {
        magnetInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') addTorrent();
        });
    }

    const subUrlInput = document.getElementById('subUrlInput');
    if (subUrlInput) {
        subUrlInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') loadSubtitleFromUrl();
        });
    }

    // Escape key closes video player
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const playerCard = document.getElementById('playerCard');
            if (playerCard && playerCard.style.display !== 'none') {
                closePlayer();
            }
        }
    });
});
