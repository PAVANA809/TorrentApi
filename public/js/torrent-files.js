/**
 * @file torrent-files.js
 * @description Torrent contents explorer: hierarchical folder tree, episode list, batch selection, and disk reclamation.
 * 
 * State:
 * - currentFiles: Array of file metadata objects from the active torrent.
 * - currentViewMode: 'folder' (hierarchical tree) or 'flat' (categorized by type).
 * - currentSortOrder: 'default', 'name-asc', 'name-desc', 'size-asc', 'size-desc'.
 * - fileSearchFilterQuery: Current search query filtering files in the active torrent.
 * - collapsedFolders: Set of folder paths currently collapsed in tree view.
 * 
 * Tree & File Exploration:
 * - buildFileTree(files): Converts flat list of file paths into a nested tree structure.
 * - getDisplayTreeRoot(tree): Normalizes tree root to remove redundant single parent directory.
 * - toggleFolderCollapse(folderPath, event): Expands/collapses a folder node in tree view.
 * - expandAllFolders(): Expands all directories in the tree.
 * - collapseAllFolders(): Collapses all directories in the tree.
 * - renderFolderNode(node, isRoot): Recursively renders folder header, action buttons, and child files.
 * - renderFileList(files): Renders either tree view or flat category view.
 * - renderFileRow(file, type, isTreeView): Builds HTML for an individual file/episode row with actions.
 * - getFilteredFiles(): Filters and sorts currentFiles according to search and sort criteria.
 * - sortFilesArray(files, sortMode): Sorts file list by name or size.
 * - sortFiles(sortMode, btn): Handles user click on sort dropdown.
 * - onFileSearchInput(val): Live search filter inside active torrent files.
 * - clearFileSearch(): Clears active file search filter.
 * - switchViewMode(mode): Toggles between Folder Tree View and Flat Category View.
 * 
 * Download & Selection Controls:
 * - playFileOnly(fileIndex, type): Prioritizes and downloads ONLY this selected episode.
 * - triggerFileView(fileIndex, type): Opens image or plays video.
 * - toggleFileDownload(fileIndex): Toggles download selection for a single file.
 * - pauseAllDownloads(): Pauses downloading for all files in torrent.
 * - resumeAllDownloads(): Resumes downloading for all files in torrent.
 * - batchFolderDownload(folderPath, action, event): Batch downloads or pauses an entire folder/season.
 * - updateFolderUI(folderPath): Updates download badges and progress for a folder.
 * - updateAllFoldersUI(): Refreshes UI for all folders.
 * - updateFilesSummaryBadge(): Updates total files and download progress summary badge.
 * - updateSingleFileUI(file): Updates progress indicator and buttons for a single file row.
 * - updateFilesStatsLive(filesStats): Live poll updater for file download percentages and progress bars.
 * 
 * Disk Reclamation:
 * - clearFileContent(fileIndex): Deletes downloaded video content of a specific episode from disk.
 * - clearAllWatchedFiles(): Purges downloaded data for all watched episodes to free disk space.
 */

let currentFiles = [];
let currentViewMode = 'folder'; // 'folder' or 'flat'
let currentSortOrder = 'default';
let fileSearchFilterQuery = '';
let collapsedFolders = new Set(); // Set of folder paths that are collapsed

        function getFilteredFiles() {
            if (!fileSearchFilterQuery) return currentFiles;
            return currentFiles.filter(f => {
                const nameMatch = f.name.toLowerCase().includes(fileSearchFilterQuery);
                const pathMatch = (f.path || '').toLowerCase().includes(fileSearchFilterQuery);
                return nameMatch || pathMatch;
            });
        }

        // Sort files array based on currentSortOrder
        function sortFilesArray(files) {
            const arr = [...files];
            if (currentSortOrder === 'name-asc') {
                arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
            } else if (currentSortOrder === 'name-desc') {
                arr.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' }));
            } else if (currentSortOrder === 'size-desc') {
                arr.sort((a, b) => b.size - a.size);
            } else if (currentSortOrder === 'size-asc') {
                arr.sort((a, b) => a.size - b.size);
            } else {
                arr.sort((a, b) => a.index - b.index);
            }
            return arr;
        }

        function sortFiles() {
            const select = document.getElementById('fileSortSelect');
            currentSortOrder = select.value;
            renderFileList(getFilteredFiles());
        }

        function onFileSearchInput(val) {
            fileSearchFilterQuery = val.trim().toLowerCase();
            const clearBtn = document.getElementById('clearFileSearchBtn');
            if (clearBtn) clearBtn.style.display = fileSearchFilterQuery ? 'block' : 'none';
            renderFileList(getFilteredFiles());
        }

        function clearFileSearch() {
            const input = document.getElementById('fileSearchInput');
            if (input) input.value = '';
            onFileSearchInput('');
        }

        function switchViewMode(mode) {
            currentViewMode = mode;
            const folderBtn = document.getElementById('viewModeFolderBtn');
            const flatBtn = document.getElementById('viewModeFlatBtn');
            if (folderBtn) folderBtn.classList.toggle('active', mode === 'folder');
            if (flatBtn) flatBtn.classList.toggle('active', mode === 'flat');
            renderFileList(getFilteredFiles());
        }

        // Build hierarchical folder tree from flat file array
        function buildFileTree(files) {
            const root = { name: '', path: '', isDir: true, children: {}, files: [], totalSize: 0, fileCount: 0, indices: [] };
            
            files.forEach(file => {
                const normPath = (file.path || file.name).replace(/\\/g, '/');
                const parts = normPath.split('/').filter(Boolean);
                let curr = root;
                curr.totalSize += file.size;
                curr.fileCount++;
                curr.indices.push(file.index);
                
                for (let i = 0; i < parts.length - 1; i++) {
                    const dirName = parts[i];
                    const dirPath = parts.slice(0, i + 1).join('/');
                    if (!curr.children[dirName]) {
                        curr.children[dirName] = {
                            name: dirName,
                            path: dirPath,
                            isDir: true,
                            children: {},
                            files: [],
                            totalSize: 0,
                            fileCount: 0,
                            indices: []
                        };
                    }
                    curr = curr.children[dirName];
                    curr.totalSize += file.size;
                    curr.fileCount++;
                    curr.indices.push(file.index);
                }
                curr.files.push(file);
            });
            return root;
        }

        function getDisplayTreeRoot(tree) {
            const childKeys = Object.keys(tree.children);
            // If there is only 1 top-level directory and no files in root, unwrap it for immediate visibility of seasons/folders
            if (childKeys.length === 1 && tree.files.length === 0) {
                return tree.children[childKeys[0]];
            }
            return tree;
        }

        function toggleFolderCollapse(folderPath, event) {
            if (event) event.stopPropagation();
            const folderId = `folder-${escapeId(folderPath)}`;
            const folderEl = document.getElementById(folderId);
            if (!folderEl) return;

            if (collapsedFolders.has(folderPath)) {
                collapsedFolders.delete(folderPath);
                folderEl.classList.add('open');
            } else {
                collapsedFolders.add(folderPath);
                folderEl.classList.remove('open');
            }
        }

        function expandAllFolders() {
            collapsedFolders.clear();
            document.querySelectorAll('.folder-card').forEach(card => card.classList.add('open'));
        }

        function collapseAllFolders() {
            document.querySelectorAll('.folder-card').forEach(card => {
                card.classList.remove('open');
                const path = card.getAttribute('data-folder-path');
                if (path) collapsedFolders.add(path);
            });
        }

        function renderFolderNode(node, depth = 0) {
            const childKeys = Object.keys(node.children);
            const hasItems = childKeys.length > 0 || node.files.length > 0;
            if (!hasItems) return '';

            const isCollapsed = collapsedFolders.has(node.path);
            const openClass = isCollapsed ? '' : 'open';
            const safePath = escapeHtml(node.path).replace(/'/g, "\\'");

            // Calculate downloaded size and count of selected
            let downloadedSize = 0;
            let totalFiles = node.indices.length;
            let selectedCount = 0;
            let completedCount = 0;
            node.indices.forEach(idx => {
                const f = currentFiles.find(cf => cf.index === idx);
                if (f) {
                    downloadedSize += (f.downloaded || (f.progress ? f.progress * f.size : 0));
                    if (f.selected) selectedCount++;
                    if (f.progress >= 0.999) completedCount++;
                }
            });
            const isAllCompleted = (completedCount === totalFiles && totalFiles > 0);
            const isAllPaused = (selectedCount === 0);
            const isAllSelected = (selectedCount === totalFiles && totalFiles > 0);
            const progressPct = node.totalSize > 0 ? Math.round((downloadedSize / node.totalSize) * 100) : 0;
            const progressText = `${progressPct}% (${formatBytes(downloadedSize)} / ${formatBytes(node.totalSize)})`;

            const indicesJson = JSON.stringify(node.indices).replace(/"/g, '&quot;');
            window._folderNodesMap = window._folderNodesMap || new Map();
            window._folderNodesMap.set(node.path, { indices: node.indices, totalSize: node.totalSize });

            let html = `
                <div class="folder-card ${openClass}" id="folder-${escapeId(node.path)}" data-folder-path="${escapeHtml(node.path)}">
                    <div class="folder-header" onclick="toggleFolderCollapse('${safePath}', event)">
                        <div class="folder-header-left">
                            <span class="folder-chevron">▶</span>
                            <span class="folder-icon">📁</span>
                            <span class="folder-name" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
                            <div class="folder-badges">
                                <span class="folder-badge">${totalFiles} item${totalFiles === 1 ? '' : 's'}</span>
                                <span class="folder-badge">${formatBytes(node.totalSize)}</span>
                                <span class="folder-badge accent" id="folder-prog-${escapeId(node.path)}">${progressText}</span>
                                <span class="folder-badge status-tag ${isAllCompleted ? 'complete' : isAllPaused ? 'paused' : 'downloading'}" id="folder-status-${escapeId(node.path)}">
                                    ${isAllCompleted ? '✅ Ready' : isAllPaused ? '⏸️ Paused' : `⬇️ Downloading (${selectedCount}/${totalFiles})`}
                                </span>
                            </div>
                        </div>
                        <div class="folder-actions" onclick="event.stopPropagation()">
                            <button class="folder-action-btn download-btn ${isAllSelected ? 'active' : ''}" id="folder-dl-btn-${escapeId(node.path)}" onclick="batchFolderDownload(${indicesJson}, 'select')" title="Start downloading all files in this folder">
                                ${isAllSelected ? '⬇️ Downloading Folder' : '▶️ Download Folder'}
                            </button>
                            <button class="folder-action-btn pause-btn ${isAllPaused ? 'active' : ''}" id="folder-pause-btn-${escapeId(node.path)}" onclick="batchFolderDownload(${indicesJson}, 'deselect')" title="Pause downloading all files in this folder">
                                ${isAllPaused ? '⏸️ Paused' : '⏸️ Pause Folder'}
                            </button>
                        </div>
                    </div>
                    <div class="folder-content">
            `;

            // Render subfolders first (sorted alphabetically)
            childKeys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).forEach(k => {
                html += renderFolderNode(node.children[k], depth + 1);
            });

            // Render files in this directory (sorted according to current sort order)
            const sortedFiles = sortFilesArray(node.files);
            sortedFiles.forEach(f => {
                html += renderFileRow(f, f.type, true);
            });

            html += `
                    </div>
                </div>
            `;
            return html;
        }

        function renderFileList(files) {
            // Update subtitle list for player panel
            const subtitles = currentFiles.filter(f => f.type === 'subtitle');
            populateTorrentSubtitleList(subtitles);

            const folderContainer = document.getElementById('folderTreeViewContainer');
            const flatContainer = document.getElementById('flatFilesContainer');
            const expandControls = document.getElementById('folderExpandControls');

            if (currentViewMode === 'folder') {
                window._folderNodesMap = new Map();
                folderContainer.style.display = 'block';
                flatContainer.style.display = 'none';
                if (expandControls) expandControls.style.display = 'flex';

                const tree = buildFileTree(files);
                const displayRoot = getDisplayTreeRoot(tree);
                const treeContainer = document.getElementById('folderTreeList');

                if (files.length === 0) {
                    treeContainer.innerHTML = `<div style="text-align:center; padding: 30px; color: var(--text-secondary);">No files match your search query.</div>`;
                    updateFilesSummaryBadge();
                    return;
                }

                const childKeys = Object.keys(displayRoot.children);
                let treeHtml = '';

                if (childKeys.length === 0 && displayRoot.files.length > 0) {
                    const sortedFiles = sortFilesArray(displayRoot.files);
                    treeHtml = sortedFiles.map(f => renderFileRow(f, f.type, true)).join('');
                } else {
                    childKeys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).forEach(k => {
                        treeHtml += renderFolderNode(displayRoot.children[k], 0);
                    });
                    if (displayRoot.files.length > 0) {
                        const sortedRootFiles = sortFilesArray(displayRoot.files);
                        const rootIndices = displayRoot.files.map(f => f.index);
                        const rootSize = displayRoot.files.reduce((acc, f) => acc + (f.size || 0), 0);
                        window._folderNodesMap.set('__root__', { indices: rootIndices, totalSize: rootSize });
                        const rootIndicesJson = JSON.stringify(rootIndices).replace(/"/g, '&quot;');
                        let rootSel = 0; let rootComp = 0; let rootDl = 0;
                        rootIndices.forEach(idx => {
                            const f = currentFiles.find(cf => cf.index === idx);
                            if (f) {
                                rootDl += (f.downloaded || (f.progress ? f.progress * f.size : 0));
                                if (f.selected) rootSel++;
                                if (f.progress >= 0.999) rootComp++;
                            }
                        });
                        const isRootPaused = (rootSel === 0);
                        const isRootSel = (rootSel === rootIndices.length && rootIndices.length > 0);
                        const isRootComp = (rootComp === rootIndices.length && rootIndices.length > 0);
                        const rootProgPct = rootSize > 0 ? Math.round((rootDl / rootSize) * 100) : 0;
                        const rootProgText = `${rootProgPct}% (${formatBytes(rootDl)} / ${formatBytes(rootSize)})`;

                        treeHtml += `
                            <div class="folder-card open" id="folder-root-files" data-folder-path="__root__">
                                <div class="folder-header" onclick="toggleFolderCollapse('__root__', event)">
                                    <div class="folder-header-left">
                                        <span class="folder-chevron">▶</span>
                                        <span class="folder-icon">📂</span>
                                        <span class="folder-name">Root Files</span>
                                        <div class="folder-badges">
                                            <span class="folder-badge">${displayRoot.files.length} items</span>
                                            <span class="folder-badge">${formatBytes(rootSize)}</span>
                                            <span class="folder-badge accent" id="folder-prog-__root__">${rootProgText}</span>
                                            <span class="folder-badge status-tag ${isRootComp ? 'complete' : isRootPaused ? 'paused' : 'downloading'}" id="folder-status-__root__">
                                                ${isRootComp ? '✅ Ready' : isRootPaused ? '⏸️ Paused' : `⬇️ Downloading (${rootSel}/${rootIndices.length})`}
                                            </span>
                                        </div>
                                    </div>
                                    <div class="folder-actions" onclick="event.stopPropagation()">
                                        <button class="folder-action-btn download-btn ${isRootSel ? 'active' : ''}" id="folder-dl-btn-__root__" onclick="batchFolderDownload(${rootIndicesJson}, 'select')" title="Start downloading all files in this folder">
                                            ${isRootSel ? '⬇️ Downloading Folder' : '▶️ Download Folder'}
                                        </button>
                                        <button class="folder-action-btn pause-btn ${isRootPaused ? 'active' : ''}" id="folder-pause-btn-__root__" onclick="batchFolderDownload(${rootIndicesJson}, 'deselect')" title="Pause downloading all files in this folder">
                                            ${isRootPaused ? '⏸️ Paused' : '⏸️ Pause Folder'}
                                        </button>
                                    </div>
                                </div>
                                <div class="folder-content">
                                    ${sortedRootFiles.map(f => renderFileRow(f, f.type, true)).join('')}
                                </div>
                            </div>
                        `;
                    }
                }
                treeContainer.innerHTML = treeHtml;

            } else {
                // Flat Categorized View
                folderContainer.style.display = 'none';
                flatContainer.style.display = 'block';
                if (expandControls) expandControls.style.display = 'none';

                const sorted = sortFilesArray(files);
                const videos = sorted.filter(f => f.type === 'video');
                const images = sorted.filter(f => f.type === 'image');
                const others = sorted.filter(f => f.type !== 'video' && f.type !== 'image' && f.type !== 'subtitle');

                const videoSect = document.getElementById('videoFilesSection');
                if (videos.length > 0) {
                    videoSect.style.display = 'block';
                    document.getElementById('videoFilesList').innerHTML = videos.map(f => renderFileRow(f, 'video', false)).join('');
                } else {
                    videoSect.style.display = 'none';
                }

                const imageSect = document.getElementById('imageFilesSection');
                if (images.length > 0) {
                    imageSect.style.display = 'block';
                    document.getElementById('imageFilesList').innerHTML = images.map(f => renderFileRow(f, 'image', false)).join('');
                } else {
                    imageSect.style.display = 'none';
                }

                const otherSect = document.getElementById('otherFilesSection');
                if (others.length > 0) {
                    otherSect.style.display = 'block';
                    document.getElementById('otherFilesList').innerHTML = others.map(f => renderFileRow(f, 'other', false)).join('');
                } else {
                    otherSect.style.display = 'none';
                }
            }

            updateFilesSummaryBadge();
        }

        function renderFileRow(file, type, isTreeView = false) {
            const icons = { video: '🎬', image: '🖼️', subtitle: '🗒️', other: '📄' };
            const isActive = activeFileIndex === file.index ? 'active' : '';
            
            const isCompleted = (file.progress >= 0.999);
            const isDownloading = file.selected && !isCompleted;
            const pct = Math.round((file.progress || 0) * 100);
            
            let statusBadge = '';
            if (isCompleted) {
                statusBadge = `<span class="file-status-tag complete" id="file-status-${file.index}">✅ Ready (${pct}%)</span>`;
            } else if (isDownloading) {
                statusBadge = `
                    <span class="file-status-tag downloading" id="file-status-${file.index}">
                        ⬇️ Downloading
                        <span class="file-progress-mini">
                            <span class="file-progress-mini-fill" id="file-progress-${file.index}" style="width: ${pct}%;"></span>
                        </span>
                        <span id="file-pct-${file.index}">${pct}%</span>
                    </span>`;
            } else {
                statusBadge = `<span class="file-status-tag paused" id="file-status-${file.index}">⏸️ Paused (${pct}%)</span>`;
            }

            let pathInfo = '';
            const normPath = (file.path || file.name).replace(/\\/g, '/');
            if (!isTreeView && normPath.includes('/')) {
                const lastSlash = normPath.lastIndexOf('/');
                const folderPart = normPath.slice(0, lastSlash);
                pathInfo = `<span class="file-path-badge" title="${escapeHtml(folderPart)}">📁 ${escapeHtml(folderPart)}</span>`;
            }

            const streamUrl = `${window.location.origin}/api/stream/${currentInfoHash}/stream/${file.index}`;
            const downloadUrl = `${window.location.origin}/api/stream/${currentInfoHash}/file/${file.index}`;
            
            const dlToggleIcon = file.selected ? '⏸️' : '⬇️';
            const dlToggleTitle = file.selected ? 'Pause download for this file' : 'Start downloading this file';
            const dlActiveClass = file.selected ? 'active-dl' : '';

            const isWatched = isEpisodeWatched(file.index);
            const watchedBadge = isWatched ? `<span class="file-status-tag watched" id="file-watched-${file.index}">👁️ Watched</span>` : '';

            let actions = '';
            if (type === 'video') {
                actions += `
                    <button class="icon-btn play-btn" onclick="playFileOnly(${file.index}, 'video')" title="Stream Episode (Downloads this episode only)">▶️</button>
                    <button class="icon-btn ${dlActiveClass}" id="file-toggle-btn-${file.index}" onclick="toggleFileDownload(${file.index})" title="${dlToggleTitle}">${dlToggleIcon}</button>
                    <button class="icon-btn watched-btn ${isWatched ? 'is-watched' : ''}" id="file-watched-btn-${file.index}" onclick="toggleEpisodeWatched(${file.index})" title="${isWatched ? 'Mark as unwatched' : 'Mark as watched'}">${isWatched ? '👁️' : '👁️‍🗨️'}</button>
                    <button class="icon-btn clear-btn" onclick="clearFileContent(${file.index})" title="Clear downloaded video data to free disk space">🧹</button>
                    <button class="icon-btn vlc-btn" onclick="playInVLC('${streamUrl}', ${file.index})" title="Play in VLC Player">🧡</button>
                    <button class="icon-btn" onclick="copyStreamUrl('${streamUrl}', this)" title="Copy Stream URL (for VLC/PotPlayer)">🔗</button>
                `;
            } else if (type === 'image') {
                actions += `
                    <button class="icon-btn play-btn" onclick="playFileOnly(${file.index}, 'image')" title="View Image">👁️</button>
                    <button class="icon-btn ${dlActiveClass}" id="file-toggle-btn-${file.index}" onclick="toggleFileDownload(${file.index})" title="${dlToggleTitle}">${dlToggleIcon}</button>
                    <button class="icon-btn clear-btn" onclick="clearFileContent(${file.index})" title="Clear downloaded file data to free disk space">🧹</button>
                `;
            } else {
                actions += `
                    <button class="icon-btn ${dlActiveClass}" id="file-toggle-btn-${file.index}" onclick="toggleFileDownload(${file.index})" title="${dlToggleTitle}">${dlToggleIcon}</button>
                    <button class="icon-btn clear-btn" onclick="clearFileContent(${file.index})" title="Clear downloaded file data to free disk space">🧹</button>
                `;
            }

            actions += `
                <a href="${downloadUrl}" download="${escapeHtml(file.name)}" class="icon-btn" style="text-decoration:none;" title="Download File directly">📥</a>
            `;

            return `
                <div class="file-row ${isActive}" id="file-row-${file.index}">
                    <div class="file-main-info" onclick="playFileOnly(${file.index}, '${type}')" title="Click to stream this episode (downloads this episode only)">
                        <span class="file-icon">${icons[type] || '📄'}</span>
                        <div class="file-name-meta">
                            <div class="file-name-text" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
                            <div class="file-meta-row">
                                <span class="file-size-text">${formatBytes(file.size)}</span>
                                ${pathInfo}
                                <span id="file-status-holder-${file.index}">${statusBadge}</span>
                                <span id="file-watched-holder-${file.index}">${watchedBadge}</span>
                            </div>
                        </div>
                    </div>
                    <div class="file-actions" onclick="event.stopPropagation()">
                        ${actions}
                    </div>
                </div>
            `;
        }

        // When user clicks on an episode to watch: streams and downloads only that episode!
        async function playFileOnly(fileIndex, type) {
            if (!currentInfoHash) return;
            const file = currentFiles.find(f => f.index === fileIndex);
            try {
                // Ensure this specific episode is selected for download from torrent peers
                await fetch(`/api/stream/${currentInfoHash}/files/${fileIndex}/select`, { method: 'POST' });
                if (file) {
                    file.selected = true;
                    updateSingleFileUI(file);
                }
                updateFilesSummaryBadge();
                updateAllFoldersUI();
            } catch (err) {
                console.error('Error selecting file for playback:', err);
            }
            playFile(fileIndex, type);
        }

        function triggerFileView(index, type) {
            playFileOnly(index, type);
        }

        async function toggleFileDownload(fileIndex) {
            if (!currentInfoHash) return;
            const file = currentFiles.find(f => f.index === fileIndex);
            if (!file) return;

            const action = file.selected ? 'deselect' : 'select';
            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/${fileIndex}/${action}`, { method: 'POST' });
                if (!res.ok) throw new Error(`Failed to ${action} file`);
                file.selected = !file.selected;
                updateSingleFileUI(file);
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast(`File ${file.selected ? 'queued for download' : 'download paused'}.`, 'info');
            } catch (err) {
                showToast(`Error updating file download: ` + err.message, 'error');
            }
        }

        async function pauseAllDownloads() {
            if (!currentInfoHash) return;
            const btn = document.getElementById('pauseAllBtn');
            btn.disabled = true;
            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/pause-all`, { method: 'POST' });
                if (!res.ok) throw new Error('Failed to pause downloads');
                currentFiles.forEach(f => f.selected = false);
                currentFiles.forEach(f => updateSingleFileUI(f));
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast('All downloads paused. Click any episode to stream/download it individually.', 'info');
            } catch (err) {
                showToast('Error pausing downloads: ' + err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        }

        async function resumeAllDownloads() {
            if (!currentInfoHash) return;
            const btn = document.getElementById('resumeAllBtn');
            btn.disabled = true;
            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/resume-all`, { method: 'POST' });
                if (!res.ok) throw new Error('Failed to resume downloads');
                currentFiles.forEach(f => f.selected = true);
                currentFiles.forEach(f => updateSingleFileUI(f));
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast('Resumed downloading all files in torrent.', 'success');
            } catch (err) {
                showToast('Error resuming downloads: ' + err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        }

        async function batchFolderDownload(indices, action) {
            if (!currentInfoHash || !Array.isArray(indices)) return;
            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/batch`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action, indices })
                });
                if (!res.ok) throw new Error('Batch operation failed');
                const isSel = (action === 'select');
                const idxSet = new Set(indices);
                currentFiles.forEach(f => {
                    if (idxSet.has(f.index)) {
                        f.selected = isSel;
                        updateSingleFileUI(f);
                    }
                });
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast(`Folder files ${isSel ? 'queued for download' : 'download paused'}.`, 'info');
            } catch (err) {
                showToast('Error updating folder: ' + err.message, 'error');
            }
        }

        function updateFolderUI(path, indices, totalSize) {
            const escaped = escapeId(path);
            const progEl = document.getElementById(`folder-prog-${escaped}`);
            const statusEl = document.getElementById(`folder-status-${escaped}`);
            const dlBtn = document.getElementById(`folder-dl-btn-${escaped}`);
            const pauseBtn = document.getElementById(`folder-pause-btn-${escaped}`);
            if (!progEl && !statusEl && !dlBtn && !pauseBtn) return;

            let downloadedSize = 0;
            let selectedCount = 0;
            let completedCount = 0;
            const totalFiles = indices.length;

            indices.forEach(idx => {
                const f = currentFiles.find(cf => cf.index === idx);
                if (f) {
                    downloadedSize += (f.downloaded || (f.progress ? f.progress * f.size : 0));
                    if (f.selected) selectedCount++;
                    if (f.progress >= 0.999) completedCount++;
                }
            });

            const isAllCompleted = (completedCount === totalFiles && totalFiles > 0);
            const isAllPaused = (selectedCount === 0);
            const isAllSelected = (selectedCount === totalFiles && totalFiles > 0);
            const progressPct = totalSize > 0 ? Math.round((downloadedSize / totalSize) * 100) : 0;

            if (progEl) {
                progEl.textContent = `${progressPct}% (${formatBytes(downloadedSize)} / ${formatBytes(totalSize)})`;
            }

            if (statusEl) {
                statusEl.className = `folder-badge status-tag ${isAllCompleted ? 'complete' : isAllPaused ? 'paused' : 'downloading'}`;
                if (isAllCompleted) {
                    statusEl.innerHTML = '✅ Ready';
                } else if (isAllPaused) {
                    statusEl.innerHTML = '⏸️ Paused';
                } else {
                    statusEl.innerHTML = `⬇️ Downloading (${selectedCount}/${totalFiles})`;
                }
            }

            if (dlBtn) {
                if (isAllSelected) {
                    dlBtn.classList.add('active');
                    dlBtn.innerHTML = '⬇️ Downloading Folder';
                } else {
                    dlBtn.classList.remove('active');
                    dlBtn.innerHTML = '▶️ Download Folder';
                }
            }

            if (pauseBtn) {
                if (isAllPaused) {
                    pauseBtn.classList.add('active');
                    pauseBtn.innerHTML = '⏸️ Paused';
                } else {
                    pauseBtn.classList.remove('active');
                    pauseBtn.innerHTML = '⏸️ Pause Folder';
                }
            }
        }

        function updateAllFoldersUI() {
            if (!window._folderNodesMap) return;
            for (const [path, info] of window._folderNodesMap.entries()) {
                updateFolderUI(path, info.indices, info.totalSize);
            }
        }

        function updateFilesSummaryBadge() {
            const badge = document.getElementById('torrentFilesSummaryBadge');
            const text = document.getElementById('filesSummaryText');
            if (!badge || !text || !currentFiles.length) return;
            badge.style.display = 'inline-flex';
            const selectedCount = currentFiles.filter(f => f.selected).length;
            const total = currentFiles.length;
            const pulse = badge.querySelector('.pulse-dot');

            if (selectedCount === 0) {
                text.textContent = `All ${total} files paused`;
                badge.style.color = '#9ca3af';
                if (pulse) {
                    pulse.style.background = '#6b7280';
                    pulse.style.boxShadow = 'none';
                }
            } else if (selectedCount === total) {
                text.textContent = `Downloading all ${total} files`;
                badge.style.color = 'var(--accent-cyan)';
                if (pulse) {
                    pulse.style.background = 'var(--accent-cyan)';
                    pulse.style.boxShadow = '0 0 8px var(--accent-cyan)';
                }
            } else {
                text.textContent = `Downloading ${selectedCount} of ${total} files (selective)`;
                badge.style.color = 'var(--accent-cyan)';
                if (pulse) {
                    pulse.style.background = 'var(--accent-cyan)';
                    pulse.style.boxShadow = '0 0 8px var(--accent-cyan)';
                }
            }
        }

        function updateSingleFileUI(file) {
            const isCompleted = (file.progress >= 0.999);
            const isDownloading = file.selected && !isCompleted;
            const pct = Math.round((file.progress || 0) * 100);

            const holder = document.getElementById(`file-status-holder-${file.index}`);
            if (holder) {
                if (isCompleted) {
                    holder.innerHTML = `<span class="file-status-tag complete" id="file-status-${file.index}">✅ Ready (${pct}%)</span>`;
                } else if (isDownloading) {
                    holder.innerHTML = `
                        <span class="file-status-tag downloading" id="file-status-${file.index}">
                            ⬇️ Downloading
                            <span class="file-progress-mini">
                                <span class="file-progress-mini-fill" id="file-progress-${file.index}" style="width: ${pct}%;"></span>
                            </span>
                            <span id="file-pct-${file.index}">${pct}%</span>
                        </span>`;
                } else {
                    holder.innerHTML = `<span class="file-status-tag paused" id="file-status-${file.index}">⏸️ Paused (${pct}%)</span>`;
                }
            }

            const toggleBtn = document.getElementById(`file-toggle-btn-${file.index}`);
            if (toggleBtn) {
                toggleBtn.textContent = file.selected ? '⏸️' : '⬇️';
                toggleBtn.title = file.selected ? 'Pause download for this file' : 'Start downloading this file';
                if (file.selected) toggleBtn.classList.add('active-dl');
                else toggleBtn.classList.remove('active-dl');
            }
        }

        function updateFilesStatsLive(filesStats) {
            filesStats.forEach(stat => {
                const f = currentFiles.find(cf => cf.index === stat.index);
                if (f) {
                    f.progress = stat.progress;
                    f.downloaded = stat.downloaded;
                    f.selected = stat.selected;
                    updateSingleFileUI(f);
                }
            });
            updateFilesSummaryBadge();
            updateAllFoldersUI();
        }

