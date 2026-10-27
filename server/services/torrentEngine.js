/**
 * @file torrentEngine.js
 * @description WebTorrent lifecycle management, piece integrity protection, and disk space reclamation.
 * 
 * Functions:
 * - initTorrentEngine(): Initializes WebTorrent client and restores persisted streams from disk.
 * - getClient(): Returns the active WebTorrent client instance.
 * - getActiveTorrents(): Returns the Map of active torrent metadata.
 * - saveStreams(): Convenience helper to persist current streams to active_streams.json.
 * - ensureTorrentPiecesIntegrity(torrent): Guarantees no null piece references exist for unverified pieces.
 * - clearSingleFileContent(torrent, meta, fileIndex): Clears downloaded file from disk and resets bitfield/pieces.
 * - formatFilesResponse(torrent, meta): Formats files list with safe progress, size, and type indicators.
 */

const fs = require('fs');
const path = require('path');
const { STREAMS_FILE_PATH, isVideo, isImage, isSubtitle } = require('../config');
const { saveActiveStreamsToDisk, loadActiveStreamsFromDisk } = require('./storageService');

let client = null;
let PieceClass = null;
const activeTorrents = new Map();

/**
 * Ensures that any piece with bitfield === false (not verified / not downloaded)
 * has a valid Piece object in torrent.pieces. This prevents WebTorrent getters
 * from throwing "TypeError: Cannot read properties of null (reading 'length'/'missing')".
 */
function ensureTorrentPiecesIntegrity(torrent) {
    if (!torrent || !torrent.pieces || !torrent.bitfield) return;
    const totalPieces = torrent.pieces.length;
    for (let i = 0; i < totalPieces; i++) {
        if (!torrent.bitfield.get(i) && !torrent.pieces[i]) {
            const len = (i === totalPieces - 1) ? torrent.lastPieceLength : torrent.pieceLength;
            torrent.pieces[i] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
        }
    }
}

/**
 * Formats torrent files into a standardized JSON response format.
 */
function formatFilesResponse(torrent, meta) {
    ensureTorrentPiecesIntegrity(torrent);
    const selectedFiles = meta?.selectedFiles || new Set();
    return (torrent.files || []).map((f, i) => {
        let downloaded = 0;
        let progress = 0;
        try { downloaded = f.downloaded || 0; } catch (_) {}
        try { progress = f.progress || 0; } catch (_) {}
        const normPath = (f.path || f.name).replace(/\\/g, '/');
        return {
            index: i,
            name: f.name,
            path: normPath,
            size: f.length,
            downloaded,
            progress,
            selected: selectedFiles.has(i),
            type: isVideo(f.name) ? 'video' : isImage(f.name) ? 'image' : isSubtitle(f.name) ? 'subtitle' : 'other'
        };
    });
}

/**
 * Clears downloaded file content from disk and resets piece verification in WebTorrent.
 */
function clearSingleFileContent(torrent, meta, fileIndex) {
    const file = torrent.files && torrent.files[fileIndex];
    if (!file) return { success: false, error: 'File not found' };

    try {
        // 1. Delete or truncate file on disk to reclaim storage FIRST
        const candidatePaths = [
            torrent.path ? path.join(torrent.path, file.path) : null,
            torrent.path ? path.join(torrent.path, file.name) : null,
            file.path
        ].filter(Boolean);

        let deletedOnDisk = false;
        for (const p of candidatePaths) {
            if (fs.existsSync(p)) {
                try {
                    fs.unlinkSync(p);
                    deletedOnDisk = true;
                    console.log(`[CLEAR CONTENT] Deleted file from disk: ${p}`);
                    break;
                } catch (unlinkErr) {
                    try {
                        fs.truncateSync(p, 0);
                        deletedOnDisk = true;
                        console.log(`[CLEAR CONTENT] Truncated file to 0 bytes: ${p}`);
                        break;
                    } catch (trErr) {
                        console.warn(`[CLEAR CONTENT] Could not delete/truncate ${p}:`, trErr.message);
                    }
                }
            }
        }

        // 2. Deselect file first
        try { file.deselect(); } catch (_) {}
        if (torrent.deselect && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
            try { torrent.deselect(file._startPiece, file._endPiece, false); } catch (_) {}
        }

        // 3. Mark pieces unverified in WebTorrent without leaving null pieces in torrent.pieces
        if (torrent.pieces && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
            for (let p = file._startPiece; p <= file._endPiece; p++) {
                try {
                    if (typeof torrent._markUnverified === 'function') {
                        torrent._markUnverified(p);
                    } else {
                        if (torrent.bitfield) torrent.bitfield.set(p, false);
                        const len = (p === torrent.pieces.length - 1) ? torrent.lastPieceLength : torrent.pieceLength;
                        torrent.pieces[p] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
                    }
                } catch (err) {
                    if (torrent.bitfield) {
                        try { torrent.bitfield.set(p, false); } catch (_) {}
                    }
                    const len = (p === torrent.pieces.length - 1) ? torrent.lastPieceLength : torrent.pieceLength;
                    torrent.pieces[p] = PieceClass ? new PieceClass(len) : { length: len, missing: len };
                }
            }
        }

        // 4. Deselect again (in case _markUnverified marked it selected)
        try { file.deselect(); } catch (_) {}
        if (torrent.deselect && typeof file._startPiece === 'number' && typeof file._endPiece === 'number') {
            try { torrent.deselect(file._startPiece, file._endPiece, false); } catch (_) {}
        }

        // 5. Ensure overall piece integrity
        ensureTorrentPiecesIntegrity(torrent);

        // 6. Reset progress and downloaded counters
        file.downloaded = 0;
        file.progress = 0;
        file.done = false;

        // 7. Update metadata tracking
        if (meta && meta.selectedFiles) {
            meta.selectedFiles.delete(fileIndex);
        }

        return { success: true, fileIndex, deletedOnDisk };
    } catch (err) {
        console.error(`[CLEAR CONTENT ERROR] File ${fileIndex}:`, err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Initializes WebTorrent client and restores saved streams from disk.
 */
async function initTorrentEngine() {
    const { default: WebTorrent } = await import('webtorrent');
    try {
        const { default: Piece } = await import('torrent-piece');
        PieceClass = Piece;
    } catch (e) {
        console.warn('[WARN] Could not import torrent-piece:', e.message);
    }

    client = new WebTorrent();

    await loadActiveStreamsFromDisk(activeTorrents, client, STREAMS_FILE_PATH, (torrent, item, selectedFiles) => {
        ensureTorrentPiecesIntegrity(torrent);
        if (selectedFiles.size > 0 && torrent.files) {
            torrent.files.forEach((f, idx) => {
                if (selectedFiles.has(idx)) {
                    f.select();
                } else {
                    f.deselect();
                }
            });
        }
        if (item.paused) {
            torrent.pause();
        }
    });

    return client;
}

function getClient() {
    return client;
}

function getActiveTorrents() {
    return activeTorrents;
}

function saveStreams() {
    saveActiveStreamsToDisk(activeTorrents, client, STREAMS_FILE_PATH);
}

module.exports = {
    initTorrentEngine,
    getClient,
    getActiveTorrents,
    saveStreams,
    ensureTorrentPiecesIntegrity,
    formatFilesResponse,
    clearSingleFileContent
};
