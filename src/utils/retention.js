/**
 * File retention: delete uploads older than FILE_RETENTION_DAYS.
 * Age is the file's modification time. App data (.metadata and other
 * dot-names), in-progress *.partial files and symlinks are never touched.
 */

const fsp = require('fs').promises;
const path = require('path');
const { config } = require('../config');
const logger = require('./logger');
const { noteDeleted } = require('./storageQuota');
const { cleanupEmptyFolders } = require('./cleanup');
const { removeSharesForMissingItems } = require('../routes/shares');

const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

let timer = null;
let running = null;

async function deleteOlderThan(dir, cutoffMs, deleted) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.endsWith('.partial')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await deleteOlderThan(fullPath, cutoffMs, deleted);
    } else if (entry.isFile()) {
      try {
        const stat = await fsp.lstat(fullPath);
        if (stat.mtimeMs < cutoffMs) {
          await fsp.unlink(fullPath);
          deleted.push(path.relative(config.uploadDir, fullPath));
        }
      } catch (err) {
        if (err.code !== 'ENOENT') logger.warn(`Retention skipped ${entry.name}: ${err.message}`);
      }
    }
  }
}

/**
 * Run one retention sweep.
 * @param {{ now?: number, days?: number }} [options]
 * @returns {Promise<string[]>} upload-relative paths that were deleted
 */
async function applyRetention({ now = Date.now(), days = config.fileRetentionDays } = {}) {
  if (!(days > 0)) return [];
  if (running) return running;
  running = (async () => {
    const deleted = [];
    await deleteOlderThan(config.uploadDir, now - days * DAY_MS, deleted);
    if (deleted.length > 0) {
      await cleanupEmptyFolders(config.uploadDir);
      const sharesRemoved = await removeSharesForMissingItems();
      await noteDeleted();
      logger.info(
        `Retention removed ${deleted.length} file(s) older than ${days} day(s)` +
          (sharesRemoved ? ` and ${sharesRemoved} share(s)` : '')
      );
    }
    return deleted;
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

/** Sweep now and then hourly, unless retention or batch cleanup is off. */
function startRetentionSchedule() {
  if (timer || !(config.fileRetentionDays > 0) || process.env.DISABLE_BATCH_CLEANUP) return;
  const sweep = () =>
    applyRetention().catch((err) => logger.error(`Retention sweep failed: ${err.message}`));
  sweep();
  timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref();
}

function stopRetentionSchedule() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { applyRetention, startRetentionSchedule, stopRetentionSchedule };
