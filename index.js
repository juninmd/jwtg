#!/usr/bin/env node

const USAGE = `Usage: jwtg [secret] [payload.json]

Signs the JSON payload (default {}) with HS256 and copies the token to the clipboard.
  secret         signing key (default: stubJWT)
  payload.json   path to a .json file with the payload, or - to read it from stdin

Options:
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

(async () => {
    let [_, _jwtg, secretKey, path] = process.argv;

    // Without this, `jwtg --help` silently signed a token with "--help" as the secret
    if (secretKey === '-h' || secretKey === '--help') {
        console.log(USAGE);
        return;
    }
    if (secretKey === '-v' || secretKey === '--version') {
        console.log(require('./package.json').version);
        return;
    }
    if (secretKey === '-d' || secretKey === '--decode') {
        let token = path;
        if (!token) {
            console.error(`Missing token: pass a JWT after ${secretKey}.`);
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

    let json = {};

    // `-` reads the payload from stdin so `cat x.json | jwtg key -` and heredocs work without a temp file
    if (path === '-') {
        let raw = '';
        try {
            raw = require('fs').readFileSync(0, 'utf8');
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

