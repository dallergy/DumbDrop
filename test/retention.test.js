/**
 * File retention tests
 * FILE_RETENTION_DAYS deletes old uploads, their shares, and empty folders.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dumbdrop-retention-'));
process.env.DISABLE_BATCH_CLEANUP = 'true';
process.env.DISABLE_SECURITY_CLEANUP = 'true';
process.env.UPLOAD_DIR = uploadDir;
process.env.FILE_RETENTION_DAYS = '7';
process.env.NODE_ENV = 'test';
process.env.ALLOW_INSECURE_NO_PIN = 'true';
process.env.BASE_URL = 'http://localhost:3000/';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const { initialize, config } = require('../src/app');
const { applyRetention } = require('../src/utils/retention');
const { readShares, writeShares } = require('../src/routes/shares');

const DAY = 24 * 60 * 60 * 1000;

function writeAged(relative, ageDays) {
  const full = path.join(uploadDir, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'x');
  const when = new Date(Date.now() - ageDays * DAY);
  fs.utimesSync(full, when, when);
  return full;
}

before(async () => {
  await initialize();
});

after(async () => {
  await fs.promises.rm(uploadDir, { recursive: true, force: true });
});

describe('File retention', () => {
  it('reads FILE_RETENTION_DAYS into config', () => {
    assert.strictEqual(config.fileRetentionDays, 7);
  });

  it('deletes old files, keeps new ones, app data and partial uploads', async () => {
    const oldFile = writeAged('old.txt', 10);
    const nestedOld = writeAged('album/deep/old.jpg', 30);
    const fresh = writeAged('fresh.txt', 1);
    const partial = writeAged('big.iso.partial', 30);
    const metadata = writeAged('.metadata/state.json', 30);

    const deleted = await applyRetention();

    assert.deepStrictEqual(
      deleted.sort(),
      ['album/deep/old.jpg', 'old.txt'].map(path.normalize).sort()
    );
    assert.ok(!fs.existsSync(oldFile));
    assert.ok(!fs.existsSync(nestedOld));
    assert.ok(!fs.existsSync(path.join(uploadDir, 'album')), 'empty folders are removed');
    assert.ok(fs.existsSync(fresh));
    assert.ok(fs.existsSync(partial));
    assert.ok(fs.existsSync(metadata));
  });

  it('drops shares for deleted items and keeps the rest', async () => {
    writeAged('expiring.txt', 9);
    writeAged('keeper.txt', 2);
    const base = {
      type: 'file',
      authRequired: false,
      grant: 'g',
      createdAt: new Date().toISOString(),
      expiresAt: null,
    };
    await writeShares({
      aaaaaaaaaaaaaaaaaaaaaaaa: {
        ...base,
        token: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        path: 'expiring.txt',
        name: 'expiring.txt',
      },
      bbbbbbbbbbbbbbbbbbbbbbbb: {
        ...base,
        token: 'bbbbbbbbbbbbbbbbbbbbbbbb',
        path: 'keeper.txt',
        name: 'keeper.txt',
      },
    });

    await applyRetention();

    const shares = await readShares();
    assert.deepStrictEqual(Object.keys(shares), ['bbbbbbbbbbbbbbbbbbbbbbbb']);
  });

  it('does nothing when retention is off', async () => {
    const file = writeAged('ancient.txt', 400);
    assert.deepStrictEqual(await applyRetention({ days: 0 }), []);
    assert.ok(fs.existsSync(file));
  });
});
