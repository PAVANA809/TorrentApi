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

        function syncSubtitleAppearanceUI() {
            if (!document.getElementById('nfAppearanceBody')) return;
            // Sync Color swatches
            document.querySelectorAll('.nf-color-swatch').forEach(btn => {
                btn.classList.toggle('active', btn.title.toLowerCase() === getColorName(subStyle.color));
            });
            // Sync Option pills
            document.querySelectorAll('.nf-option').forEach(btn => {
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
            });
        }

        function setSubStyle(key, value) {
            subStyle[key] = value;
            try {
                localStorage.setItem('torrent_sub_style', JSON.stringify(subStyle));
            } catch (e) {}

            syncSubtitleAppearanceUI();
            applySubtitleStyles();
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
            const chevron = document.getElementById('nfChevron');
            const isOpen = body.classList.toggle('open');
            chevron.classList.toggle('open', isOpen);
            if (isOpen) syncSubtitleAppearanceUI();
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

        function renderSubtitlePanel(fileSubtitles, embeddedTracks) {
            const listEl = document.getElementById('torrentSubtitleList');
            let html = '';

            // Embedded tracks section
            if (embeddedTracks && embeddedTracks.length > 0) {
                html += `<div class="nf-sub-section-label">Embedded in Video</div>`;
                html += embeddedTracks.map(t => {
                    const name = langName(t.lang) || t.title || `Track ${t.trackIndex + 1}`;
                    const sdh = t.title && /SDH|CC|Hearing/i.test(t.title) ? ' <span style="font-size:0.65rem;color:rgba(255,255,255,0.3);">[SDH]</span>' : '';
                    const langCode = (t.lang || t.codec || '').toUpperCase().slice(0, 4);
                    return `
                        <div class="nf-track-item" id="sub-emb-${t.trackIndex}" onclick="selectEmbeddedSubtitle(${t.trackIndex}, '${escapeHtml(name)}')" title="${escapeHtml(t.label)} (${t.codec})">
                            <span class="nf-track-check">✓</span>
                            <span class="nf-track-name">${escapeHtml(name)}${sdh}</span>
                            <span class="nf-track-lang">${langCode}</span>
                        </div>`;
                }).join('');
            }

            // File-based subtitles section
            if (fileSubtitles && fileSubtitles.length > 0) {
                if (html) html += `<div class="nf-sub-divider"></div>`;
                html += `<div class="nf-sub-section-label">Subtitle Files</div>`;
                html += fileSubtitles.map(f => {
                    const ext = f.name.slice(f.name.lastIndexOf('.')).toUpperCase();
                    const displayName = f.name.replace(/\.[^.]+$/, '').replace(/[_.]/g, ' ');
                    return `
                        <div class="nf-track-item" id="sub-track-${f.index}" onclick="selectTorrentSubtitle(${f.index}, '${escapeHtml(f.name)}')" title="${escapeHtml(f.name)}">
                            <span class="nf-track-check">✓</span>
                            <span class="nf-track-name">${escapeHtml(displayName)}</span>
                            <span class="nf-track-lang">${ext}</span>
                        </div>`;
                }).join('');
            }

            if (!html) {
                html = `<div class="nf-sub-empty">No subtitle tracks found in this video.</div>`;
            }
            listEl.innerHTML = html;
        }

        function markTrackActive(id) {
            document.querySelectorAll('.nf-track-item').forEach(el => el.classList.remove('active'));
            const item = document.getElementById(id);
            if (item) item.classList.add('active');
            // Show ON badge
            document.getElementById('nfSubActiveBadge').classList.add('visible');
        }

        function selectTorrentSubtitle(fileIndex, name) {
            const url = `/api/stream/${currentInfoHash}/subtitle/${fileIndex}`;
            currentSubtitleUrl = url;
            markTrackActive(`sub-track-${fileIndex}`);
            addSubtitleTrack(url);
            showToast(`Subtitle: ${name}`, 'success');
        }

        function selectEmbeddedSubtitle(trackIndex, label) {
            const url = `/api/stream/${currentInfoHash}/embedded-sub/${activeFileIndex}/${trackIndex}`;
            currentSubtitleUrl = url;
            markTrackActive(`sub-emb-${trackIndex}`);
            addSubtitleTrack(url);
            showToast(`Subtitle: ${label}`, 'success');
        }

        async function probeEmbeddedSubtitles(fileIndex) {
            window._embeddedSubtitleTracks = [];
            const listEl = document.getElementById('torrentSubtitleList');
            listEl.innerHTML = `<div class="nf-sub-loading"><div class="nf-mini-spinner"></div>Detecting subtitle tracks…</div>`;

            try {
                const res = await fetch(`/api/stream/${currentInfoHash}/probe-subs/${fileIndex}`);
                if (!res.ok) throw new Error('Probe failed');
                const data = await res.json();
                window._embeddedSubtitleTracks = data.tracks || [];
            } catch (e) {
                console.warn('[PROBE-SUBS]', e.message);
                window._embeddedSubtitleTracks = [];
            }

            renderSubtitlePanel(window._torrentSubtitleFiles || [], window._embeddedSubtitleTracks);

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
            document.getElementById('nfSubActiveBadge').classList.add('visible');
        }

        function disableSubtitles() {
            const video = document.getElementById('mainVideoPlayer');
            if (video) {
                Array.from(video.querySelectorAll('track')).forEach(t => t.remove());
                Array.from(video.textTracks || []).forEach(t => { t.mode = 'hidden'; });
            }
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                URL.revokeObjectURL(currentSubtitleUrl);
            }
            currentSubtitleUrl = null;
            document.querySelectorAll('.nf-track-item').forEach(el => el.classList.remove('active'));
            document.getElementById('nfSubActiveBadge').classList.remove('visible');
            const statusEl = document.getElementById('localSubtitleStatus');
            if (statusEl) { statusEl.className = 'nf-upload-status'; statusEl.textContent = ''; }
            const urlInput = document.getElementById('subtitleUrlInput');
            if (urlInput) urlInput.value = '';
            showToast('Subtitles turned off.', 'info');
        }

        function loadLocalSubtitle(input) {
            const file = input.files[0];
            if (!file) return;

            const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
            const statusEl = document.getElementById('localSubtitleStatus');
            statusEl.className = 'nf-upload-status';
            statusEl.textContent = `Reading ${file.name}…`;
            statusEl.style.display = 'block';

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

                addSubtitleTrack(blobUrl);
                statusEl.textContent = `✅ ${file.name}`;
                statusEl.className = 'nf-upload-status ok';
                showToast(`Subtitle loaded: ${file.name}`, 'success');
            };
            reader.onerror = () => {
                statusEl.textContent = '❌ Failed to read file.';
                statusEl.className = 'nf-upload-status err';
            };
            reader.readAsText(file);
        }

        function loadSubtitleFromUrl() {
            const url = document.getElementById('subtitleUrlInput').value.trim();
            if (!url) { showToast('Please enter a subtitle URL.', 'warning'); return; }
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) URL.revokeObjectURL(currentSubtitleUrl);
            currentSubtitleUrl = url;
            addSubtitleTrack(url);
            showToast('External subtitle URL applied.', 'success');
        }

        function switchSubTab(tab) {
            document.querySelectorAll('.nf-sub-src-btn').forEach((btn, i) => {
                const tabs = ['torrent', 'upload', 'url'];
                btn.classList.toggle('active', tabs[i] === tab);
            });
            document.querySelectorAll('.nf-sub-src-pane').forEach(pane => {
                pane.classList.toggle('active', pane.id === `subpane-${tab}`);
            });
        }

        // ==================== UTILS ====================
