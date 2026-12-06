/**
 * File management and listing route handlers.
 * Provides endpoints for listing, downloading, and managing uploaded files.
 * Handles file metadata, stats, and directory operations.
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs').promises;
const { config } = require('../config');
const logger = require('../utils/logger');
const {
  formatFileSize,
  sanitizeFilenameSafe,
  isPathWithinUploadDir,
  checkUserPath,
} = require('../utils/fileUtils');
const { noteDeleted } = require('../utils/storageQuota');
const { collectEntries } = require('../utils/shareArchives');
const { ZipArchive } = require('archiver');

/**
 * Safely encode filename for Content-Disposition header
 * Prevents header injection and handles special characters
 * @param {string} filename - The filename to encode
 * @param {'attachment'|'inline'} [type] - Save the file, or show it in the browser
 * @returns {string} Properly formatted Content-Disposition value
 */
function createSafeContentDisposition(filename, type = 'attachment') {
  // Remove any path separators to ensure we only get the filename
  const basename = path.basename(filename);

  // Remove or replace characters that could cause issues
  // Remove control characters (0x00-0x1F, 0x7F) and quotes
  // eslint-disable-next-line no-control-regex
  const sanitized = basename.replace(/[\u0000-\u001F\u007F"\\]/g, '_');

  // For ASCII-only filenames, use simple format
  if (/^[\u0020-\u007E]*$/.test(sanitized)) {
    // Escape any remaining quotes and backslashes
    const escaped = sanitized.replace(/["\\]/g, '\\$&');
    return `${type}; filename="${escaped}"`;
  }

  // For filenames with non-ASCII characters, use RFC 5987 encoding
  // This provides better international character support
  const encoded = encodeURIComponent(sanitized);
  const asciiSafe = sanitized.replace(/[^\u0020-\u007E]/g, '_');

  return `${type}; filename="${asciiSafe}"; filename*=UTF-8''${encoded}`;
}

/**
 * Express 5 named wildcards yield an array of decoded path segments.
 */
function splatPath(req) {
  const splat = req.params.splat;
  return Array.isArray(splat) ? splat.join('/') : String(splat || '');
}

/**
 * Resolve the request's path to an existing item a user may act on.
 * Refuses traversal (403), hidden or internal paths such as .metadata and the
 * upload root (404), missing items (404), and symlinks that point outside
 * the upload directory (403). Sends the response itself on refusal.
 * @returns {Promise<string|null>} absolute path, or null when a response was sent
 */
async function resolveExistingUserPath(req, res) {
  const displayPath = splatPath(req);
  const checked = checkUserPath(displayPath);
  if (!checked.ok) {
    if (checked.reason === 'traversal') {
      logger.warn(`Blocked path traversal: ${displayPath}`);
      res.status(403).json({ error: 'Access denied' });
    } else {
      res.status(404).json({ error: 'File not found' });
    }
    return null;
  }

  const absolutePath = path.join(config.uploadDir, checked.path);
  if (!isPathWithinUploadDir(absolutePath, config.uploadDir, false)) {
    logger.warn(`Blocked path outside upload directory: ${displayPath}`);
    res.status(403).json({ error: 'Access denied' });
    return null;
  }

  try {
    await fs.lstat(absolutePath);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.status(404).json({ error: 'File not found' });
      return null;
    }
    throw err;
  }

  // requireExists follows the real path, so a symlink to outside is denied.
  if (!isPathWithinUploadDir(absolutePath, config.uploadDir, true)) {
    logger.warn(`Blocked symlink escape: ${displayPath}`);
    res.status(403).json({ error: 'Access denied' });
    return null;
  }
  return absolutePath;
}

/**
 * Get file information
 */
router.get('/info/*splat', async (req, res) => {
  try {
    const filePath = await resolveExistingUserPath(req, res);
    if (!filePath) return;

    const stats = await fs.stat(filePath);
    const fileInfo = {
      filename: splatPath(req),
      size: stats.size,
      formattedSize: formatFileSize(stats.size),
      uploadDate: stats.mtime,
      mimetype: path.extname(splatPath(req)).slice(1),
      type: stats.isDirectory() ? 'directory' : 'file',
    };

    res.json(fileInfo);
  } catch (err) {
    logger.error(`Failed to get file info: ${err.message}`);
    res.status(404).json({ error: 'File not found' });
  }
});

/**
 * Download file
 */
router.get('/download/*splat', async (req, res) => {
  const fileName = path.basename(splatPath(req));

  try {
    const filePath = await resolveExistingUserPath(req, res);
    if (!filePath) return;
    const fileStats = await fs.stat(filePath);
    if (!fileStats.isFile()) {
      return res.status(400).json({ error: 'Only files can be downloaded' });
    }

    // Set headers for download with safe Content-Disposition
    res.setHeader('Content-Disposition', createSafeContentDisposition(fileName));
    res.setHeader('Content-Type', 'application/octet-stream');

    // Stream the file
    const fileStream = require('fs').createReadStream(filePath);
    fileStream.pipe(res);

    // Handle errors during streaming
    fileStream.on('error', (err) => {
      logger.error(`File streaming error: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to download file' });
      }
    });

    logger.info(`File download started: ${splatPath(req)}`);
  } catch (err) {
    logger.error(`File download failed: ${err.message}`);
    res.status(404).json({ error: 'File not found' });
  }
});

/**
 * Upper bound on items one ZIP request may name. A query string this long is
 * already unusual; the cap keeps one request from walking the whole disk twice.
 */
const MAX_ZIP_ITEMS = 1000;

/**
 * Today's date and time as YYYYMMDD-HHMMSS, for default archive names.
 */
function archiveStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * Give each top-level archive entry a unique name. Two selected files can
 * share a basename when they come from different folders.
 */
function uniqueEntryName(name, taken) {
  if (!taken.has(name)) {
    taken.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
}

/**
 * Download several files and folders as one streamed ZIP.
 * GET so the browser can stream it straight to disk: /api/files/zip?path=a&path=b/c
 * Symlinks and hidden entries inside folders are skipped, as for shared folders.
 */
router.get('/zip', async (req, res) => {
  const requested = [].concat(req.query.path ?? []).filter((p) => typeof p === 'string');
  if (!requested.length) {
    return res.status(400).json({ error: 'Choose at least one file or folder' });
  }
  if (requested.length > MAX_ZIP_ITEMS) {
    return res.status(400).json({ error: `At most ${MAX_ZIP_ITEMS} items per archive` });
  }

  const files = [];
  const dirs = [];
  const taken = new Set();
  let singleDirName = null;

  try {
    for (const displayPath of new Set(requested)) {
      const checked = checkUserPath(displayPath);
      if (!checked.ok) {
        const status = checked.reason === 'traversal' ? 403 : 404;
        return res
          .status(status)
          .json({ error: status === 403 ? 'Access denied' : 'File not found' });
      }
      const absolutePath = path.join(config.uploadDir, checked.path);
      let stats;
      try {
        stats = await fs.lstat(absolutePath);
      } catch (err) {
        if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found' });
        throw err;
      }
      if (!isPathWithinUploadDir(absolutePath, config.uploadDir, true)) {
        logger.warn(`Blocked ZIP path outside upload directory: ${displayPath}`);
        return res.status(403).json({ error: 'Access denied' });
      }

      const entryName = uniqueEntryName(path.basename(absolutePath), taken);
      if (stats.isDirectory()) {
        const entries = await collectEntries(absolutePath, entryName);
        dirs.push(entryName, ...entries.dirs);
        files.push(...entries.files);
        if (requested.length === 1) singleDirName = entryName;
      } else if (stats.isFile()) {
        files.push({ abs: absolutePath, name: entryName });
      }
      // Symlinks named directly are left out, like everywhere else in the library.
    }
  } catch (err) {
    logger.error(`ZIP preparation failed: ${err.message}`);
    return res.status(500).json({ error: 'Failed to prepare archive' });
  }

  const archiveName = singleDirName ? `${singleDirName}.zip` : `dumbdrop-${archiveStamp()}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', createSafeContentDisposition(archiveName));
  res.setHeader('Cache-Control', 'no-store');

  // Level 1: most uploads are photos and videos that do not compress further,
  // so spending CPU on deflate mostly delays the first byte.
  const archive = new ZipArchive({ zlib: { level: 1 } });
  archive.on('warning', (err) => logger.warn(`ZIP warning: ${err.message}`));
  archive.on('error', (err) => {
    logger.error(`ZIP stream failed: ${err.message}`);
    res.destroy(err);
  });
  // Stop reading files when the browser gives up on the download.
  res.on('close', () => {
    if (!res.writableFinished) archive.abort();
  });
  archive.pipe(res);
  for (const dir of dirs) archive.append(null, { name: `${dir}/` });
  for (const file of files) archive.file(file.abs, { name: file.name });
  archive.finalize();
  logger.info(`ZIP download started: ${files.length} file(s)`);
});

/**
 * List all files and folders recursively
 */
router.get('/', async (req, res) => {
  try {
    const items = await getDirectoryContents(config.uploadDir);

    // Calculate total size across all files
    const totalSize = calculateTotalSize(items);

    res.json({
      items: items,
      totalFiles: countFiles(items),
      totalSize: totalSize,
      formattedTotalSize: formatFileSize(totalSize),
    });
  } catch (err) {
    logger.error(`Failed to list files: ${err.message}`);
    res.status(500).json({ error: 'Failed to list files' });
  }
});

/**
 * Recursively get directory contents
 */
async function getDirectoryContents(dirPath, relativePath = '') {
  const items = [];

  try {
    const entries = await fs.readdir(dirPath);

    for (const entry of entries) {
      // Skip metadata directory and hidden files
      if (entry === '.metadata' || entry.startsWith('.')) {
        continue;
      }

      const fullPath = path.join(dirPath, entry);
      const itemRelativePath = relativePath ? `${relativePath}/${entry}` : entry;

      try {
        // lstat, not stat: symlinks are left out of the library. Following
        // them could list files outside the upload directory or loop forever.
        const stats = await fs.lstat(fullPath);

        if (stats.isDirectory()) {
          const subItems = await getDirectoryContents(fullPath, itemRelativePath);
          items.push({
            name: entry,
            type: 'directory',
            path: itemRelativePath,
            size: calculateTotalSize(subItems),
            formattedSize: formatFileSize(calculateTotalSize(subItems)),
            uploadDate: stats.mtime,
            children: subItems,
          });
        } else if (stats.isFile()) {
          items.push({
            name: entry,
            type: 'file',
            path: itemRelativePath,
            size: stats.size,
            formattedSize: formatFileSize(stats.size),
            uploadDate: stats.mtime,
            extension: path.extname(entry).toLowerCase(),
          });
        }
      } catch (statErr) {
        logger.error(`Failed to get stats for ${fullPath}: ${statErr.message}`);
        continue;
      }
    }

    // Sort items: directories first, then files, both alphabetically
    items.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  } catch (err) {
    logger.error(`Failed to read directory ${dirPath}: ${err.message}`);
  }

  return items;
}

/**
 * Calculate total size of all files in a directory structure
 */
function calculateTotalSize(items) {
  return items.reduce((total, item) => {
    if (item.type === 'file') {
      return total + item.size;
    } else if (item.type === 'directory' && item.children) {
      return total + calculateTotalSize(item.children);
    }
    return total;
  }, 0);
}

/**
 * Count total number of files in a directory structure
 */
function countFiles(items) {
  return items.reduce((count, item) => {
    if (item.type === 'file') {
      return count + 1;
    } else if (item.type === 'directory' && item.children) {
      return count + countFiles(item.children);
    }
    return count;
  }, 0);
}

/**
 * Delete file or directory
 */
router.delete('/*splat', async (req, res) => {
  try {
    const itemPath = await resolveExistingUserPath(req, res);
    if (!itemPath) return;

    // lstat: deleting a symlink removes the link, never what it points to.
    const stats = await fs.lstat(itemPath);

    if (stats.isDirectory()) {
      // Delete directory recursively
      await fs.rm(itemPath, { recursive: true, force: true });
      logger.info(`Directory deleted: ${splatPath(req)}`);
    } else {
      // Delete file
      await fs.unlink(itemPath);
      logger.info(`File deleted: ${splatPath(req)}`);
    }
    await noteDeleted();
    res.json({
      message: stats.isDirectory() ? 'Directory deleted successfully' : 'File deleted successfully',
    });
  } catch (err) {
    logger.error(`Deletion failed: ${err.message}`);
    res.status(err.code === 'ENOENT' ? 404 : 500).json({
      error: err.code === 'ENOENT' ? 'File or directory not found' : 'Failed to delete item',
    });
  }
});

/**
 * Rename file or directory
 */
router.put('/rename/*splat', async (req, res) => {
  const { newName } = req.body || {};

  if (!newName || typeof newName !== 'string' || newName.trim() === '') {
    return res.status(400).json({ error: 'New name is required' });
  }

  try {
    const currentPath = await resolveExistingUserPath(req, res);
    if (!currentPath) return;
    const currentDir = path.dirname(currentPath);

    const stats = await fs.stat(currentPath);

    // Sanitize the new name using our safe sanitization function
    const sanitizedNewName = sanitizeFilenameSafe(newName.trim());

    // Validate that sanitization didn't result in an empty filename
    if (!sanitizedNewName || sanitizedNewName.trim() === '') {
      logger.warn(`Rename rejected: sanitized filename is empty (original: "${newName}")`);
      return res.status(400).json({ error: 'Invalid or empty filename after sanitization' });
    }

    // Construct the new path
    const newPath = path.join(currentDir, sanitizedNewName);

    // The destination does not exist yet. requireExists=false still checks
    // that a symlink parent cannot land the new name outside the upload dir.
    if (!isPathWithinUploadDir(newPath, config.uploadDir, false)) {
      logger.warn(`Attempted to rename outside upload directory: ${newPath}`);
      return res.status(403).json({ error: 'Invalid destination path' });
    }

    // Check if a file/directory with the new name already exists
    try {
      await fs.access(newPath);
      return res.status(409).json({ error: 'A file or directory with that name already exists' });
    } catch (err) {
      // File doesn't exist, which is what we want
      if (err.code !== 'ENOENT') {
        throw err;
      }
    }

    // Perform the rename operation
    await fs.rename(currentPath, newPath);

    // Log the operation
    const itemType = stats.isDirectory() ? 'Directory' : 'File';
    logger.info(`${itemType} renamed: "${splatPath(req)}" -> "${sanitizedNewName}"`);

    // Calculate relative path for response
    const relativePath = path.relative(config.uploadDir, newPath).replace(/\\/g, '/');

    res.json({
      message: `${itemType} renamed successfully`,
      oldName: path.basename(splatPath(req)),
      newName: sanitizedNewName,
      newPath: relativePath,
    });
  } catch (err) {
    logger.error(`Rename failed: ${err.message}`);
    res.status(err.code === 'ENOENT' ? 404 : 500).json({
      error: err.code === 'ENOENT' ? 'File or directory not found' : 'Failed to rename item',
    });
  }
});

/**
 * Inline previews for the library viewer and gallery thumbnails.
 *
 * Only types a browser can show safely are served inline. Everything that is
 * text (including HTML, SVG source and scripts) is served as text/plain, and
 * every response carries a sandboxing CSP, so an uploaded file can never run
 * script in this origin even when opened directly in a tab.
 */
const PREVIEW_MEDIA_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
};

const PREVIEW_TEXT_EXTENSIONS = new Set(
  (
    '.txt .md .markdown .csv .tsv .log .json .jsonl .ndjson .xml .yml .yaml .toml .ini .conf ' +
    '.cfg .properties .js .mjs .cjs .ts .tsx .jsx .py .rb .go .rs .java .kt .kts .swift .c .h ' +
    '.cpp .hpp .cc .cs .php .pl .lua .r .sql .sh .bash .zsh .fish .ps1 .bat .css .scss .less ' +
    '.html .htm .vue .svelte .graphql .proto .dockerfile .tf .nix .diff .patch .srt .vtt .tex'
  ).split(' ')
);

/**
 * Content-Type to preview a file with, or null when it is not previewable.
 * @param {string} fileName
 * @returns {string|null}
 */
function previewContentType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (PREVIEW_MEDIA_TYPES[ext]) return PREVIEW_MEDIA_TYPES[ext];
  if (PREVIEW_TEXT_EXTENSIONS.has(ext)) return 'text/plain; charset=utf-8';
  return null;
}

// Media and text: nothing may load or run. "sandbox" also neutralises SVG script.
const PREVIEW_CSP =
  "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox";
// Browser PDF viewers refuse to run in a sandboxed document, so PDFs get
// the strict policy without "sandbox". PDFs cannot script this origin.
const PREVIEW_PDF_CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";

const previewRouter = express.Router();

previewRouter.get('/*splat', async (req, res) => {
  try {
    const filePath = await resolveExistingUserPath(req, res);
    if (!filePath) return;
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) {
      return res.status(400).json({ error: 'Only files can be previewed' });
    }
    const contentType = previewContentType(filePath);
    if (!contentType) {
      return res.status(415).json({ error: 'No preview for this file type' });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', createSafeContentDisposition(filePath, 'inline'));
    res.setHeader(
      'Content-Security-Policy',
      contentType === 'application/pdf' ? PREVIEW_PDF_CSP : PREVIEW_CSP
    );
    // Short private caching plus ETag/Last-Modified revalidation keeps the
    // gallery snappy without serving a stale file after a rename or re-upload.
    res.setHeader('Cache-Control', 'private, max-age=60, must-revalidate');

    // sendFile handles Range (video seeking, text previews) and conditional GETs.
    res.sendFile(path.resolve(filePath), { dotfiles: 'allow', cacheControl: false }, (err) => {
      if (err && !res.headersSent) {
        res.status(err.status || 500).json({ error: 'Failed to preview file' });
      }
    });
  } catch (err) {
    logger.error(`Preview failed: ${err.message}`);
    if (!res.headersSent) res.status(404).json({ error: 'File not found' });
  }
});

module.exports = router;
module.exports.previewRouter = previewRouter;
module.exports.previewContentType = previewContentType;
