require('dotenv').config({ quiet: true });

const { validatePin } = require('../utils/security');
const logger = require('../utils/logger');
const fs = require('fs'); // Get version from package.json

/**
 * Environment Variables Reference
 *
 * PORT                - Port for the server (default: 3000)
 * NODE_ENV            - Node environment (default: 'development')
 * BASE_URL            - Base URL for the app (default: http://localhost:${PORT})
 * UPLOAD_DIR          - Directory for uploads (Docker/production)
 * LOCAL_UPLOAD_DIR    - Directory for uploads (local dev, fallback: './local_uploads')
 * MAX_FILE_SIZE       - Max upload size in MB (default: 1024)
 * AUTO_UPLOAD         - Enable auto-upload (true/false, default: false)
 * SHOW_FILE_LIST      - Enable file listing in frontend (true/false, default: false)
 * UPLOAD_ONLY         - Disable list, download, rename, delete, and shares (true/false)
 * MAX_STORAGE_MB      - Total upload-directory quota in MB (0 or unset = unlimited)
 * FILE_RETENTION_DAYS - Delete uploaded files older than this many days (0 or unset = keep forever)
 * DUMBDROP_PIN        - Security PIN for uploads (required in production)
 * DUMBDROP_ADMIN_PIN  - Optional second PIN; when set, only it unlocks file management
 * ALLOW_INSECURE_NO_PIN - Set true to boot production without a PIN
 * DUMBDROP_TITLE      - Site title (default: 'DumbDrop')
 * APPRISE_URL         - Apprise notification URL (optional)
 * APPRISE_MESSAGE     - Notification message template (default provided)
 * APPRISE_SIZE_UNIT   - Size unit for notifications (optional)
 * ALLOWED_EXTENSIONS  - Comma-separated list of allowed file extensions (optional)
 * UPLOAD_CONCURRENCY  - Parallel upload connections per browser (default: 4, max 6)
 * UPLOAD_CHUNK_MB     - Fixed upload chunk size in MB (default: 0 = adaptive)
 */

// Helper for clear configuration logging
const logConfig = (message, level = 'info') => {
  const prefix = level === 'warning' ? '⚠️ WARNING:' : 'ℹ️ INFO:';
  console.log(`${prefix} CONFIGURATION: ${message}`);
};

// Default configurations
const DEFAULT_SITE_TITLE = 'DumbDrop Plus';
const NODE_ENV = process.env.NODE_ENV || 'production';
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const DEFAULT_CLIENT_MAX_RETRIES = 5; // Default retry count
console.log('Loaded ENV:', {
  PORT,
  UPLOAD_DIR: process.env.UPLOAD_DIR,
  LOCAL_UPLOAD_DIR: process.env.LOCAL_UPLOAD_DIR,
  NODE_ENV,
  BASE_URL,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || '*',
});
const logAndReturn = (key, value, isDefault = false) => {
  logConfig(`${key}: ${value}${isDefault ? ' (default)' : ''}`);
  return value;
};

/**
 * Determine the upload directory based on environment variables.
 * Priority:
 *   1. UPLOAD_DIR (for Docker/production)
 *   2. LOCAL_UPLOAD_DIR (for local development)
 *   3. './local_uploads' (default fallback)
 * @returns {string} The upload directory path
 */
function determineUploadDirectory() {
  let uploadDir;
  if (process.env.UPLOAD_DIR) {
    uploadDir = process.env.UPLOAD_DIR;
    logConfig(`Upload directory set from UPLOAD_DIR: ${uploadDir}`);
  } else if (process.env.LOCAL_UPLOAD_DIR) {
    uploadDir = process.env.LOCAL_UPLOAD_DIR;
    logConfig(`Upload directory using LOCAL_UPLOAD_DIR fallback: ${uploadDir}`, 'warning');
  } else {
    uploadDir = './local_uploads';
    logConfig(`Upload directory using default fallback: ${uploadDir}`, 'warning');
  }
  logConfig(`Final upload directory path: ${require('path').resolve(uploadDir)}`);
  return uploadDir;
}

/**
 * Utility to detect if running in local development mode
 * Returns true if NODE_ENV is not 'production' and UPLOAD_DIR is not set (i.e., not Docker)
 */
function isLocalDevelopment() {
  return process.env.NODE_ENV !== 'production';
}

/**
 * Ensure the upload directory exists (for local development only)
 * Creates the directory if it does not exist
 */
function ensureLocalUploadDirExists(uploadDir) {
  if (!isLocalDevelopment()) return;
  try {
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
      logConfig(`Created local upload directory: ${uploadDir}`);
    } else {
      logConfig(`Local upload directory exists: ${uploadDir}`);
    }
  } catch (err) {
    logConfig(
      `Failed to create local upload directory: ${uploadDir}. Error: ${err.message}`,
      'warning'
    );
  }
}

// Determine and ensure upload directory (for local dev)
const resolvedUploadDir = determineUploadDirectory();
ensureLocalUploadDirExists(resolvedUploadDir);

/**
 * Application configuration
 * Loads and validates environment variables
 */
const config = {
  // =====================
  // =====================
  // Server settings
  // =====================
  /**
   * Port for the server (default: 3000)
   * Set via PORT in .env
   */
  port: PORT,
  /**
   * Node environment (default: 'production')
   * Set via NODE_ENV in .env
   */
  nodeEnv: NODE_ENV,
  /**
   * Base URL for the app (default: http://localhost:${PORT})
   * Set via BASE_URL in .env
   */
  baseUrl: BASE_URL,

  // =====================
  // =====================
  // Upload settings
  // =====================
  /**
   * Directory for uploads
   * Priority: UPLOAD_DIR (Docker/production) > LOCAL_UPLOAD_DIR (local dev) > './local_uploads' (fallback)
   */
  uploadDir: resolvedUploadDir,
  /**
   * Max upload size in bytes (default: 1024MB)
   * Set via MAX_FILE_SIZE in .env (in MB)
   */
  maxFileSize: (() => {
    const sizeInMB = parseInt(process.env.MAX_FILE_SIZE || '1024', 10);
    if (isNaN(sizeInMB) || sizeInMB <= 0) {
      throw new Error('MAX_FILE_SIZE must be a positive number');
    }
    return sizeInMB * 1024 * 1024; // Convert MB to bytes
  })(),
  /**
   * Enable auto-upload (true/false, default: false)
   * Set via AUTO_UPLOAD in .env
   */
  autoUpload: process.env.AUTO_UPLOAD === 'true',
  /**
   * Enable file listing in frontend (true/false, default: false)
   * Set via SHOW_FILE_LIST in .env
   */
  showFileList: process.env.SHOW_FILE_LIST === 'true',
  /**
   * Upload-only mode hides listing, download, rename, delete, and shares.
   * Set via UPLOAD_ONLY=true. Uploads, auth, health, and static assets stay up.
   */
  uploadOnly: process.env.UPLOAD_ONLY === 'true',
  /**
   * Total bytes allowed in the upload directory (0 = unlimited).
   * Set via MAX_STORAGE_MB. In-progress uploads count against the cap.
   */
  maxStorageBytes: (() => {
    const raw = process.env.MAX_STORAGE_MB;
    if (raw === undefined || raw === '') return 0;
    const sizeInMB = Number(raw);
    if (!Number.isFinite(sizeInMB) || sizeInMB < 0) {
      throw new Error('MAX_STORAGE_MB must be a non-negative number');
    }
    return Math.floor(sizeInMB * 1024 * 1024);
  })(),
  /**
   * Uploaded files older than this many days are deleted (0 = keep forever).
   * Set via FILE_RETENTION_DAYS. Age is the file's modification time.
   */
  fileRetentionDays: (() => {
    const raw = process.env.FILE_RETENTION_DAYS;
    if (raw === undefined || raw === '') return 0;
    const days = Number(raw);
    if (!Number.isFinite(days) || days < 0) {
      throw new Error('FILE_RETENTION_DAYS must be a non-negative number');
    }
    return days;
  })(),

  // =====================
  // =====================
  // Security
  // =====================
  /**
   * Security PIN for uploads (required for protected endpoints)
   * Set via DUMBDROP_PIN in .env
   */
  pin: validatePin(process.env.DUMBDROP_PIN),
  /**
   * Optional admin PIN. When set, list/download/rename/delete/shares need an
   * admin session and DUMBDROP_PIN only unlocks uploads.
   * Set via DUMBDROP_ADMIN_PIN in .env
   */
  adminPin: validatePin(process.env.DUMBDROP_ADMIN_PIN),
  /**
   * Trust proxy for X-Forwarded-For header (default: false for security)
   * Only enable if behind a trusted reverse proxy
   * Set via TRUST_PROXY in .env
   */
  trustProxy: process.env.TRUST_PROXY === 'true',
  /**
   * Comma-separated list of trusted proxy IPs (optional)
   * Restricts which proxies can set X-Forwarded-For header
   * Set via TRUSTED_PROXY_IPS in .env
   */
  trustedProxyIps: process.env.TRUSTED_PROXY_IPS
    ? process.env.TRUSTED_PROXY_IPS.split(',').map((ip) => ip.trim())
    : null,

  // =====================
  // =====================
  // UI settings
  // =====================
  /**
   * Site title (default: 'DumbDrop')
   * Set via DUMBDROP_TITLE in .env
   */
  siteTitle: process.env.DUMBDROP_TITLE || DEFAULT_SITE_TITLE,

  // =====================
  // =====================
  // Notification settings
  // =====================
  /**
   * Apprise notification URL (optional)
   * Set via APPRISE_URL in .env
   */
  appriseUrl: process.env.APPRISE_URL,
  /**
   * Notification message template (default provided)
   * Set via APPRISE_MESSAGE in .env
   */
  appriseMessage:
    process.env.APPRISE_MESSAGE ||
    'New file uploaded - {filename} ({size}), Storage used {storage}',
  /**
   * Size unit for notifications (optional)
   * Set via APPRISE_SIZE_UNIT in .env
   */
  appriseSizeUnit: process.env.APPRISE_SIZE_UNIT,

  // =====================
  // =====================
  // File extensions
  // =====================
  /**
   * Allowed file extensions (comma-separated, optional)
   * Set via ALLOWED_EXTENSIONS in .env
   */
  allowedExtensions: process.env.ALLOWED_EXTENSIONS
    ? process.env.ALLOWED_EXTENSIONS.split(',').map((ext) => ext.trim().toLowerCase())
    : null,

  /**
   * Max number of retries for client-side chunk uploads (default: 5)
   * Set via CLIENT_MAX_RETRIES in .env
   */
  clientMaxRetries: (() => {
    const envValue = process.env.CLIENT_MAX_RETRIES;
    const defaultValue = DEFAULT_CLIENT_MAX_RETRIES;
    if (envValue === undefined) {
      return logAndReturn('CLIENT_MAX_RETRIES', defaultValue, true);
    }
    const retries = parseInt(envValue, 10);
    if (isNaN(retries) || retries < 0) {
      logConfig(
        `Invalid CLIENT_MAX_RETRIES value: "${envValue}". Using default: ${defaultValue}`,
        'warning'
      );
      return logAndReturn('CLIENT_MAX_RETRIES', defaultValue, true);
    }
    return logAndReturn('CLIENT_MAX_RETRIES', retries);
  })(),

  uploadPin: logAndReturn('UPLOAD_PIN', process.env.UPLOAD_PIN || null),

  /**
   * Parallel upload connections the browser should use (default: 4, max: 6).
   * Browsers cap HTTP/1.1 at 6 connections per host, so higher values are clamped.
   * Set via UPLOAD_CONCURRENCY in .env
   */
  uploadConcurrency: (() => {
    const parsed = parseInt(process.env.UPLOAD_CONCURRENCY || '4', 10);
    if (isNaN(parsed) || parsed < 1) return logAndReturn('UPLOAD_CONCURRENCY', 4, true);
    return logAndReturn('UPLOAD_CONCURRENCY', Math.min(parsed, 6));
  })(),

  /**
   * Fixed chunk size in MB for uploads (default: 0 = adaptive, 2–32MB).
   * Set via UPLOAD_CHUNK_MB in .env when a link behaves badly with auto-sizing.
   */
  uploadChunkMb: (() => {
    const parsed = parseInt(process.env.UPLOAD_CHUNK_MB || '0', 10);
    if (isNaN(parsed) || parsed < 0) return logAndReturn('UPLOAD_CHUNK_MB', 0, true);
    return logAndReturn('UPLOAD_CHUNK_MB', Math.min(parsed, 64));
  })(),
};

console.log(`Upload directory configured as: ${config.uploadDir}`);

/**
 * Who may use file management (list, download, rename, delete, shares):
 *   'admin' - DUMBDROP_ADMIN_PIN is set; only an admin session
 *   'off'   - UPLOAD_ONLY=true with no admin PIN; routes return 404
 *   'pin'   - anyone who passes DUMBDROP_PIN (or everyone when no PIN)
 */
config.managementMode = config.adminPin ? 'admin' : config.uploadOnly ? 'off' : 'pin';

/**
 * A PIN variable that is set but not 4-10 digits used to switch
 * authentication off without a word. Report it instead.
 * @param {string} name
 * @param {string|null} parsed
 * @param {string[]} errors
 */
function checkPinVariable(name, parsed, errors) {
  const raw = process.env[name];
  if (raw !== undefined && raw.trim() !== '' && !parsed) {
    errors.push(`${name} must be 4-10 digits (got a value that is not).`);
  }
}

// Validate required settings
function validateConfig() {
  const errors = [];

  checkPinVariable('DUMBDROP_PIN', config.pin, errors);
  checkPinVariable('DUMBDROP_ADMIN_PIN', config.adminPin, errors);
  if (config.pin && config.adminPin && config.pin === config.adminPin) {
    errors.push('DUMBDROP_ADMIN_PIN must be different from DUMBDROP_PIN.');
  }

  if (config.maxFileSize <= 0) {
    errors.push('MAX_FILE_SIZE must be greater than 0');
  }

  // Validate BASE_URL format
  try {
    // Ensure BASE_URL ends with a slash
    if (!config.baseUrl.endsWith('/')) {
      logger.warn('BASE_URL did not end with a trailing slash. Automatically appending "/".');
      config.baseUrl = config.baseUrl + '/';
    }
  } catch (err) {
    const errorMsg = `BASE_URL must be a valid URL: ${err.message || err}`;
    logger.error(errorMsg);
    errors.push(errorMsg);
  }

  if (config.nodeEnv === 'production') {
    if (!config.appriseUrl) {
      logger.info('Notifications disabled - No Configuration');
    }
    // Read at call time so tests can opt out before initialize().
    const allowInsecureNoPin = process.env.ALLOW_INSECURE_NO_PIN === 'true';
    if (!config.pin && !allowInsecureNoPin) {
      errors.push(
        'DUMBDROP_PIN is required when NODE_ENV=production. ' +
          'Set a 4-10 digit PIN, or set ALLOW_INSECURE_NO_PIN=true to let anyone upload' +
          (config.adminPin ? '.' : ' and manage files.')
      );
    }
    // Behind a TLS proxy without TRUST_PROXY every client shares the proxy's
    // address, so one person's wrong PINs lock everybody out.
    if (config.baseUrl.startsWith('https') && !config.trustProxy) {
      logger.warn(
        'BASE_URL is https but TRUST_PROXY is off. If a reverse proxy terminates TLS, set ' +
          'TRUST_PROXY=true and TRUSTED_PROXY_IPS, or all clients share one lockout and rate limit.'
      );
    }
  }

  if (errors.length > 0) {
    throw new Error('Configuration validation failed:\n' + errors.join('\n'));
  }
}

// Freeze configuration to prevent modifications
Object.freeze(config);

module.exports = {
  config,
  validateConfig,
};
