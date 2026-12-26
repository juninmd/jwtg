'use strict';

const ANSI = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    cyan: '\x1b[36m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    magenta: '\x1b[35m',
    gray: '\x1b[90m',
};

/** Pretty JSON with syntax colors; only used for terminal output. */
function colorizeJson(text) {
    return text.replace(
        /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
        (match) => {
            if (match.startsWith('"')) {
                return match.endsWith(':')
                    ? `${ANSI.cyan}${match}${ANSI.reset}`
                    : `${ANSI.green}${match}${ANSI.reset}`;
            }
            if (match === 'true' || match === 'false' || match === 'null') {
                return `${ANSI.magenta}${match}${ANSI.reset}`;
            }
            return `${ANSI.yellow}${match}${ANSI.reset}`;
        }
    );
}

function formatJson(value, color) {
    const text = JSON.stringify(value, null, 2);
    return color ? colorizeJson(text) : text;
}

function formatDuration(ms) {
    const seconds = Math.max(0, Math.round(Math.abs(ms) / 1000));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    // The smaller unit stays while it matters: 90 minutes is "1h 30m", not "2h"
    const withRest = (value, unit, rest, restUnit) => (rest ? `${value}${unit} ${rest}${restUnit}` : `${value}${unit}`);
    if (minutes < 24 * 60) return withRest(Math.floor(minutes / 60), 'h', minutes % 60, 'm');
    const hours = Math.round(minutes / 60);
    if (hours < 7 * 24) return withRest(Math.floor(hours / 24), 'd', hours % 24, 'h');
    return `${Math.round(hours / 24)}d`;
}

function formatDate(seconds) {
    const date = new Date(seconds * 1000);
    if (Number.isNaN(date.getTime())) return `${seconds} (invalid date)`;
    return date.toISOString();
}

/** Returns a terminal report for a JWT without checking its signature. */
function inspectToken(token, { color = false, now = Date.now() } = {}) {
    if (typeof token !== 'string' || token.trim() === '') {
        throw new Error('Invalid JWT: token is empty.');
    }
    const jsonwebtoken = require('jsonwebtoken');
    const decoded = jsonwebtoken.decode(token, { complete: true });
    if (
        !decoded ||
        typeof decoded !== 'object' ||
        !decoded.header ||
        typeof decoded.header !== 'object' ||
        Array.isArray(decoded.header) ||
        !decoded.payload ||
        typeof decoded.payload !== 'object' ||
        Array.isArray(decoded.payload)
    ) {
        throw new Error('Invalid JWT: expected a token with JSON object header and payload.');
    }

    const { header, payload } = decoded;
    const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
    const nbf = typeof payload.nbf === 'number' && Number.isFinite(payload.nbf) ? payload.nbf : null;

    let status = 'NO TIME CLAIMS';
    let statusColor = ANSI.gray;
    if (exp !== null && exp * 1000 <= now) {
        status = 'EXPIRED';
        statusColor = ANSI.red;
    } else if (nbf !== null && nbf * 1000 > now) {
        status = 'NOT YET VALID';
        statusColor = ANSI.yellow;
    } else if (exp !== null || nbf !== null) {
        status = 'VALID';
        statusColor = ANSI.green;
    }

    const claimLines = [];
    for (const name of ['exp', 'nbf', 'iat']) {
        if (!(name in payload)) continue;
        const value = payload[name];
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            claimLines.push(`  ${name}  ignored (not a numeric date)`);
            continue;
        }
        let detail = '';
        if (name === 'exp') {
            const remaining = value * 1000 - now;
            detail = remaining > 0
                ? ` (in ${formatDuration(remaining)})`
                : ` (expired ${formatDuration(remaining)} ago)`;
        } else if (name === 'nbf') {
            const remaining = value * 1000 - now;
            detail = remaining > 0
                ? ` (not before, in ${formatDuration(remaining)})`
                : ` (active since ${formatDuration(remaining)} ago)`;
        } else {
            const ahead = value * 1000 - now;
            detail = ahead > 0
                ? ` (issued ${formatDuration(ahead)} from now, check the clocks)`
                : ` (issued ${formatDuration(ahead)} ago)`;
        }
        claimLines.push(`  ${name}  ${formatDate(value)}${detail}`);
    }
    if (claimLines.length === 0) claimLines.push('  no exp, nbf or iat claims');

    const title = (text) => (color ? `${ANSI.bold}${text}${ANSI.reset}` : text);
    const statusText = color ? `${ANSI.bold}${statusColor}${status}${ANSI.reset}` : status;
    const warning = color ? `${ANSI.gray}Signature NOT verified (inspection only).${ANSI.reset}` : 'Signature NOT verified (inspection only).';

    return [
        title('Header'),
        formatJson(header, color),
        '',
        title('Payload'),
        formatJson(payload, color),
        '',
        title('Claims'),
        ...claimLines,
        '',
        `${title('Status:')} ${statusText}`,
        warning,
    ].join('\n');
}

module.exports = { inspectToken };
