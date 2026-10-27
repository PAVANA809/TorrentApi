/**
 * @file storageService.js
 * @description Persists active streams and piece selections to disk (active_streams.json).
 * 
 * Functions:
 * - saveActiveStreamsToDisk(activeTorrents, client, filePath): Serializes active torrents to JSON.
 * - loadActiveStreamsFromDisk(activeTorrents, client, filePath, onTorrentReady): Restores streams on boot.
 */

const fs = require('fs');

function saveActiveStreamsToDisk(activeTorrents, client, filePath) {
    try {
        const data = [];
        for (const [infoHash, meta] of activeTorrents.entries()) {
            const torrent = client ? client.get(infoHash) : null;
            data.push({
                infoHash: infoHash,
                magnet: meta.magnet,
                addedAt: meta.addedAt,
                paused: torrent ? torrent.paused : false,
                selectedFiles: Array.from(meta.selectedFiles || [])
            });
        }
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
        console.log(`[INFO] Saved ${data.length} active streams to disk.`);
    } catch (err) {
        console.error('[ERROR] Failed to save active streams:', err.message);
    }
}

async function loadActiveStreamsFromDisk(activeTorrents, client, filePath, onTorrentReady) {
    try {
        if (!fs.existsSync(filePath)) return;

        const raw = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(raw);
        console.log(`[INFO] Found ${data.length} persisted streams. Restoring...`);

        for (const item of data) {
            try {
                console.log(`[INFO] Restoring torrent: ${item.infoHash}`);
                const torrent = client.add(item.magnet, { deselect: true });
                const selectedFiles = new Set(item.selectedFiles || []);

                activeTorrents.set(item.infoHash, {
                    addedAt: item.addedAt || Date.now(),
                    magnet: item.magnet,
                    selectedFiles: selectedFiles
                });

                torrent.on('ready', () => {
                    if (typeof onTorrentReady === 'function') {
                        onTorrentReady(torrent, item, selectedFiles);
                    }
                });
            } catch (addErr) {
                console.error(`[ERROR] Failed to restore torrent ${item.infoHash}:`, addErr.message);
            }
        }
    } catch (err) {
        console.error('[ERROR] Failed to load active streams:', err.message);
    }
}

module.exports = {
    saveActiveStreamsToDisk,
    loadActiveStreamsFromDisk
};
