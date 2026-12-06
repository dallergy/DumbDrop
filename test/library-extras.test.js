/**
 * Library extras: inline previews and multi-item ZIP downloads.
 * Previews must stay sandboxed and type-allowlisted; ZIPs must refuse
 * traversal and include folder contents.
 */

process.env.DISABLE_BATCH_CLEANUP = 'true';
process.env.ALLOW_INSECURE_NO_PIN = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('fs').promises;
const path = require('path');

const { app, initialize, config } = require('../src/app');
const { previewContentType } = require('../src/routes/files');

let server;
let baseUrl;
const created = [];

async function put(relative, content) {
  const abs = path.join(config.uploadDir, relative);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
  created.push(relative.split('/')[0]);
}

before(async () => {
  await initialize();
  await put('extras-note.txt', 'hello preview world');
  await put(
    'extras-pic.svg',
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
  );
  await put('extras-page.html', '<script>alert(1)</script>');
  await put('extras-blob.bin', Buffer.from([0, 1, 2, 3]));
  await put('extras-dir/inner/a.txt', 'A');
  await put('extras-dir/b.txt', 'B');
  await put('extras-other/b.txt', 'other B');
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const name of new Set(created)) {
    await fs.rm(path.join(config.uploadDir, name), { recursive: true, force: true });
  }
});

describe('previewContentType', () => {
  it('maps media, PDFs and text, and refuses unknown types', () => {
    assert.strictEqual(previewContentType('a.JPG'), 'image/jpeg');
    assert.strictEqual(previewContentType('clip.mp4'), 'video/mp4');
    assert.strictEqual(previewContentType('doc.pdf'), 'application/pdf');
    assert.strictEqual(previewContentType('index.html'), 'text/plain; charset=utf-8');
    assert.strictEqual(previewContentType('tool.exe'), null);
    assert.strictEqual(previewContentType('README'), null);
  });
});

describe('GET /api/files/preview', () => {
  it('serves text inline as text/plain with a sandboxing CSP', async () => {
    const res = await fetch(`${baseUrl}/api/files/preview/extras-note.txt`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
    assert.match(res.headers.get('content-disposition'), /^inline;/);
    assert.match(res.headers.get('content-security-policy'), /sandbox/);
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(await res.text(), 'hello preview world');
  });

  it('serves HTML source as plain text, never as a page', async () => {
    const res = await fetch(`${baseUrl}/api/files/preview/extras-page.html`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
  });

  it('sandboxes SVG so embedded script cannot run', async () => {
    const res = await fetch(`${baseUrl}/api/files/preview/extras-pic.svg`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'image/svg+xml');
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'.*sandbox/);
  });

  it('supports byte ranges', async () => {
    const res = await fetch(`${baseUrl}/api/files/preview/extras-note.txt`, {
      headers: { Range: 'bytes=0-4' },
    });
    assert.strictEqual(res.status, 206);
    assert.strictEqual(await res.text(), 'hello');
  });

  it('refuses types it cannot show safely', async () => {
    const res = await fetch(`${baseUrl}/api/files/preview/extras-blob.bin`);
    assert.strictEqual(res.status, 415);
  });

  it('refuses folders, hidden paths and traversal', async () => {
    assert.strictEqual((await fetch(`${baseUrl}/api/files/preview/extras-dir`)).status, 400);
    assert.strictEqual(
      (await fetch(`${baseUrl}/api/files/preview/.metadata/anything.txt`)).status,
      404
    );
    assert.strictEqual(
      (await fetch(`${baseUrl}/api/files/preview/..%2F..%2Fetc%2Fpasswd`)).status,
      403
    );
  });
});

/**
 * Minimal reader for the stored/deflated ZIP central directory: entry names only.
 */
function zipEntryNames(buffer) {
  const names = [];
  for (let i = 0; i < buffer.length - 46; i += 1) {
    if (buffer.readUInt32LE(i) === 0x02014b50) {
      const nameLength = buffer.readUInt16LE(i + 28);
      const extraLength = buffer.readUInt16LE(i + 30);
      const commentLength = buffer.readUInt16LE(i + 32);
      names.push(buffer.subarray(i + 46, i + 46 + nameLength).toString('utf8'));
      i += 45 + nameLength + extraLength + commentLength;
    }
  }
  return names.sort();
}

describe('GET /api/files/zip', () => {
  it('bundles files and folder contents, renaming clashing basenames', async () => {
    const query = ['extras-note.txt', 'extras-dir', 'extras-other/b.txt', 'extras-dir/b.txt']
      .map((p) => `path=${encodeURIComponent(p)}`)
      .join('&');
    const res = await fetch(`${baseUrl}/api/files/zip?${query}`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'application/zip');
    assert.match(
      res.headers.get('content-disposition'),
      /attachment; filename="dumbdrop-\d{8}-\d{6}\.zip"/
    );
    const buffer = Buffer.from(await res.arrayBuffer());
    assert.strictEqual(buffer.readUInt32LE(0), 0x04034b50);
    assert.deepStrictEqual(zipEntryNames(buffer), [
      'b (2).txt',
      'b.txt',
      'extras-dir/',
      'extras-dir/b.txt',
      'extras-dir/inner/',
      'extras-dir/inner/a.txt',
      'extras-note.txt',
    ]);
  });

  it('names a single-folder archive after the folder', async () => {
    const res = await fetch(`${baseUrl}/api/files/zip?path=extras-dir`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /filename="extras-dir\.zip"/);
    await res.arrayBuffer();
  });

  it('rejects empty requests, missing items and traversal', async () => {
    assert.strictEqual((await fetch(`${baseUrl}/api/files/zip`)).status, 400);
    assert.strictEqual((await fetch(`${baseUrl}/api/files/zip?path=nope.txt`)).status, 404);
    assert.strictEqual(
      (await fetch(`${baseUrl}/api/files/zip?path=${encodeURIComponent('../etc')}`)).status,
      403
    );
    assert.strictEqual((await fetch(`${baseUrl}/api/files/zip?path=.metadata`)).status, 404);
  });
});
