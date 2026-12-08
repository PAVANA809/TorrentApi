/**
 * @file subtitles.js
 * @description Subtitle discovery, WebVTT cue appearance styling, track selection, and embedding.
 * 
 * State:
 * - DEFAULT_SUB_STYLE: Default styling tokens (size, color, textStyle, bg, font).
 * - subStyle: Current styling loaded from and persisted to localStorage ('torrent_sub_style').
 * - LANG_NAMES: Mapping of ISO-639-2 codes to human-readable language names.
 * 
 * Functions:
 * - loadSavedSubStyle(): Restores subtitle appearance preferences from localStorage.
 * - buildCueCSS(): Builds the CSS ::cue pseudo-element rules for the active video track.
 * - applySubtitleStyles(): Injects or updates <style id="cue-style-tag"> dynamically.
 * - syncSubtitleAppearanceUI(): Reflects active subtitle options in the appearance panel UI.
 * - setSubStyle(key, value): Sets a subtitle appearance property and persists to localStorage.
 * - toggleAppearancePanel(): Expands or collapses the Netflix-style subtitle appearance settings.
 * - populateTorrentSubtitleList(subtitleFiles): Populates separate subtitle files found in the torrent.
 * - probeEmbeddedSubtitles(fileIndex): Calls server ffprobe to discover internal video subtitle tracks.
 * - renderSubtitlePanel(fileSubtitles, embeddedTracks): Renders available subtitle tracks in UI.
 * - selectTorrentSubtitle(fileIndex, name): Loads a standalone subtitle file as WebVTT.
 * - selectEmbeddedSubtitle(trackIndex, label): Streams an embedded subtitle track converted via ffmpeg.
 * - addSubtitleTrack(url): Attaches a <track> element to the HTML5 video element.
 * - disableSubtitles(): Removes subtitle tracks from the video player.
 * - loadLocalSubtitle(event): Loads a subtitle file chosen from the local machine (.srt, .vtt, .ass).
 * - loadSubtitleFromUrl(): Loads a subtitle from an external URL.
 * - switchSubTab(tabName): Switches between Track Selection and Appearance Settings tabs.
 */

        // ==================== SUBTITLE MANAGEMENT ====================

        // ISO 639 language code → full name map
        const LANG_NAMES = {
            'ara':'Arabic','ces':'Czech','cze':'Czech','dan':'Danish','deu':'German','ger':'German',
            'ell':'Greek','gre':'Greek','eng':'English','spa':'Spanish','fin':'Finnish','fil':'Filipino',
            'fra':'French','fre':'French','heb':'Hebrew','hin':'Hindi','hun':'Hungarian','ind':'Indonesian',
            'ita':'Italian','jpn':'Japanese','kan':'Kannada','kor':'Korean','mal':'Malayalam','msa':'Malay',
            'may':'Malay','nld':'Dutch','dut':'Dutch','nor':'Norwegian','pol':'Polish','por':'Portuguese',
            'swe':'Swedish','tam':'Tamil','tel':'Telugu','tha':'Thai','tur':'Turkish','vie':'Vietnamese',
            'zho':'Chinese','chi':'Chinese','rus':'Russian','ukr':'Ukrainian','ron':'Romanian','rum':'Romanian',
            'hrv':'Croatian','srp':'Serbian','slk':'Slovak','slo':'Slovak','slv':'Slovenian','bul':'Bulgarian',
            'lit':'Lithuanian','lav':'Latvian','est':'Estonian','mkd':'Macedonian','alb':'Albanian','sqi':'Albanian',
            'cat':'Catalan','nob':'Norwegian Bokmål','nno':'Norwegian Nynorsk','aze':'Azerbaijani',
            'ben':'Bengali','fas':'Persian','per':'Persian','urd':'Urdu','pus':'Pashto','swa':'Swahili',
            'msa':'Malay','glg':'Galician','eus':'Basque','baq':'Basque'
        };

        function langName(code) {
            if (!code) return null;
            const c = code.toLowerCase().trim();
            return LANG_NAMES[c] || null;
        }

        // Subtitle appearance defaults
        const DEFAULT_SUB_STYLE = {
            size: '100%',
            color: '#ffffff',
            textStyle: 'shadow',
            bg: 'semi',
            font: 'Inter, sans-serif'
        };

        function loadSavedSubStyle() {
            try {
                const saved = localStorage.getItem('torrent_sub_style');
                if (saved) {
                    return { ...DEFAULT_SUB_STYLE, ...JSON.parse(saved) };
                }
            } catch (e) {
                console.warn('Failed to parse torrent_sub_style from localStorage', e);
            }
            return { ...DEFAULT_SUB_STYLE };
        }

        // Subtitle appearance state loaded from localStorage
        const subStyle = loadSavedSubStyle();

        function buildCueCSS() {
            let textShadow = 'none';
            if (subStyle.textStyle === 'shadow') textShadow = '1px 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.7)';
            else if (subStyle.textStyle === 'outline') textShadow = '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000';
            else if (subStyle.textStyle === 'raised') textShadow = '1px 1px 0 #000, 2px 2px 0 rgba(0,0,0,0.5)';

            let bg = 'transparent';
            if (subStyle.bg === 'semi') bg = 'rgba(0,0,0,0.65)';
            else if (subStyle.bg === 'solid') bg = '#000000';

            return `
                ::cue {
                    font-size: ${subStyle.size};
                    color: ${subStyle.color};
                    background: ${bg};
                    font-family: ${subStyle.font};
                    text-shadow: ${textShadow};
                    line-height: 1.4;
                }
            `;
        }

        function applySubtitleStyles() {
            let styleTag = document.getElementById('cue-style-tag');
            if (!styleTag) {
                styleTag = document.createElement('style');
                styleTag.id = 'cue-style-tag';
                document.head.appendChild(styleTag);
            }
            styleTag.textContent = buildCueCSS();
        }

        // Initialize saved subtitle appearance styling & active UI buttons immediately on load
        applySubtitleStyles();
        syncSubtitleAppearanceUI();

        function updateInplayerPreview() {
            const preview = document.getElementById('inplayerPreviewText');
            if (!preview) return;
            
            let textShadow = 'none';
            if (subStyle.textStyle === 'shadow') textShadow = '1px 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.7)';
            else if (subStyle.textStyle === 'outline') textShadow = '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000';
            else if (subStyle.textStyle === 'raised') textShadow = '1px 1px 0 #000, 2px 2px 0 rgba(0,0,0,0.5)';

            let bg = 'transparent';
            if (subStyle.bg === 'semi') bg = 'rgba(0,0,0,0.75)';
            else if (subStyle.bg === 'solid') bg = '#000000';

            preview.style.fontSize = subStyle.size;
            preview.style.color = subStyle.color;
            preview.style.fontFamily = subStyle.font;
            preview.style.background = bg;
            preview.style.textShadow = textShadow;
        }

        function syncSubtitleAppearanceUI() {
            // Sync Color swatches in player modal & legacy
            document.querySelectorAll('.nf-color-swatch').forEach(btn => {
                const color = btn.getAttribute('data-color') || '';
                btn.classList.toggle('active', color.toLowerCase() === subStyle.color.toLowerCase() || btn.title.toLowerCase() === getColorName(subStyle.color));
            });
            // Sync Option pills
            document.querySelectorAll('.nf-option').forEach(btn => {
                const type = btn.getAttribute('data-type');
                const val = btn.getAttribute('data-val');
                if (type && val) {
                    btn.classList.toggle('active', subStyle[type] === val);
                } else {
                    const oc = btn.getAttribute('onclick') || '';
                    if (oc.includes("'size'")) {
                        btn.classList.toggle('active', oc.includes(`'${subStyle.size}'`));
                    } else if (oc.includes("'textStyle'")) {
                        btn.classList.toggle('active', oc.includes(`'${subStyle.textStyle}'`));
                    } else if (oc.includes("'bg'")) {
                        btn.classList.toggle('active', oc.includes(`'${subStyle.bg}'`));
                    } else if (oc.includes("'font'")) {
                        btn.classList.toggle('active', oc.includes(`'${subStyle.font}'`));
                    }
                }
            });
            updateInplayerPreview();
        }

        function setSubStyle(key, value) {
            subStyle[key] = value;
            try {
                localStorage.setItem('torrent_sub_style', JSON.stringify(subStyle));
            } catch (e) {}

            syncSubtitleAppearanceUI();
            applySubtitleStyles();
            showToast(`Subtitle style updated: ${key} = ${value}`, 'info');
        }

        function getColorName(hex) {
            const map = { '#ffffff': 'white', '#fde047': 'yellow', '#86efac': 'green', '#67e8f9': 'cyan', '#93c5fd': 'blue', '#f9a8d4': 'pink' };
            return map[hex] || hex;
        }
        function pillLabel(key, value) {
            const pills = {
                size: { '75%': 'S', '100%': 'M', '150%': 'L', '200%': 'XL' },
                textStyle: { 'none': 'None', 'shadow': 'Shadow', 'outline': 'Outline', 'raised': 'Raised' },
                bg: { 'none': 'None', 'semi': 'Dark', 'solid': 'Black' },
                font: { 'Inter, sans-serif': 'Sans', 'Georgia, serif': 'Serif', 'monospace': 'Mono' }
            };
            return (pills[key] || {})[value] || value;
        }

        function toggleAppearancePanel() {
            const body = document.getElementById('nfAppearanceBody');
            if (body) {
                const chevron = document.getElementById('nfChevron');
                const isOpen = body.classList.toggle('open');
                if (chevron) chevron.classList.toggle('open', isOpen);
                if (isOpen) syncSubtitleAppearanceUI();
            }
        }

        // ==================== WATCHED EPISODES & CLEAR CONTENT ====================
        function getWatchedKey() {
            return `watched_episodes_${currentInfoHash || 'global'}`;
        }

        function getWatchedSet() {
            try {
                const raw = localStorage.getItem(getWatchedKey());
                if (raw) return new Set(JSON.parse(raw));
            } catch (e) {}
            return new Set();
        }

        function saveWatchedSet(set) {
            try {
                localStorage.setItem(getWatchedKey(), JSON.stringify(Array.from(set)));
            } catch (e) {}
        }

        function isEpisodeWatched(fileIndex) {
            return getWatchedSet().has(fileIndex);
        }

        function setEpisodeWatched(fileIndex, watched) {
            const set = getWatchedSet();
            if (watched) set.add(fileIndex);
            else set.delete(fileIndex);
            saveWatchedSet(set);

            const btn = document.getElementById(`file-watched-btn-${fileIndex}`);
            if (btn) {
                btn.classList.toggle('is-watched', watched);
                btn.innerHTML = watched ? '👁️' : '👁️‍🗨️';
                btn.title = watched ? 'Mark as unwatched' : 'Mark as watched';
            }
            const holder = document.getElementById(`file-watched-holder-${fileIndex}`);
            if (holder) {
                holder.innerHTML = watched ? `<span class="file-status-tag watched" id="file-watched-${fileIndex}">👁️ Watched</span>` : '';
            }
        }

        function toggleEpisodeWatched(fileIndex) {
            const watched = !isEpisodeWatched(fileIndex);
            setEpisodeWatched(fileIndex, watched);
            showToast(watched ? 'Episode marked as watched.' : 'Episode marked as unwatched.', 'info');
        }

        async function clearFileContent(fileIndex) {
            if (!currentInfoHash) return;
            const file = currentFiles.find(f => f.index === fileIndex);
            const fileName = file ? file.name : `Episode ${fileIndex}`;

            if (!confirm(`Clear downloaded video data for "${fileName}" to free disk space?\n\n(You can always stream it again later.)`)) {
                return;
            }

            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/${fileIndex}/clear`, { method: 'POST' });
                if (!res.ok) {
                    const errData = await res.json().catch(() => ({}));
                    throw new Error(errData.error || 'Failed to clear content');
                }

                if (file) {
                    file.downloaded = 0;
                    file.progress = 0;
                    file.selected = false;
                    updateSingleFileUI(file);
                }
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast(`Cleared downloaded data for "${fileName}". Disk space freed!`, 'success');
            } catch (err) {
                showToast('Error clearing file data: ' + err.message, 'error');
            }
        }

        async function clearAllWatchedFiles() {
            if (!currentInfoHash) return;
            const watchedSet = getWatchedSet();
            if (watchedSet.size === 0) {
                showToast('No episodes have been marked as watched yet. Watch an episode or click 👁️ on a row.', 'info');
                return;
            }

            // Find all watched files in this torrent that have downloaded content
            const candidates = currentFiles.filter(f => watchedSet.has(f.index) && ((f.downloaded && f.downloaded > 0) || (f.progress && f.progress > 0) || f.selected));
            if (candidates.length === 0) {
                showToast('Watched episodes have no downloaded content to clear.', 'info');
                return;
            }

            const indices = candidates.map(f => f.index);
            const totalBytes = candidates.reduce((acc, f) => acc + (f.downloaded || (f.progress ? f.progress * f.size : 0)), 0);

            if (!confirm(`Clear downloaded content for ${candidates.length} watched episode(s) to free up ~${formatBytes(totalBytes)} of disk space?`)) {
                return;
            }

            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/files/clear-batch`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ indices })
                });
                if (!res.ok) throw new Error('Failed to clear watched files');

                candidates.forEach(f => {
                    f.downloaded = 0;
                    f.progress = 0;
                    f.selected = false;
                    updateSingleFileUI(f);
                });
                updateFilesSummaryBadge();
                updateAllFoldersUI();
                showToast(`Cleared ${candidates.length} watched episode(s). Freed up disk space!`, 'success');
            } catch (err) {
                showToast('Error clearing watched files: ' + err.message, 'error');
            }
        }

        function populateTorrentSubtitleList(subtitleFiles) {
            window._torrentSubtitleFiles = subtitleFiles || [];
            renderSubtitlePanel(window._torrentSubtitleFiles, window._embeddedSubtitleTracks || []);
        }

        // ==================== IN-PLAYER MODAL & TABS ====================

        let activeTrackDomId = null;

        // ==================== PER-MOVIE SUBTITLE PERSISTENCE ====================

        function getMovieSubtitleKey(infoHash = currentInfoHash, fileIndex = activeFileIndex) {
            if (!infoHash || fileIndex === null || fileIndex === undefined) return null;
            return `torrent_sub_movie_${infoHash}_${fileIndex}`;
        }

        function saveMovieSubtitle(payload, infoHash = currentInfoHash, fileIndex = activeFileIndex) {
            const key = getMovieSubtitleKey(infoHash, fileIndex);
            if (!key) return;
            try {
                localStorage.setItem(key, JSON.stringify({
                    ...payload,
                    infoHash,
                    fileIndex,
                    savedAt: Date.now()
                }));
            } catch (e) {
                console.warn('Failed to save movie subtitle to localStorage:', e);
                if (payload && payload.type === 'local' && payload.vttText) {
                    showToast('Subtitle file is too large for browser storage; active for this session only.', 'warning');
                }
            }
        }

        function loadMovieSubtitle(infoHash = currentInfoHash, fileIndex = activeFileIndex) {
            const key = getMovieSubtitleKey(infoHash, fileIndex);
            if (!key) return null;
            try {
                const raw = localStorage.getItem(key);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                console.warn('Failed to load movie subtitle from localStorage:', e);
                return null;
            }
        }

        function clearMovieSubtitle(infoHash = currentInfoHash, fileIndex = activeFileIndex) {
            const key = getMovieSubtitleKey(infoHash, fileIndex);
            if (!key) return;
            try {
                localStorage.removeItem(key);
            } catch (e) {}
        }

        function clearTorrentSavedSubtitles(infoHash) {
            if (!infoHash) return;
            const prefix = `torrent_sub_movie_${infoHash}_`;
            try {
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith(prefix)) {
                        localStorage.removeItem(k);
                    }
                }
            } catch (e) {}
        }

        function resetActiveSubtitleState() {
            const video = document.getElementById('mainVideoPlayer');
            if (video) {
                Array.from(video.querySelectorAll('track')).forEach(t => t.remove());
                Array.from(video.textTracks || []).forEach(t => { t.mode = 'hidden'; });
            }
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                URL.revokeObjectURL(currentSubtitleUrl);
            }
            currentSubtitleUrl = null;
            activeTrackDomId = null;

            document.querySelectorAll('.inplayer-track-item').forEach(el => el.classList.remove('active'));
            const offItem = document.getElementById('inplayer-track-off');
            if (offItem) offItem.classList.add('active');

            const headerBadge = document.getElementById('headerSubBadge');
            if (headerBadge) {
                headerBadge.textContent = 'OFF';
                headerBadge.classList.remove('active');
            }
            const headerBtn = document.getElementById('headerSubBtn');
            if (headerBtn) headerBtn.classList.remove('active');

            const inplayerBadge = document.getElementById('inplayerSubBadge');
            if (inplayerBadge) {
                inplayerBadge.textContent = 'OFF';
                inplayerBadge.classList.remove('active');
            }
            const inplayerBtn = document.getElementById('inplayerSubBtn');
            if (inplayerBtn) inplayerBtn.classList.remove('active');

            const statusEl = document.getElementById('localSubtitleStatus');
            if (statusEl) {
                statusEl.className = 'nf-upload-status';
                statusEl.textContent = '';
                statusEl.style.display = 'none';
            }
            const urlInput = document.getElementById('inplayerSubtitleUrlInput');
            if (urlInput) urlInput.value = '';
        }

        function restoreSavedSubtitleForCurrentMovie() {
            if (!currentInfoHash || activeFileIndex === null || activeFileIndex === undefined) return false;
            const video = document.getElementById('mainVideoPlayer');
            if (!video) return false;

            const saved = loadMovieSubtitle(currentInfoHash, activeFileIndex);
            if (!saved) return false;
            if (saved.infoHash && saved.infoHash !== currentInfoHash) return false;
            if (saved.fileIndex !== undefined && saved.fileIndex !== activeFileIndex) return false;

            if (saved.type === 'torrent') {
                const fileSubs = window._torrentSubtitleFiles || [];
                const match = fileSubs.find(f => f.index === saved.subFileIndex);
                if (!match) return false;
                const url = `/api/stream/${currentInfoHash}/subtitle/${saved.subFileIndex}`;
                currentSubtitleUrl = url;
                const shortName = (saved.name || match.name || 'SUB').replace(/\.[^.]+$/, '').slice(0, 4);
                markTrackActive(`inplayer-sub-track-${saved.subFileIndex}`, shortName);
                addSubtitleTrack(url);
                return true;
            }

            if (saved.type === 'embedded') {
                const probedKey = `${currentInfoHash}_${activeFileIndex}`;
                if (window._embeddedTracksProbedFor !== probedKey) return false;
                const tracks = window._embeddedSubtitleTracks || [];
                const match = tracks.find(t => t.trackIndex === saved.trackIndex);
                if (!match) return false;
                const url = `/api/stream/${currentInfoHash}/embedded-sub/${activeFileIndex}/${saved.trackIndex}`;
                currentSubtitleUrl = url;
                markTrackActive(`inplayer-sub-emb-${saved.trackIndex}`, saved.label || match.lang || 'EMB');
                addSubtitleTrack(url);
                return true;
            }

            if (saved.type === 'url' && saved.url) {
                currentSubtitleUrl = saved.url;
                const urlInput = document.getElementById('inplayerSubtitleUrlInput');
                if (urlInput) urlInput.value = saved.url;
                markTrackActive(null, 'URL');
                addSubtitleTrack(saved.url);
                return true;
            }

            if (saved.type === 'local' && saved.vttText) {
                if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                    URL.revokeObjectURL(currentSubtitleUrl);
                }
                const blob = new Blob([saved.vttText], { type: 'text/vtt' });
                const blobUrl = URL.createObjectURL(blob);
                currentSubtitleUrl = blobUrl;
                const statusEl = document.getElementById('localSubtitleStatus');
                if (statusEl) {
                    statusEl.textContent = `✅ ${saved.fileName || 'Saved subtitle'}`;
                    statusEl.className = 'nf-upload-status ok';
                    statusEl.style.display = 'block';
                }
                markTrackActive(null, 'FILE');
                addSubtitleTrack(blobUrl);
                return true;
            }

            return false;
        }

        function toggleInplayerSubModal(event) {
            if (event) event.stopPropagation();
            const modal = document.getElementById('inplayerSubModal');
            if (!modal) return;
            const isOpen = modal.classList.toggle('open');
            if (isOpen) {
                syncSubtitleAppearanceUI();
                updateInplayerPreview();
            }
        }

        function closeInplayerSubModal() {
            const modal = document.getElementById('inplayerSubModal');
            if (modal) modal.classList.remove('open');
        }

        function switchInplayerTab(tab) {
            const tabs = ['tracks', 'appearance', 'custom'];
            tabs.forEach(t => {
                const btn = document.getElementById(`tabBtn${t.charAt(0).toUpperCase() + t.slice(1)}`);
                const pane = document.getElementById(`inplayerPane${t.charAt(0).toUpperCase() + t.slice(1)}`);
                if (btn) btn.classList.toggle('active', t === tab);
                if (pane) pane.classList.toggle('active', t === tab);
            });
            if (tab === 'appearance') {
                syncSubtitleAppearanceUI();
                updateInplayerPreview();
            }
        }

        function renderSubtitlePanel(fileSubtitles, embeddedTracks) {
            const listEl = document.getElementById('inplayerTrackList');
            if (!listEl) return;

            let html = '';

            // 1. Off option (always available at the top)
            const isOffActive = !currentSubtitleUrl;
            html += `
                <div class="inplayer-track-item ${isOffActive ? 'active' : ''}" id="inplayer-track-off" onclick="disableSubtitles()">
                    <span class="inplayer-track-check">✓</span>
                    <span class="inplayer-track-title">Off (No Subtitles)</span>
                    <span class="inplayer-track-badge">OFF</span>
                </div>
            `;

            // 2. Embedded tracks in video
            if (embeddedTracks && embeddedTracks.length > 0) {
                html += `<div class="nf-sub-section-label" style="margin-top: 10px; margin-bottom: 6px; font-size: 0.72rem; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 0.05em;">Embedded in Video</div>`;
                html += embeddedTracks.map(t => {
                    const name = langName(t.lang) || t.title || `Track ${t.trackIndex + 1}`;
                    const sdh = t.title && /SDH|CC|Hearing/i.test(t.title) ? ' <span style="font-size:0.65rem;color:rgba(255,255,255,0.4);">[SDH]</span>' : '';
                    const langCode = (t.lang || t.codec || '').toUpperCase().slice(0, 4);
                    const itemId = `inplayer-sub-emb-${t.trackIndex}`;
                    const isActive = activeTrackDomId === itemId;
                    return `
                        <div class="inplayer-track-item ${isActive ? 'active' : ''}" id="${itemId}" onclick="selectEmbeddedSubtitle(${t.trackIndex}, '${escapeHtml(name)}')" title="${escapeHtml(t.label || name)} (${t.codec})">
                            <span class="inplayer-track-check">✓</span>
                            <span class="inplayer-track-title">${escapeHtml(name)}${sdh}</span>
                            <span class="inplayer-track-badge">${langCode}</span>
                        </div>`;
                }).join('');
            }

            // 3. Separate file-based subtitles in torrent
            if (fileSubtitles && fileSubtitles.length > 0) {
                html += `<div class="nf-sub-section-label" style="margin-top: 10px; margin-bottom: 6px; font-size: 0.72rem; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 0.05em;">Subtitle Files</div>`;
                html += fileSubtitles.map(f => {
                    const ext = f.name.slice(f.name.lastIndexOf('.')).toUpperCase();
                    const displayName = f.name.replace(/\.[^.]+$/, '').replace(/[_.]/g, ' ');
                    const itemId = `inplayer-sub-track-${f.index}`;
                    const isActive = activeTrackDomId === itemId;
                    return `
                        <div class="inplayer-track-item ${isActive ? 'active' : ''}" id="${itemId}" onclick="selectTorrentSubtitle(${f.index}, '${escapeHtml(f.name)}')" title="${escapeHtml(f.name)}">
                            <span class="inplayer-track-check">✓</span>
                            <span class="inplayer-track-title">${escapeHtml(displayName)}</span>
                            <span class="inplayer-track-badge">${ext}</span>
                        </div>`;
                }).join('');
            }

            listEl.innerHTML = html;
        }

        function markTrackActive(id, label) {
            activeTrackDomId = id;
            document.querySelectorAll('.inplayer-track-item').forEach(el => el.classList.remove('active'));
            const item = document.getElementById(id);
            if (item) item.classList.add('active');

            const badgeText = label ? label.slice(0, 4).toUpperCase() : 'ON';

            const headerBadge = document.getElementById('headerSubBadge');
            if (headerBadge) {
                headerBadge.textContent = badgeText;
                headerBadge.classList.add('active');
            }
            const headerBtn = document.getElementById('headerSubBtn');
            if (headerBtn) headerBtn.classList.add('active');

            const inplayerBadge = document.getElementById('inplayerSubBadge');
            if (inplayerBadge) {
                inplayerBadge.textContent = badgeText;
                inplayerBadge.classList.add('active');
            }
            const inplayerBtn = document.getElementById('inplayerSubBtn');
            if (inplayerBtn) inplayerBtn.classList.add('active');
        }

        function selectTorrentSubtitle(fileIndex, name) {
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                URL.revokeObjectURL(currentSubtitleUrl);
            }
            const url = `/api/stream/${currentInfoHash}/subtitle/${fileIndex}`;
            currentSubtitleUrl = url;
            const shortName = name.replace(/\.[^.]+$/, '').slice(0, 4);
            markTrackActive(`inplayer-sub-track-${fileIndex}`, shortName);
            addSubtitleTrack(url);
            saveMovieSubtitle({ type: 'torrent', subFileIndex: fileIndex, name });
            showToast(`Subtitle: ${name}`, 'success');
        }

        function selectEmbeddedSubtitle(trackIndex, label) {
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                URL.revokeObjectURL(currentSubtitleUrl);
            }
            const url = `/api/stream/${currentInfoHash}/embedded-sub/${activeFileIndex}/${trackIndex}`;
            currentSubtitleUrl = url;
            markTrackActive(`inplayer-sub-emb-${trackIndex}`, label);
            addSubtitleTrack(url);
            saveMovieSubtitle({ type: 'embedded', trackIndex, label });
            showToast(`Subtitle: ${label}`, 'success');
        }

        async function probeEmbeddedSubtitles(fileIndex) {
            const targetInfoHash = currentInfoHash;
            const targetFileIndex = fileIndex;
            window._embeddedSubtitleTracks = [];
            window._embeddedTracksProbedFor = null;

            const listEl = document.getElementById('inplayerTrackList');
            if (listEl) {
                listEl.innerHTML = `<div class="nf-sub-loading"><div class="nf-mini-spinner"></div>Detecting subtitle tracks…</div>`;
            }

            try {
                const res = await fetch(`/api/stream/${targetInfoHash}/probe-subs/${targetFileIndex}`);
                if (!res.ok) throw new Error('Probe failed');
                const data = await res.json();
                if (currentInfoHash !== targetInfoHash || activeFileIndex !== targetFileIndex) return;
                window._embeddedSubtitleTracks = data.tracks || [];
            } catch (e) {
                if (currentInfoHash !== targetInfoHash || activeFileIndex !== targetFileIndex) return;
                console.warn('[PROBE-SUBS]', e.message);
                window._embeddedSubtitleTracks = [];
            }

            window._embeddedTracksProbedFor = `${targetInfoHash}_${targetFileIndex}`;
            renderSubtitlePanel(window._torrentSubtitleFiles || [], window._embeddedSubtitleTracks);

            if (!currentSubtitleUrl) {
                restoreSavedSubtitleForCurrentMovie();
            }

            if (window._embeddedSubtitleTracks.length > 0) {
                showToast(`Found ${window._embeddedSubtitleTracks.length} subtitle track(s) in video.`, 'info');
            }
        }

        function addSubtitleTrack(url) {
            const video = document.getElementById('mainVideoPlayer');
            if (!video) return;

            Array.from(video.querySelectorAll('track')).forEach(t => t.remove());

            const track = document.createElement('track');
            track.kind = 'subtitles';
            track.label = 'Subtitles';
            track.srclang = 'und';
            track.src = url;
            track.default = true;
            video.appendChild(track);

            setTimeout(() => {
                if (video.textTracks && video.textTracks.length > 0) {
                    video.textTracks[0].mode = 'showing';
                }
            }, 200);

            // Apply current appearance styles
            applySubtitleStyles();
        }

        function disableSubtitles() {
            resetActiveSubtitleState();
            clearMovieSubtitle();
            showToast('Subtitles turned off.', 'info');
        }

        function loadLocalSubtitle(input) {
            const file = input.files[0];
            if (!file) return;

            const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
            const statusEl = document.getElementById('localSubtitleStatus');
            if (statusEl) {
                statusEl.className = 'nf-upload-status';
                statusEl.textContent = `Reading ${file.name}…`;
                statusEl.style.display = 'block';
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                let text = e.target.result;

                if (ext === '.srt') {
                    text = 'WEBVTT\n\n' + text
                        .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
                        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
                        .split(/\n\n+/)
                        .map(cue => {
                            const lines = cue.trim().split('\n');
                            if (!lines[0]) return '';
                            const start = /^\d+$/.test(lines[0]) ? 1 : 0;
                            return lines.slice(start).join('\n').trim();
                        }).filter(Boolean).join('\n\n');
                }

                if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) URL.revokeObjectURL(currentSubtitleUrl);

                const blob = new Blob([text], { type: 'text/vtt' });
                const blobUrl = URL.createObjectURL(blob);
                currentSubtitleUrl = blobUrl;

                markTrackActive(null, 'FILE');
                addSubtitleTrack(blobUrl);
                saveMovieSubtitle({ type: 'local', fileName: file.name, vttText: text });

                if (statusEl) {
                    statusEl.textContent = `✅ ${file.name}`;
                    statusEl.className = 'nf-upload-status ok';
                }
                showToast(`Subtitle loaded: ${file.name}`, 'success');
            };
            reader.onerror = () => {
                if (statusEl) {
                    statusEl.textContent = '❌ Failed to read file.';
                    statusEl.className = 'nf-upload-status err';
                }
            };
            reader.readAsText(file);
        }

        function loadSubtitleFromInplayerUrl() {
            const input = document.getElementById('inplayerSubtitleUrlInput');
            if (!input) return;
            const url = input.value.trim();
            if (!url) { showToast('Please enter a subtitle URL.', 'warning'); return; }
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) URL.revokeObjectURL(currentSubtitleUrl);
            currentSubtitleUrl = url;
            markTrackActive(null, 'URL');
            addSubtitleTrack(url);
            saveMovieSubtitle({ type: 'url', url });
            showToast('External subtitle URL applied.', 'success');
        }

        // Close in-player modal on Escape or clicking outside
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closeInplayerSubModal();
            }
        });

        document.addEventListener('click', (e) => {
            const modal = document.getElementById('inplayerSubModal');
            if (!modal || !modal.classList.contains('open')) return;
            const subBtn = document.getElementById('inplayerSubBtn');
            const headerBtn = document.getElementById('headerSubBtn');
            if (!modal.contains(e.target) && (!subBtn || !subBtn.contains(e.target)) && (!headerBtn || !headerBtn.contains(e.target))) {
                closeInplayerSubModal();
            }
        });
