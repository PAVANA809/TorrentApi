/**
 * @file config.js
 * @description Centralized server configuration, paths, constants, and MIME/extension helpers.
 * 
 * Exports:
 * - PORT: Listening port (default 3000)
 * - STREAMS_FILE_PATH: Absolute path to active_streams.json
 * - FFMPEG_PATH: Path to bundled or system ffmpeg binary
 * - FFPROBE_PATH: Path to bundled or system ffprobe binary
 * - REALISTIC_USER_AGENT: Desktop Chrome User-Agent header for scrapers
 * - VIDEO_EXTS, IMAGE_EXTS, SUBTITLE_EXTS: Supported file extension arrays
 * - MIME_TYPES: Mapping of file extensions to MIME types
 * - getExt(filename): Returns lowercase file extension with dot
 * - isVideo(filename): Checks if file is a video
 * - isImage(filename): Checks if file is an image
 * - isSubtitle(filename): Checks if file is a subtitle
 * - getMimeType(filename): Returns proper MIME type string
 */

const path = require('path');
require('dotenv').config();

const PORT = process.env.PORT || 3000;
const STREAMS_FILE_PATH = path.join(__dirname, '..', 'active_streams.json');

// Resolve bundled FFmpeg/FFprobe binary paths
let FFMPEG_PATH = 'ffmpeg';
let FFPROBE_PATH = 'ffprobe';
try {
    FFMPEG_PATH = require('ffmpeg-static');
    console.log(`[INFO] Using bundled ffmpeg: ${FFMPEG_PATH}`);
} catch {
    console.warn('[WARN] ffmpeg-static not found, falling back to system ffmpeg');
}
try {
    FFPROBE_PATH = require('@ffprobe-installer/ffprobe').path;
    console.log(`[INFO] Using bundled ffprobe: ${FFPROBE_PATH}`);
} catch {
    console.warn('[WARN] @ffprobe-installer not found, falling back to system ffprobe');
}

const REALISTIC_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';

const VIDEO_EXTS = ['.mp4', '.mkv', '.avi', '.mov', '.webm', '.flv', '.wmv', '.m4v', '.mpeg', '.mpg'];
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'];
const SUBTITLE_EXTS = ['.srt', '.vtt', '.ass', '.ssa', '.sub'];

const MIME_TYPES = {
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.flv': 'video/x-flv',
    '.wmv': 'video/x-ms-wmv',
    '.m4v': 'video/mp4',
    '.mpeg': 'video/mpeg',
    '.mpg': 'video/mpeg',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml'
};

function getExt(filename) {
    if (!filename) return '';
    const idx = filename.lastIndexOf('.');
    return idx === -1 ? '' : filename.slice(idx).toLowerCase();
}

function isVideo(filename) {
    return VIDEO_EXTS.includes(getExt(filename));
}

function isImage(filename) {
    return IMAGE_EXTS.includes(getExt(filename));
}

function isSubtitle(filename) {
    return SUBTITLE_EXTS.includes(getExt(filename));
}

function getMimeType(filename) {
    const ext = getExt(filename);
    return MIME_TYPES[ext] || 'application/octet-stream';
}

module.exports = {
    PORT,
    STREAMS_FILE_PATH,
    FFMPEG_PATH,
    FFPROBE_PATH,
    REALISTIC_USER_AGENT,
    VIDEO_EXTS,
    IMAGE_EXTS,
    SUBTITLE_EXTS,
    MIME_TYPES,
    getExt,
    isVideo,
    isImage,
    isSubtitle,
    getMimeType
};
