'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jsonwebtoken = require('jsonwebtoken');

const CLI = path.join(__dirname, '..', 'index.js');
const pkg = require('../package.json');

function run(args, env = {}) {
    return spawnSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        timeout: 10_000,
        env: { ...process.env, ...env },
    });
}

function withTempDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwtg-test-'));
    try {
        return fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('--help and -h print usage and exit 0', () => {
    for (const flag of ['--help', '-h']) {
        const res = run([flag]);
        assert.equal(res.status, 0);
        assert.match(res.stdout, /^Usage: jwtg \[secret\] \[payload\.json\]/);
        assert.equal(res.stderr, '');
    }
});

test('iat from the payload is signed, and never added on its own', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'payload.json');
        for (const payload of [{ sub: '42', iat: 1700000000 }, { sub: '42' }]) {
            fs.writeFileSync(file, JSON.stringify(payload));
            assert.deepEqual(jsonwebtoken.decode(run(['key', file]).stdout.trim()), payload);
        }
    });
});

test('--version and -v print package version and exit 0', () => {
    for (const flag of ['--version', '-v']) {
        const res = run([flag]);
        assert.equal(res.status, 0);
        assert.equal(res.stdout.trim(), pkg.version);
        assert.equal(res.stderr, '');
    }
});

test('no arguments signs {} with stubJWT and prints only the token on stdout', () => {
    const res = run([]);
    assert.equal(res.status, 0);
    const token = res.stdout.trim();
    assert.equal(res.stdout, `${token}\n`);
    assert.deepEqual(jsonwebtoken.verify(token, 'stubJWT', { algorithms: ['HS256'] }), {});
    assert.equal(jsonwebtoken.decode(token, { complete: true }).header.alg, 'HS256');
    assert.match(res.stderr, /JSON: \{\}/);
    assert.match(res.stderr, /Secret: stubJWT \(default\)/);
});

test('empty secret falls back to stubJWT', () => {
    const res = run(['']);
    assert.equal(res.status, 0);
    const token = res.stdout.trim();
    assert.deepEqual(jsonwebtoken.verify(token, 'stubJWT', { algorithms: ['HS256'] }), {});
});

test('signs a payload file and keeps details off stdout', () => {
    withTempDir((dir) => {
        const payload = { sub: '42', role: 'admin' };
        const file = path.join(dir, 'payload.json');
        fs.writeFileSync(file, JSON.stringify(payload));
        const res = run(['minha-chave', file]);
        assert.equal(res.status, 0);
        const token = res.stdout.trim();
        assert.equal(res.stdout, `${token}\n`);
        assert.deepEqual(jsonwebtoken.verify(token, 'minha-chave', { algorithms: ['HS256'] }), payload);
        assert.equal(jsonwebtoken.verify(token, 'minha-chave').iat, undefined);
        assert.match(res.stderr, /JSON: \{ sub: '42', role: 'admin' \}/);
        // O segredo não pode vazar para o stderr (logs de CI capturam os dois fluxos).
        assert.match(res.stderr, /Secret: <redacted>/);
        assert.doesNotMatch(res.stderr, /minha-chave/);
    });
});

test('accepts .JSON extension', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'payload.JSON');
        fs.writeFileSync(file, '{"a":1}');
        const res = run(['k', file]);
        assert.equal(res.status, 0);
        assert.deepEqual(jsonwebtoken.verify(res.stdout.trim(), 'k'), { a: 1 });
    });
});

test('accepts a UTF-8 BOM in the payload file', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'bom.json');
        fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"ok":true}')]));
        const res = run(['k', file]);
        assert.equal(res.status, 0);
        assert.deepEqual(jsonwebtoken.verify(res.stdout.trim(), 'k'), { ok: true });
    });
});

test('accepts a UTF-16LE payload file (PowerShell Out-File default)', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'payload.json');
    fs.writeFileSync(file, Buffer.from('\uFEFF{"ok":true}', 'utf16le'));
    const res = run(['k', file]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(jsonwebtoken.verify(res.stdout.trim(), 'k'), { ok: true });
  });
});

test('accepts UTF-16BE on stdin', () => {
  const input = Buffer.concat([
    Buffer.from([0xFE, 0xFF]),
    Buffer.from('{"sub":"42"}', 'utf16le').swap16(),
  ]);
  const res = spawnSync(process.execPath, [CLI, 'k', '-'], {
    encoding: 'utf8',
    timeout: 10_000,
    input,
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(jsonwebtoken.verify(res.stdout.trim(), 'k'), { sub: '42' });
});

test('reports a missing path with exit 1', () => {
    const res = run(['k', path.join(os.tmpdir(), 'jwtg-does-not-exist.json')]);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^File not found\.\nPath: /);
});

test('reports a directory with exit 1', () => {
    withTempDir((dir) => {
        const res = run(['k', dir]);
        assert.equal(res.status, 1);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, /^This is a folder; pass a \.json file\.\nPath: /);
    });
});

test('reports a non-.json extension with exit 1', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'payload.txt');
        fs.writeFileSync(file, '{"a":1}');
        const res = run(['k', file]);
        assert.equal(res.status, 1);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, /^The payload must be a \.json file\.\nPath: /);
    });
});

test('reports invalid JSON with exit 1', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'broken.json');
        fs.writeFileSync(file, '{not json');
        const res = run(['k', file]);
        assert.equal(res.status, 1);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, /^Invalid JSON: /);
    });
});

test('reports a non-object JSON payload with exit 1 and no stack trace', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'array.json');
        fs.writeFileSync(file, '[1,2]');
        const res = run(['k', file]);
        assert.equal(res.status, 1);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, /^Could not sign the token: /);
        assert.doesNotMatch(res.stderr, /^\s+at /m);
    });
});

test('- reads the payload from stdin', () => {
    const res = spawnSync(process.execPath, [CLI, 'minha-chave', '-'], {
        encoding: 'utf8',
        timeout: 10_000,
        input: '\uFEFF{"sub":"42","role":"admin"}',
    });
    assert.equal(res.status, 0);
    const token = res.stdout.trim();
    assert.deepEqual(jsonwebtoken.verify(token, 'minha-chave', { algorithms: ['HS256'] }), { sub: '42', role: 'admin' });
});

test('- with invalid JSON on stdin exits 1 and prints no token', () => {
    const res = spawnSync(process.execPath, [CLI, 'k', '-'], { encoding: 'utf8', timeout: 10_000, input: '{oops' });
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /Invalid JSON/);
    assert.match(res.stderr, /Path: stdin/);
});

test('--exp sets the claim relative to now, in any position, and replaces the one in the payload', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'payload.json');
        fs.writeFileSync(file, JSON.stringify({ sub: '42', exp: 1 }));
        for (const args of [['key', file, '--exp', '15m'], ['--exp=15m', 'key', file], ['key', '--exp', '15m', file]]) {
            const before = Math.floor(Date.now() / 1000);
            const res = run(args);
            assert.equal(res.status, 0, res.stderr);
            const payload = jsonwebtoken.verify(res.stdout.trim(), 'key');
            assert.equal(payload.sub, '42');
            assert.ok(payload.exp >= before + 900 && payload.exp <= before + 910, String(payload.exp));
        }
    });
});

test('--exp with a negative time signs an already expired token', () => {
    const token = run(['key', '--exp', '-1h']).stdout.trim();
    assert.throws(() => jsonwebtoken.verify(token, 'key'), { name: 'TokenExpiredError' });
});

test('without --exp the payload is signed untouched', () => {
    assert.deepEqual(jsonwebtoken.verify(run(['key']).stdout.trim(), 'key'), {});
});

test('--exp without a valid time exits 1 instead of signing', () => {
    for (const args of [['key', '--exp'], ['key', '--exp', '15'], ['key', '--exp=soon'], ['key', '--exp=']]) {
        const res = run(args);
        assert.equal(res.status, 1);
        assert.equal(res.stdout, '');
        assert.match(res.stderr, /--exp needs a time like/);
    }
});

test('--help still wins over a broken --exp, and --exp twice is refused', () => {
    const help = run(['--help', '--exp']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^Usage: jwtg/);

    const twice = run(['key', '--exp', '1h', '--exp', '2h']);
    assert.equal(twice.status, 1);
    assert.equal(twice.stdout, '');
    assert.match(twice.stderr, /--exp was given more than once/);
});
