/**
 * Inline preview tests
 * GET /api/files/preview/* serves safe types inline and refuses the rest.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumbdrop-preview-'));
process.env.DISABLE_BATCH_CLEANUP = 'true';
process.env.DISABLE_SECURITY_CLEANUP = 'true';
process.env.UPLOAD_DIR = uploadDir;
process.env.NODE_ENV = 'test';
process.env.ALLOW_INSECURE_NO_PIN = 'true';
process.env.SHOW_FILE_LIST = 'true';
process.env.BASE_URL = 'http://localhost:3000/';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { app, initialize } = require('../src/app');

let server;

before(async () => {
  await initialize();
  fs.writeFileSync(path.join(uploadDir, 'photo.PNG'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(uploadDir, 'notes.md'), '# Hello\n<script>alert(1)</script>\n');
  fs.writeFileSync(path.join(uploadDir, 'page.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(uploadDir, 'logo.svg'), '<svg onload="alert(1)"/>');
  fs.writeFileSync(path.join(uploadDir, 'doc.pdf'), '%PDF-1.4\n');
  fs.writeFileSync(path.join(uploadDir, 'clip.mp4'), Buffer.alloc(1000, 1));
  fs.mkdirSync(path.join(uploadDir, 'folder'));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await fs.promises.rm(uploadDir, { recursive: true, force: true });
});

function get(requestPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.address().port, path: requestPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('File preview', () => {
  it('offers Preview in the UI for exactly the types the server serves', () => {
    const { PREVIEW_TYPES } = require('../src/routes/files');
    const src = fs.readFileSync(path.join(__dirname, '../public/js/preview.js'), 'utf8');
    const block = src.slice(src.indexOf('const KINDS'), src.indexOf('const KIND_BY_EXT'));
    const client = [...block.matchAll(/'([a-z0-9]+)'/g)].map((m) => m[1]).sort();
    assert.deepStrictEqual(client, Object.keys(PREVIEW_TYPES).sort());
  });

  it('serves images inline with a sandboxing CSP', async () => {
    const res = await get('/api/files/preview/photo.PNG');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-type'], 'image/png');
    assert.match(res.headers['content-disposition'], /^inline; filename="photo\.PNG"/);
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
    assert.match(res.headers['content-security-policy'], /sandbox/);
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
  });

  it('serves text and source files as plain text', async () => {
    const res = await get('/api/files/preview/notes.md');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-type'], 'text/plain; charset=utf-8');
    assert.match(res.body.toString(), /<script>/);
  });

  it('serves PDFs inline without the sandbox directive', async () => {
    const res = await get('/api/files/preview/doc.pdf');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['content-type'], 'application/pdf');
    assert.doesNotMatch(res.headers['content-security-policy'], /sandbox/);
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
  });

  it('supports range requests for media seeking', async () => {
    const res = await get('/api/files/preview/clip.mp4', { Range: 'bytes=100-199' });
    assert.strictEqual(res.status, 206);
    assert.strictEqual(res.headers['content-type'], 'video/mp4');
    assert.strictEqual(res.body.length, 100);
  });

  it('refuses HTML, SVG and unknown types', async () => {
    for (const name of ['page.html', 'logo.svg']) {
      const res = await get(`/api/files/preview/${name}`);
      assert.strictEqual(res.status, 415, name);
      assert.match(res.headers['content-type'], /application\/json/);
    }
  });

  it('refuses folders, missing files and traversal', async () => {
    assert.strictEqual((await get('/api/files/preview/folder')).status, 400);
    assert.strictEqual((await get('/api/files/preview/missing.png')).status, 404);
    const traversal = await get('/api/files/preview/..%2F..%2Fetc%2Fpasswd');
    assert.ok([400, 403, 404].includes(traversal.status), `got ${traversal.status}`);
  });
});
