/**
 * @file utils.js
 * @description Common utility and helper functions for formatting, notifications, and DOM operations.
 * 
 * Functions:
 * - showToast(message, type): Renders animated notification toasts.
 * - escapeHtml(text): Escapes unsafe characters for HTML display.
 * - escapeId(str): Converts file or folder paths to valid HTML IDs.
 * - formatBytes(bytes): Converts numeric bytes to human-readable strings (e.g. 1.25 MB).
 * - parseSizeToBytes(sizeStr): Converts formatted size back to numeric bytes.
 * - scrollToPlayer(): Scrolls smooth to the video player container.
 */

function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = {
        info: 'ℹ️',
        success: '✅',
        error: '❌',
        warning: '⚠️'
    };
    
    toast.innerHTML = `
        <div class="toast-content">
            <span>${icons[type] || 'ℹ️'}</span>
            <span>${message}</span>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()">✕</button>
    `;
    
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 400);
    }, 4500);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function escapeId(str) {
    return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function parseSizeToBytes(sizeStr) {
    if (typeof sizeStr === 'number' && !Number.isNaN(sizeStr)) return sizeStr;
    if (!sizeStr) return 0;
    const clean = String(sizeStr).replace(/,/g, '').trim();
    const match = clean.match(/^([0-9.]+)\s*([A-Za-z]+)?$/);
    if (!match) return 0;
    const value = parseFloat(match[1]);
    if (Number.isNaN(value)) return 0;
    const unit = (match[2] || 'B').toUpperCase().charAt(0);
    const multipliers = {
        'B': 1,
        'K': 1024,
        'M': 1024 * 1024,
        'G': 1024 * 1024 * 1024,
        'T': 1024 * 1024 * 1024 * 1024
    };
    return value * (multipliers[unit] || 1);
}

function scrollToPlayer() {
    const playerCard = document.getElementById('playerCard');
    if (playerCard) {
        playerCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}
