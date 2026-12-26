'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const jsonwebtoken = require('jsonwebtoken');
const { inspectToken } = require('../lib/decode');

const CLI = path.join(__dirname, '..', 'index.js');

function run(args, env = {}, input) {
    return spawnSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        timeout: 10_000,
        env: { ...process.env, NO_COLOR: '1', ...env },
        input,
    });
}

function makeToken(header, payload) {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode(header)}.${encode(payload)}.c2ln`;
}

test('--decode prints header, payload and claims without verifying the signature', () => {
    const token = jsonwebtoken.sign({ sub: '42', role: 'admin' }, 'k', { noTimestamp: true });
    const res = run(['--decode', token]);
    assert.equal(res.status, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /^Header\n\{\n  "alg": "HS256",\n  "typ": "JWT"\n\}/);
    assert.match(res.stdout, /Payload\n\{\n  "sub": "42",\n  "role": "admin"\n\}/);
    assert.match(res.stdout, /Claims\n  no exp, nbf or iat claims/);
    assert.match(res.stdout, /Status: NO TIME CLAIMS\nSignature NOT verified \(inspection only\)\.\n$/);
    assert.doesNotMatch(res.stdout, /\x1b\[/);
});

test('times keep the smaller unit, and an iat ahead of this clock is not "ago"', () => {
    const now = 1_700_000_000;
    const line = (name, offset) => {
        const token = makeToken({ alg: 'HS256' }, { [name]: now + offset });
        return inspectToken(token, { now: now * 1000 }).split('\n').find((text) => text.startsWith(`  ${name}`)).replace(/^.*Z /, '');
    };
    assert.equal(line('exp', 90 * 60), '(in 1h 30m)');
    assert.equal(line('exp', 3600), '(in 1h)');
    assert.equal(line('exp', 3599), '(in 1h)');
    assert.equal(line('exp', 36 * 3600), '(in 1d 12h)');
    assert.equal(line('exp', -30 * 86400), '(expired 30d ago)');
    assert.equal(line('exp', 86399), '(in 1d)');
    assert.equal(line('iat', 3600), '(issued 1h from now, check the clocks)');
    assert.equal(line('iat', -60), '(issued 1m ago)');
});

test('-d is an alias and reports VALID for a token with future exp', () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: '42', exp });
    const res = run(['-d', token]);
    assert.equal(res.status, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /  exp  \d{4}-\d{2}-\d{2}T.* \(in 1h\)/);
    assert.match(res.stdout, /Status: VALID/);
});

test('reports EXPIRED when exp is in the past', () => {
    const exp = Math.floor(Date.now() / 1000) - 7200;
    const token = makeToken({ alg: 'HS256' }, { exp });
    const res = run(['--decode', token]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /\(expired 2h ago\)/);
    assert.match(res.stdout, /Status: EXPIRED/);
});

test('reports NOT YET VALID when nbf is in the future', () => {
    const nbf = Math.floor(Date.now() / 1000) + 3600;
    const token = makeToken({ alg: 'HS256' }, { nbf });
    const res = run(['--decode', token]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /\(not before, in 1h\)/);
    assert.match(res.stdout, /Status: NOT YET VALID/);
});

test('shows iat and handles non-numeric date claims', () => {
    const token = makeToken({ alg: 'HS256' }, { iat: 1700000000, exp: 'tomorrow' });
    const res = run(['--decode', token]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /  exp  ignored \(not a numeric date\)/);
    assert.match(res.stdout, /  iat  \d{4}-\d{2}-\d{2}T.* \(issued .* ago\)/);
    assert.match(res.stdout, /Status: NO TIME CLAIMS/);
});

test('--decode - reads the token from stdin', () => {
    const token = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: 'stdin' });
    const res = run(['--decode', '-'], {}, `  ${token}\n`);
    assert.equal(res.status, 0);
    assert.equal(res.stderr, '');
    assert.match(res.stdout, /"sub": "stdin"/);
});

test('--decode rejects malformed, empty and non-object tokens with exit 1', () => {
    const cases = [
        ['not-a-jwt', /^Invalid JWT: /],
        ['a.b.c', /^Invalid JWT: /],
        ['   ', /^Invalid JWT: token is empty\./],
        [`${Buffer.from('e30=').toString('base64url')}.${Buffer.from('[1,2]').toString('base64url')}.x`, /^Invalid JWT: /],
    ];
    for (const [token, pattern] of cases) {
        const res = run(['--decode', token]);
        assert.equal(res.status, 1, `token: ${token}`);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, pattern);
        assert.doesNotMatch(res.stderr, /^\s+at /m);
    }
});

test('--decode without a token exits 1 and prints usage', () => {
    const res = run(['--decode']);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^Missing token: pass a JWT after --decode\./);
    assert.match(res.stderr, /Usage: jwtg/);
});

test('inspectToken colors JSON and status when color is enabled', () => {
    const now = Date.parse('2024-01-01T00:00:00.000Z');
    const token = makeToken({ alg: 'HS256', typ: 'JWT' }, { sub: '42', admin: true, count: 3, exp: now / 1000 - 60 });
    const output = inspectToken(token, { color: true, now });
    assert.match(output, /\x1b\[1mHeader\x1b\[0m/);
    assert.match(output, /\x1b\[36m"alg":\x1b\[0m/);
    assert.match(output, /\x1b\[32m"HS256"\x1b\[0m/);
    assert.match(output, /\x1b\[35mtrue\x1b\[0m/);
    assert.match(output, /\x1b\[33m3\x1b\[0m/);
    assert.match(output, /Status:\x1b\[0m \x1b\[1m\x1b\[31mEXPIRED\x1b\[0m/);
});

test('inspectToken evaluates claims against the injected clock', () => {
    const token = makeToken({ alg: 'HS256' }, { nbf: 200, exp: 300 });
    const before = inspectToken(token, { now: 100 * 1000 });
    const during = inspectToken(token, { now: 250 * 1000 });
    const after = inspectToken(token, { now: 300 * 1000 });
    assert.match(before, /Status: NOT YET VALID/);
    assert.match(during, /Status: VALID/);
    assert.match(after, /Status: EXPIRED/);
});

test('a token signed with --exp reads back as VALID, and as EXPIRED with a negative time', () => {
    for (const [time, status] of [['2h', 'VALID'], ['-1h', 'EXPIRED']]) {
        const token = run(['k', '--exp', time]).stdout.trim();
        const res = run(['--decode', token]);
        assert.equal(res.status, 0, res.stderr);
        assert.match(res.stdout, new RegExp(`Status: ${status}\n`));
    }
});
