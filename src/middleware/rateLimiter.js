const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { registerCleanupTask } = require('../utils/cleanup');
const { getClientIp } = require('../utils/ipExtractor');

// Create rate limiters
const createLimiter = (options) => {
  const limiter = rateLimit(options);
  // Register cleanup for the rate limiter's store
  if (limiter.store && typeof limiter.store.resetAll === 'function') {
    registerCleanupTask(async () => {
      await limiter.store.resetAll();
    });
  }
  return limiter;
};

/**
 * Read a positive integer limit from the environment, falling back to a default.
 */
const envLimit = (name, fallback) => {
  const parsed = parseInt(process.env[name] || '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Rate limiter for upload initialization
 * Limits the number of new upload jobs/batches that can be started
 * Does not limit the number of files within a batch or chunks within a file
 */
const initUploadLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute window
  // 10 new files/sec: folder drops with thousands of small files were
  // bottlenecked by the old 3/sec cap long before bandwidth mattered.
  max: envLimit('UPLOAD_INIT_RATE_LIMIT', 600),
  message: { 
    error: 'Too many upload jobs started. Please wait before starting new uploads.' 
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req))
});

/**
 * Rate limiter for chunk uploads
 * More permissive to allow large file uploads
 */
const chunkUploadLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute window
  // ~50/sec: gigabit LAN with 2MB minimum chunks and 6 parallel streams
  max: envLimit('UPLOAD_CHUNK_RATE_LIMIT', 3000),
  message: {
    error: 'Upload rate limit exceeded. Please wait before continuing.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req))
});

/**
 * Rate limiter for PIN verification attempts
 * Prevents brute force attacks on actual PIN verification
 */
const pinVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 attempts per 15 minutes
  message: {
    error: 'Too many PIN verification attempts. Please try again later.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Use secure IP extraction to prevent header spoofing
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  // Only failed guesses count, so signing in a few times is never throttled.
  skipSuccessfulRequests: true,
  // Status reads (GET /pin-required, GET /session) are not guesses.
  skip: (req) => req.method === 'GET',
});

/**
 * Rate limiter for PIN status checks
 * More permissive for checking if PIN is required
 */
const pinStatusLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute window
  max: 30, // 30 requests per minute
  message: {
    error: 'Too many requests. Please wait before trying again.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Use secure IP extraction to prevent header spoofing
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req))
});

/**
 * Rate limiter for file downloads
 * Prevents abuse of the download system
 */
const downloadLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute window
  max: 60, // 60 downloads per minute
  message: {
    error: 'Download rate limit exceeded. Please wait before downloading more files.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Use secure IP extraction to prevent header spoofing
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req))
});

/**
 * Rate limiter for inline previews and gallery thumbnails.
 * A gallery of a busy folder asks for dozens of images at once, so this is
 * looser than the download limit. Responses are cacheable, so repeat views
 * are mostly answered by the browser cache (304) instead.
 */
const previewLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: envLimit('PREVIEW_RATE_LIMIT', 1200),
  message: {
    error: 'Preview rate limit exceeded. Please wait a moment.'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req))
});

module.exports = {
  previewLimiter,
  initUploadLimiter,
  chunkUploadLimiter,
  pinVerifyLimiter,
  pinStatusLimiter,
  downloadLimiter
}; 