/**
 * @file subtitleService.js
 * @description Subtitle format conversion (SRT/ASS to WebVTT), FFprobe stream detection, and FFmpeg extraction.
 * 
 * Functions:
 * - convertToVTT(text, ext): Converts SRT or ASS text into valid WebVTT format.
 * - probeEmbeddedSubtitles(streamUrl): Discovers embedded subtitle tracks in a video file via ffprobe.
 * - spawnSubtitleStream(streamUrl, trackIndex): Spawns ffmpeg process to extract track as WebVTT stream.
 */

const { spawn } = require('child_process');
const { FFMPEG_PATH, FFPROBE_PATH } = require('../config');

/**
 * Converts SRT or ASS/SSA text into standard WebVTT format.
 */
function convertToVTT(text, ext) {
    if (!text) return 'WEBVTT\n\n';
    if (ext === '.vtt') return text;

    if (ext === '.srt') {
        let vtt = 'WEBVTT\n\n';
        const converted = text
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        const cues = converted.split(/\n\n+/);
        for (const cue of cues) {
            const lines = cue.trim().split('\n');
            if (lines.length === 0 || !lines[0]) continue;
            const startIdx = /^\d+$/.test(lines[0]) ? 1 : 0;
            const cuePart = lines.slice(startIdx).join('\n').trim();
            if (cuePart) vtt += cuePart + '\n\n';
        }
        return vtt;
    }

    if (ext === '.ass' || ext === '.ssa') {
        let vtt = 'WEBVTT\n\n';
        const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        let formatFields = [];
        for (const line of lines) {
            if (line.startsWith('Format:')) {
                formatFields = line.replace('Format:', '').split(',').map(f => f.trim());
            }
            if (line.startsWith('Dialogue:')) {
                const values = line.replace('Dialogue:', '').split(',');
                const startIdx = formatFields.indexOf('Start');
                const endIdx = formatFields.indexOf('End');
                const textIdx = formatFields.indexOf('Text');
                if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;

                const start = values[startIdx]?.trim();
                const end = values[endIdx]?.trim();
                const rawText = values.slice(textIdx).join(',').trim()
                    .replace(/\{[^}]*\}/g, '')
                    .replace(/\\N/g, '\n')
                    .replace(/\\n/g, '\n');

                if (!start || !end || !rawText) continue;

                function assToVttTime(t) {
                    const parts = t.split(':');
                    if (parts.length !== 3) return t;
                    const [h, m, s] = parts;
                    const [sec, cs] = s.split('.');
                    return `${h.padStart(2, '0')}:${m.padStart(2, '0')}:${sec.padStart(2, '0')}.${(cs || '00').padEnd(3, '0')}`;
                }

                vtt += `${assToVttTime(start)} --> ${assToVttTime(end)}\n${rawText}\n\n`;
            }
        }
        return vtt;
    }

    return 'WEBVTT\n\n' + text;
}

/**
 * Runs ffprobe on a video stream to discover embedded subtitle tracks.
 */
function probeEmbeddedSubtitles(streamUrl) {
    return new Promise((resolve, reject) => {
        const args = [
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_streams',
            '-select_streams', 's',
            '-i', streamUrl
        ];
        const proc = spawn(FFPROBE_PATH, args);
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', d => stdout += d);
        proc.stderr.on('data', d => stderr += d);
        proc.on('close', code => {
            if (stdout) {
                try {
                    const parsed = JSON.parse(stdout);
                    const tracks = (parsed.streams || []).map((s, i) => {
                        const lang = s.tags?.language || s.tags?.LANGUAGE || null;
                        const title = s.tags?.title || s.tags?.TITLE || null;
                        const codec = s.codec_name || 'unknown';
                        const label = [title, lang ? `[${lang}]` : null].filter(Boolean).join(' ') || `Track ${s.index}`;
                        return {
                            trackIndex: i,
                            streamIndex: s.index,
                            label,
                            lang,
                            title,
                            codec
                        };
                    });
                    resolve(tracks);
                } catch (e) {
                    reject(new Error('ffprobe JSON parse error'));
                }
            } else {
                reject(new Error(`ffprobe exited (${code}): ${stderr.slice(0, 200)}`));
            }
        });
        proc.on('error', err => reject(new Error('ffprobe execution failed: ' + err.message)));
        setTimeout(() => {
            proc.kill();
            reject(new Error('ffprobe timeout'));
        }, 30000);
    });
}

/**
 * Spawns an ffmpeg child process to transcode an embedded subtitle track to WebVTT on stdout.
 */
function spawnSubtitleStream(streamUrl, trackIndex) {
    const args = [
        '-v', 'error',
        '-i', streamUrl,
        '-map', `0:s:${trackIndex}`,
        '-f', 'webvtt',
        'pipe:1'
    ];
    return spawn(FFMPEG_PATH, args);
}

module.exports = {
    convertToVTT,
    probeEmbeddedSubtitles,
    spawnSubtitleStream
};
