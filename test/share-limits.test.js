/**
 * Share download limit tests
 * maxDownloads caps how many times a share link can be downloaded.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumbdrop-share-limits-'));
process.env.DISABLE_BATCH_CLEANUP = 'true';
process.env.DISABLE_SECURITY_CLEANUP = 'true';
process.env.UPLOAD_DIR = uploadDir;
process.env.NODE_ENV = 'test';
process.env.ALLOW_INSECURE_NO_PIN = 'true';
process.env.BASE_URL = 'http://localhost:3000/';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { app, initialize } = require('../src/app');
const { cleanupExpiredShares, readShares } = require('../src/routes/shares');

let server;

before(async () => {
  await initialize();
  fs.writeFileSync(path.join(uploadDir, 'once.txt'), 'one time only');
  fs.mkdirSync(path.join(uploadDir, 'folder'));
  fs.writeFileSync(path.join(uploadDir, 'folder', 'a.txt'), 'A');
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await fs.promises.rm(uploadDir, { recursive: true, force: true });
});

function request(method, requestPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.address().port,
        path: requestPath,
        method,
        headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = raw;
          if ((res.headers['content-type'] || '').includes('application/json')) {
            data = raw ? JSON.parse(raw) : {};
          }
          resolve({ status: res.statusCode, data });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function createShare(body) {
  const res = await request('POST', '/api/files/share', body);
  assert.strictEqual(res.status, 201, JSON.stringify(res.data));
  return res.data;
}

describe('Share download limits', () => {
  it('rejects invalid limits', async () => {
    for (const maxDownloads of [-1, 1.5, 1001, 'lots']) {
      const res = await request('POST', '/api/files/share', { path: 'once.txt', maxDownloads });
      assert.strictEqual(res.status, 400, `limit ${maxDownloads}`);
    }
  });

  it('defaults to unlimited', async () => {
    const share = await createShare({ path: 'once.txt' });
    assert.strictEqual(share.maxDownloads, null);
    assert.strictEqual(share.downloads, 0);
    for (let i = 0; i < 3; i++) {
      assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 200);
    }
  });

  it('stops a one-time link after the first download', async () => {
    const share = await createShare({ path: 'once.txt', maxDownloads: 1 });
    assert.strictEqual(share.maxDownloads, 1);

    const info = await request('GET', `/api/shares/${share.token}`);
    assert.strictEqual(info.data.downloadsLeft, 1);

    // HEAD and resumed ranges do not use up the link.
    assert.strictEqual((await request('HEAD', `/api/shares/${share.token}/download`)).status, 200);
    const resumed = await request('GET', `/api/shares/${share.token}/download`, null, {
      Range: 'bytes=4-',
    });
    assert.strictEqual(resumed.status, 206);

    const first = await request('GET', `/api/shares/${share.token}/download`);
    assert.strictEqual(first.status, 200);
    assert.strictEqual(first.data, 'one time only');

    const second = await request('GET', `/api/shares/${share.token}/download`);
    assert.strictEqual(second.status, 404);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}`)).status, 404);

    const list = await request('GET', '/api/files/shares/manage');
    const listed = list.data.shares.find((s) => s.token === share.token);
    assert.strictEqual(listed.downloads, 1);
    assert.strictEqual(listed.expired, true);

    await cleanupExpiredShares();
    assert.ok(!(share.token in (await readShares())), 'used-up shares are cleaned up');
  });

  it('counts files downloaded from a shared folder', async () => {
    const share = await createShare({ path: 'folder', maxDownloads: 2 });
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/file/a.txt`)).status, 200);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 200);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/file/a.txt`)).status, 404);
  });

  it('lets the owner raise the limit or reset the count', async () => {
    const share = await createShare({ path: 'once.txt', maxDownloads: 1 });
    await request('GET', `/api/shares/${share.token}/download`);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 404);

    const raised = await request('PATCH', `/api/files/shares/${share.token}`, { maxDownloads: 2 });
    assert.strictEqual(raised.status, 200);
    assert.strictEqual(raised.data.maxDownloads, 2);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 200);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 404);

    const reset = await request('PATCH', `/api/files/shares/${share.token}`, {
      resetDownloads: true,
    });
    assert.strictEqual(reset.data.downloads, 0);
    assert.strictEqual((await request('GET', `/api/shares/${share.token}/download`)).status, 200);

    const unlimited = await request('PATCH', `/api/files/shares/${share.token}`, {
      maxDownloads: null,
    });
    assert.strictEqual(unlimited.data.maxDownloads, null);

    const bad = await request('PATCH', `/api/files/shares/${share.token}`, { maxDownloads: 0.5 });
    assert.strictEqual(bad.status, 400);
  });

  it('counts concurrent downloads exactly once each', async () => {
    const share = await createShare({ path: 'once.txt', maxDownloads: 3 });
    const results = await Promise.all(
      Array.from({ length: 8 }, () => request('GET', `/api/shares/${share.token}/download`))
    );
    assert.strictEqual(results.filter((r) => r.status === 200).length, 3);
  });
});
