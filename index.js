#!/usr/bin/env node

const USAGE = `Usage: jwtg [secret] [payload.json] [--exp <time>]

Signs the JSON payload (default {}) with HS256 and copies the token to the clipboard.
  secret         signing key (default: stubJWT)
  payload.json   path to a .json file with the payload, or - to read it from stdin

Options:
  --exp <time>   set the exp claim to now + time: 90s, 15m, 2h, 7d (-1h signs an expired token)
  -h, --help     show this help
  -v, --version  show the version
  -d, --decode   inspect a JWT without verifying its signature (token "-" reads stdin)`;

/**
 * Payload bytes -> JSON text. A BOM picks the decoding: editors on Windows
 * save JSON as UTF-8 with BOM, and PowerShell 5.1 Out-File defaults to
 * UTF-16LE with BOM. Without a BOM the payload is UTF-8.
 */
function decodePayload(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return bytes.subarray(2).toString('utf16le');
  if (bytes[0] === 0xFE && bytes[1] === 0xFF && bytes.length % 2 === 0) {
    return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le');
  }
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    return bytes.subarray(3).toString('utf8');
  }
  return bytes.toString('utf8');
}

/** Payload bytes -> payload, or undefined after reporting the error (sets exit code 1). */
function parsePayload(bytes, source) {
  const raw = decodePayload(bytes);
    try {
        return JSON.parse(raw);
    } catch (error) {
        console.error('Invalid JSON:', error.message);
        console.error('Path:', source);
        process.exitCode = 1;
        return undefined;
    }
}

const SECONDS = { s: 1, m: 60, h: 3600, d: 86400 };

/** Takes --exp <time> (or --exp=<time>) out of args, in any position; returns the offset in seconds. */
function takeExp(args) {
    const at = args.findIndex((arg) => arg === '--exp' || arg.startsWith('--exp='));
    if (at === -1) return undefined;
    const inline = args[at].startsWith('--exp=');
    const [flag, next] = args.splice(at, inline ? 1 : 2);
    const value = inline ? flag.slice('--exp='.length) : next;
    const match = /^(-?\d+)([smhd])$/.exec(value ?? '');
    if (args.some((arg) => arg === '--exp' || arg.startsWith('--exp='))) throw new Error('--exp was given more than once');
    if (!match) throw new Error(`--exp needs a time like 90s, 15m, 2h or 7d, got: ${value || '(nothing)'}`);
    return Number(match[1]) * SECONDS[match[2]];
}

(async () => {
    const args = process.argv.slice(2);
    // Without this, `jwtg --help` silently signed a token with "--help" as the secret
    if (args[0] === '-h' || args[0] === '--help') {
        console.log(USAGE);
        return;
    }
    if (args[0] === '-v' || args[0] === '--version') {
        console.log(require('./package.json').version);
        return;
    }
    if (args[0] === '-d' || args[0] === '--decode') {
        let token = args[1];
        if (!token) {
            console.error(`Missing token: pass a JWT after ${args[0]}.`);
            console.error(USAGE);
            process.exitCode = 1;
            return;
        }
        if (token === '-') {
            try {
                token = require('fs').readFileSync(0, 'utf8').trim();
            } catch (error) {
                console.error('Could not read stdin:', error.message);
                process.exitCode = 1;
                return;
            }
        }
        try {
            const { inspectToken } = require('./lib/decode');
            const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
            console.log(inspectToken(token, { color }));
        } catch (error) {
            console.error(error.message);
            process.exitCode = 1;
        }
        return;
    }

    let expiresIn;
    try {
        expiresIn = takeExp(args);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
        return;
    }
    let [secretKey, path] = args;

    let json = {};

    // `-` reads the payload from stdin so `cat x.json | jwtg key -` and heredocs work without a temp file
    if (path === '-') {
        let raw = '';
        try {
            raw = require('fs').readFileSync(0);
        } catch (error) {
            console.error('Could not read stdin:', error.message);
            process.exitCode = 1;
            return;
        }
        json = parsePayload(raw, 'stdin');
        if (json === undefined) return;
    } else if (path) {
        const fs = require('fs');
        const pathLib = require('path');
        path = pathLib.resolve(path);

        // One message per cause: "check your path" for every case hid whether the file was missing or just not .json
        let problem = null;
        if (!fs.existsSync(path)) problem = 'File not found.';
        else if (fs.statSync(path).isDirectory()) problem = 'This is a folder; pass a .json file.';
        else if (pathLib.extname(path).toLowerCase() !== '.json') problem = 'The payload must be a .json file.';
        if (problem) {
            console.error(problem);
            console.error('Path:', path);
            process.exitCode = 1;
            return;
        }
        let raw;
        try {
            raw = fs.readFileSync(path);
        } catch (error) {
            console.error('Could not read the file:', error.message);
            console.error('Path:', path);
            process.exitCode = 1;
            return;
        }
        json = parsePayload(raw, path);
        if (json === undefined) return;
    }

    // Arrays and primitives go on unchanged: jsonwebtoken rejects them with its own message.
    if (expiresIn !== undefined && json && typeof json === 'object' && !Array.isArray(json)) {
        json.exp = Math.floor(Date.now() / 1000) + expiresIn;
    }

    let token;
    try {
        const jsonwebtoken = require('jsonwebtoken');
        token = jsonwebtoken.sign(json, secretKey || 'stubJWT', {
            // jsonwebtoken adds iat by itself, and with noTimestamp it deletes the one from the payload too
            noTimestamp: !json?.iat
        });
    } catch (error) {
        // e.g. the JSON file holds an array, null or a primitive instead of an object
        console.error('Could not sign the token:', error.message);
        process.exitCode = 1;
        return;
    }

    // stdout carries only the token so `TOKEN=$(jwtg ...)` and pipes get a usable value; details go to stderr.
    console.log(token);

    console.error('JSON:', json);
    // Nunca ecoar o segredo: stderr costuma ir para log/CI (AGENTS.md: "Never log it").
    console.error('Secret:', secretKey ? '<redacted>' : 'stubJWT (default)');

    try {
        // clipboardy >= 5 is ESM-only, so it must be loaded with import()
        const { default: clipboardy } = await import('clipboardy');
        await clipboardy.write(token);
    } catch (error) {
        console.error('Could not copy to the clipboard:', error.message.split('\n')[0]);
    }
})();

