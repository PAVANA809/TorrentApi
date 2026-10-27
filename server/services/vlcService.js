/**
 * @file vlcService.js
 * @description VLC Media Player path discovery and local process launcher.
 * 
 * Functions:
 * - getVlcPath(): Detects installed VLC binary from environment, standard paths, or Windows registry.
 * - launchVlc(streamUrl): Launches VLC with the specified stream URL in the background.
 */

const fs = require('fs');
const { exec } = require('child_process');

function getVlcPath() {
    return new Promise((resolve) => {
        const configuredPath = process.env.VLC_PATH;
        if (configuredPath) {
            return resolve(configuredPath);
        }

        const commonPaths = process.platform === 'win32' ? [
            'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
            'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe'
        ] : [
            '/usr/bin/vlc',
            '/usr/bin/cvlc',
            '/bin/vlc',
            '/bin/cvlc'
        ];

        for (const p of commonPaths) {
            if (fs.existsSync(p)) {
                return resolve(p);
            }
        }

        if (process.platform === 'win32') {
            exec('reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\vlc.exe" /ve', (err, stdout) => {
                if (!err && stdout) {
                    const match = stdout.match(/REG_SZ\s+(.+)/);
                    if (match && match[1]) {
                        const registryPath = match[1].trim();
                        if (fs.existsSync(registryPath)) {
                            return resolve(registryPath);
                        }
                    }
                }
                resolve('vlc');
            });
        } else {
            resolve('cvlc');
        }
    });
}

async function launchVlc(streamUrl) {
    const vlcPath = await getVlcPath();
    console.log(`[VLC Launcher] Spawning VLC from path: ${vlcPath} with URL: ${streamUrl}`);
    const command = `"${vlcPath}" "${streamUrl}"`;
    return new Promise((resolve, reject) => {
        exec(command, (err) => {
            if (err) {
                console.error('[VLC Launcher Error]', err.message);
            }
        });
        resolve({ vlcPath, streamUrl });
    });
}

module.exports = {
    getVlcPath,
    launchVlc
};
