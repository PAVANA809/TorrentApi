/**
 * @file player.js
 * @description Video playback engine, HTML5 video tag injection, VLC integration, and watched episode tracking.
 * 
 * State:
 * - activeFileIndex: Index of the file currently playing in the player.
 * - currentSubtitleUrl: URL of the active subtitle track.
 * 
 * Watched Episodes Tracking (localStorage):
 * - getWatchedKey(): Returns torrent-scoped localStorage key for watched episodes.
 * - getWatchedSet(): Retrieves set of watched file indices.
 * - saveWatchedSet(set): Persists watched file indices to localStorage.
 * - isEpisodeWatched(fileIndex): Checks if an episode is marked as watched.
 * - setEpisodeWatched(fileIndex, watched): Updates watched status and toggles UI badge.
 * - toggleEpisodeWatched(fileIndex): Toggles watched status on click.
 * 
 * Player Lifecycle:
 * - detectVideoCompatibility(file): Checks browser codec support for MP4, WebM, MKV.
 * - playFile(fileIndex): Mounts video player card and sets up stream URL.
 * - injectVideoTag(src, file): Creates <video> tag with range support and attaches watched event listeners.
 * - closePlayer(): Closes video player and revokes object URLs.
 * - playInVLC(url, fileIndex): Launches VLC player locally or via vlc:// protocol handler.
 * - copyStreamUrl(url, btn): Copies direct HTTP video stream URL for external media players.
 */

let activeFileIndex = null;
let currentSubtitleUrl = null;

        function detectVideoCompatibility(filename) {
            const nameLower = filename.toLowerCase();
            const extIdx = filename.lastIndexOf('.');
            const ext = extIdx === -1 ? '' : filename.slice(extIdx).toLowerCase();
            
            const unsupportedContainers = ['.mkv', '.avi', '.flv', '.wmv', '.mov', '.mpg', '.mpeg', '.m4v', '.3gp'];
            const unsupportedAudioKeywords = ['ac3', 'ac-3', 'dts', '5.1', '6ch', '7.1', 'eac3', 'dd5', 'dd+', 'truehd', 'atmos', 'dts-hd'];
            
            const containerIssue = unsupportedContainers.includes(ext);
            const audioIssue = unsupportedAudioKeywords.some(keyword => nameLower.includes(keyword));
            
            let audioReason = null;
            if (audioIssue) {
                const found = unsupportedAudioKeywords.find(kw => nameLower.includes(kw));
                audioReason = found.toUpperCase();
                if (audioReason === '6CH' || audioReason === '5.1') audioReason = '5.1/6ch Surround';
            }

            return {
                isCompatible: !containerIssue && !audioIssue,
                containerIssue,
                audioIssue,
                ext,
                audioReason
            };
        }

        function playFile(fileIndex, type) {
            activeFileIndex = fileIndex;
            
            // Update active state class in UI
            document.querySelectorAll('.file-row').forEach(row => row.classList.remove('active'));
            const currentRow = document.getElementById(`file-row-${fileIndex}`);
            if (currentRow) currentRow.classList.add('active');

            const file = currentFiles.find(f => f.index === fileIndex);
            document.getElementById('playerTitle').textContent = file ? file.name : 'Now Playing';

            const playerCard = document.getElementById('playerCard');
            const container = document.getElementById('playerContainer');
            playerCard.style.display = 'block';

            const streamUrl = `/api/stream/${currentInfoHash}/stream/${fileIndex}`;
            const downloadUrl = `/api/stream/${currentInfoHash}/file/${fileIndex}`;
            const absoluteStreamUrl = `${window.location.origin}${streamUrl}`;

            if (type === 'video') {
                const compat = detectVideoCompatibility(file.name);
                
                if (!compat.isCompatible) {
                    let issueTitle = 'Compatibility Warning';
                    let issueDesc = 'This video might not play correctly in standard web browsers.';
                    
                    if (compat.containerIssue && compat.audioIssue) {
                        issueTitle = `${compat.ext.toUpperCase().slice(1)} Video & ${compat.audioReason} Audio`;
                        issueDesc = `Standard web browsers do not support the ${compat.ext.toUpperCase().slice(1)} container nor high-definition ${compat.audioReason} audio. If played in browser, the video will play silently or fail completely.`;
                    } else if (compat.containerIssue) {
                        issueTitle = `${compat.ext.toUpperCase().slice(1)} Video Container`;
                        issueDesc = `Standard web browsers do not fully support the ${compat.ext.toUpperCase().slice(1)} format. The video may fail to play or have rendering issues.`;
                    } else if (compat.audioIssue) {
                        issueTitle = `${compat.audioReason} Audio Format`;
                        issueDesc = `Standard web browsers (Chrome, Firefox, Safari) do not support the ${compat.audioReason} audio codec due to licensing. If played in the browser, the video will play without audio.`;
                    }

                    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
                    const vlcBtnText = isLocal ? '🧡 Launch VLC Player' : '🧡 Open in VLC';

                    container.innerHTML = `
                        <div class="unsupported-format" style="max-width: 550px; padding: 40px 30px; background: rgba(17, 24, 39, 0.4); backdrop-filter: blur(12px); border: 1px solid rgba(255, 255, 255, 0.05); border-radius: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
                            <div class="unsupported-icon" style="color: var(--accent-cyan); text-shadow: 0 0 15px rgba(0, 212, 255, 0.3);">⚠️</div>
                            <div class="unsupported-title" style="font-size: 1.25rem; font-family: 'Outfit', sans-serif; color: #fff; margin-bottom: 10px;">${issueTitle}</div>
                            <div class="unsupported-desc" style="font-size: 0.85rem; line-height: 1.5; color: var(--text-secondary); margin-bottom: 24px;">
                                ${issueDesc} We highly recommend using VLC Media Player or an external player for the best experience.
                            </div>
                            <div style="display:flex; flex-direction: column; gap: 10px; width: 100%;">
                                <div style="display:flex; justify-content:center; gap: 10px; width: 100%;">
                                    <button class="primary action-btn" style="flex: 1;" onclick="playInVLC('${absoluteStreamUrl}')">${vlcBtnText}</button>
                                    <button class="secondary action-btn" style="flex: 1;" onclick="copyStreamUrl('${absoluteStreamUrl}', this)">📋 Copy Stream URL</button>
                                </div>
                                <p style="margin-top: 15px; font-size: 0.75rem; color: var(--text-secondary);">
                                    Or try playing in browser anyway:
                                </p>
                                <button class="secondary action-btn" style="margin-top: 5px; width: 100%; border-color: rgba(255,255,255,0.08);" onclick="injectVideoTag('${streamUrl}')">📺 Play in Browser</button>
                            </div>
                        </div>
                    `;
                } else {
                    injectVideoTag(streamUrl);
                }

                // Probe embedded subtitle tracks in background regardless of compatibility
                probeEmbeddedSubtitles(fileIndex);

            } else if (type === 'image') {
                container.innerHTML = `<img src="/api/stream/${currentInfoHash}/file/${fileIndex}" class="image-display" alt="${escapeHtml(file.name)}">`;
            }

            // Show floating jump button
            document.getElementById('floatingPlayerJumpBtn').style.display = 'flex';

            // Smoothly scroll to the player card once layout is complete
            setTimeout(() => {
                playerCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 100);
        }

        function injectVideoTag(src) {
            const container = document.getElementById('playerContainer');
            const file = currentFiles.find(f => f.index === activeFileIndex);
            const nameLower = file ? file.name.toLowerCase() : '';
            
            let typeAttr = '';
            if (nameLower.endsWith('.mp4') || nameLower.endsWith('.m4v')) {
                typeAttr = 'type="video/mp4"';
            } else if (nameLower.endsWith('.webm')) {
                typeAttr = 'type="video/webm"';
            } else if (nameLower.endsWith('.ogg') || nameLower.endsWith('.ogv')) {
                typeAttr = 'type="video/ogg"';
            }
            
            container.innerHTML = `
                <video controls autoplay style="width: 100%; height: 100%; object-fit: contain;" id="mainVideoPlayer">
                    <source src="${src}" ${typeAttr}>
                    Your browser does not support the HTML5 video tag or video codec.
                </video>
            `;

            const video = document.getElementById('mainVideoPlayer');
            if (video && activeFileIndex !== null) {
                const fIdx = activeFileIndex;
                video.addEventListener('ended', () => {
                    setEpisodeWatched(fIdx, true);
                    showToast('Episode marked as watched. Click 🧹 to clear its content whenever you wish to free space.', 'info');
                });
                video.addEventListener('timeupdate', () => {
                    if (video.duration && (video.currentTime / video.duration) >= 0.85) {
                        if (!isEpisodeWatched(fIdx)) {
                            setEpisodeWatched(fIdx, true);
                        }
                    }
                });
            }

            // Re-apply active subtitle if one was set
            if (currentSubtitleUrl) {
                addSubtitleTrack(currentSubtitleUrl);
            }

            // Show subtitle panel
            document.getElementById('subtitlePanel').style.display = 'block';
        }

        function closePlayer() {
            document.getElementById('playerCard').style.display = 'none';
            document.getElementById('playerContainer').innerHTML = '';
            document.getElementById('subtitlePanel').style.display = 'none';
            activeFileIndex = null;
            // Revoke any blob subtitle URLs to free memory
            if (currentSubtitleUrl && currentSubtitleUrl.startsWith('blob:')) {
                URL.revokeObjectURL(currentSubtitleUrl);
            }
            currentSubtitleUrl = null;
            document.querySelectorAll('.file-row').forEach(row => row.classList.remove('active'));
            // Hide floating jump button
            document.getElementById('floatingPlayerJumpBtn').style.display = 'none';
        }

        async function playInVLC(url, fileIndex) {
            if (typeof fileIndex === 'number') {
                setEpisodeWatched(fileIndex, true);
            }
            const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
            
            if (isLocal) {
                // Try to extract infoHash and fileIndex to trigger local server launcher
                const match = url.match(/\/api\/stream\/([a-f0-9]+)\/stream\/(\d+)/i);
                if (match) {
                    const infoHash = match[1];
                    const fileIndex = match[2];
                    
                    showToast('Launching VLC Player locally...', 'info');
                    try {
                        const res = await fetch(`/api/stream/${infoHash}/play-vlc/${fileIndex}`, {
                            method: 'POST'
                        });
                        if (res.ok) {
                            showToast('VLC Player launched successfully!', 'success');
                            return;
                        }
                    } catch (e) {
                        console.error('Server-side VLC launch failed, falling back to protocol handler:', e);
                    }
                }
            }

            // Fallback: VLC protocol scheme handler
            const vlcUrl = `vlc://${url.replace(/^https?:\/\//, '')}`;
            window.location.href = vlcUrl;
            
            showToast('Sent stream to VLC Player!', 'success');
            
            // Also write vlc copy stream info
            navigator.clipboard.writeText(url).then(() => {
                showToast('Stream URL also copied to clipboard for manual VLC open.', 'info');
            }).catch(()=>{});
        }

        function copyStreamUrl(url, btn) {
            navigator.clipboard.writeText(url).then(() => {
                showToast('Stream link copied to clipboard! Paste it into VLC or PotPlayer.', 'success');
                const prevText = btn.textContent;
                btn.textContent = 'Copied!';
                setTimeout(() => btn.textContent = prevText, 1800);
            }).catch(err => {
                showToast('Failed to copy stream link.', 'error');
            });
        }

