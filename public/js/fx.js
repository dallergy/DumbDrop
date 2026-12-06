/**
 * Upload feedback beyond the tray: tab title and favicon progress, a confetti
 * burst and optional chime when a batch lands, and a system notification when
 * the tab is in the background. Everything here is decoration: failures are
 * swallowed so uploads never depend on it.
 */

import { readSetting, writeSetting } from './utils.js';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Tab title ----------

let baseTitle = document.title;
let titlePrefix = '';

/** Views set the base title; upload progress adds a prefix in front of it. */
export function setBaseTitle(title) {
  baseTitle = title;
  document.title = titlePrefix + baseTitle;
}

function setTitlePrefix(prefix) {
  titlePrefix = prefix;
  document.title = titlePrefix + baseTitle;
}

// ---------- Favicon ----------

const iconLink = document.querySelector('link[rel="icon"]');
const originalIcon = iconLink?.getAttribute('href') || '';
const originalType = iconLink?.getAttribute('type') || '';
let iconImage = null;
let lastIconKey = '';

function loadIconImage() {
  if (iconImage || !originalIcon) return;
  iconImage = new Image();
  iconImage.src = originalIcon;
}

/**
 * Draw the app icon with a progress ring (0..1), a check, or a cross.
 * Throttled by a cache key so the favicon is only redrawn on visible change.
 */
function drawFavicon(state, fraction = 0) {
  if (!iconLink) return;
  const key = `${state}:${Math.round(fraction * 40)}`;
  if (key === lastIconKey) return;
  lastIconKey = key;
  if (state === 'idle') {
    iconLink.setAttribute('href', originalIcon);
    if (originalType) iconLink.setAttribute('type', originalType);
    return;
  }
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (iconImage?.complete && iconImage.naturalWidth) {
    ctx.globalAlpha = state === 'progress' ? 0.55 : 1;
    ctx.drawImage(iconImage, 10, 10, 44, 44);
    ctx.globalAlpha = 1;
  }
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(127,127,127,0.35)';
  ctx.beginPath();
  ctx.arc(32, 32, 27, 0, Math.PI * 2);
  ctx.stroke();
  const color = state === 'error' ? '#ef5f4f' : '#3ee0a0';
  ctx.strokeStyle = color;
  ctx.beginPath();
  const end = state === 'progress' ? fraction : 1;
  ctx.arc(32, 32, 27, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * end);
  ctx.stroke();
  if (state === 'done' || state === 'error') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(46, 46, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f2a1f';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    if (state === 'done') {
      ctx.moveTo(39, 46);
      ctx.lineTo(44, 51);
      ctx.lineTo(53, 41);
    } else {
      ctx.moveTo(41, 41);
      ctx.lineTo(51, 51);
      ctx.moveTo(51, 41);
      ctx.lineTo(41, 51);
    }
    ctx.stroke();
  }
  iconLink.setAttribute('type', 'image/png');
  iconLink.setAttribute('href', canvas.toDataURL('image/png'));
}

// ---------- Confetti ----------

const CONFETTI_COLORS = [
  '#3ee0a0',
  '#7cf5c6',
  '#ffd166',
  '#ef798a',
  '#8ab4ff',
  '#c792ea',
  '#ffffff',
];

/**
 * Fire a burst of confetti from a point on screen (defaults to the centre).
 * A single full-screen canvas is created per burst and removed when done.
 */
export function confetti({
  x = window.innerWidth / 2,
  y = window.innerHeight / 2,
  count = 160,
} = {}) {
  if (reducedMotion()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.scale(dpr, dpr);

  const pieces = Array.from({ length: count }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
    const speed = 7 + Math.random() * 11;
    return {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 5 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      spin: (Math.random() - 0.5) * 0.4,
      rot: Math.random() * Math.PI,
      tilt: Math.random() * Math.PI,
      color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0],
      round: Math.random() < 0.25,
    };
  });

  const started = performance.now();
  const duration = 2600;
  function frame(now) {
    const t = now - started;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const fade = Math.max(0, 1 - Math.max(0, t - duration * 0.6) / (duration * 0.4));
    for (const p of pieces) {
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + 0.32;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.spin;
      p.tilt += 0.12;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Scaling by cos(tilt) fakes a paper strip flipping in 3D.
        ctx.scale(1, Math.cos(p.tilt));
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (t < duration) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
}

// ---------- Chime ----------

let audioContext = null;

/** A short two-note chime synthesised with Web Audio (no asset to load). */
export function chime(ok = true) {
  try {
    audioContext ??= new AudioContext();
    const ctx = audioContext;
    const notes = ok ? [880, 1318.5] : [440, 330];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.55);
    });
  } catch {
    /* audio unavailable */
  }
}

// ---------- Preferences ----------

export const fxPrefs = {
  get celebrate() {
    return readSetting('celebrate', true);
  },
  set celebrate(value) {
    writeSetting('celebrate', Boolean(value));
  },
  get sound() {
    return readSetting('sound', false);
  },
  set sound(value) {
    writeSetting('sound', Boolean(value));
  },
  get notify() {
    return readSetting('notify', false) && 'Notification' in window;
  },
  set notify(value) {
    writeSetting('notify', Boolean(value));
  },
};

/**
 * Turn background notifications on, asking the browser for permission.
 * @returns {Promise<boolean>} whether notifications are now on
 */
export async function enableNotifications() {
  if (!('Notification' in window)) return false;
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  fxPrefs.notify = permission === 'granted';
  return fxPrefs.notify;
}

// ---------- Wiring ----------

let resetTimer = 0;

/**
 * Listen to upload events from upload.js and drive all of the above.
 * @param {{ anchor?: () => HTMLElement|null }} options element confetti bursts from
 */
export function initUploadFx({ anchor } = {}) {
  loadIconImage();

  window.addEventListener('dumbdrop:upload-progress', (event) => {
    const { fraction, paused } = event.detail;
    clearTimeout(resetTimer);
    setTitlePrefix(paused ? '⏸ ' : `${Math.floor(fraction * 100)}% · `);
    drawFavicon('progress', fraction);
  });

  window.addEventListener('dumbdrop:uploads-finished', (event) => {
    const detail = event.detail || {};
    const ok = !detail.filesFailed;
    if (!detail.filesTotal) {
      setTitlePrefix('');
      drawFavicon('idle');
      return;
    }
    setTitlePrefix(ok ? '✓ ' : '⚠ ');
    drawFavicon(ok ? 'done' : 'error');
    // Leave the finished state on the tab for a while, then restore it.
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      setTitlePrefix('');
      drawFavicon('idle');
    }, 8000);

    if (ok && fxPrefs.celebrate) {
      const rect = anchor?.()?.getBoundingClientRect();
      confetti(
        rect && rect.width
          ? { x: rect.left + rect.width / 2, y: rect.top + 24 }
          : { x: window.innerWidth / 2, y: window.innerHeight * 0.7 }
      );
    }
    if (fxPrefs.sound) chime(ok);
    if (fxPrefs.notify && document.hidden && Notification.permission === 'granted') {
      try {
        const n = new Notification(ok ? 'Upload complete' : 'Upload finished with errors', {
          body: ok
            ? `${detail.filesDone} file${detail.filesDone === 1 ? '' : 's'} uploaded`
            : `${detail.filesDone} uploaded, ${detail.filesFailed} failed`,
          icon: originalIcon || undefined,
          tag: 'dumbdrop-upload',
        });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {
        /* some browsers only allow notifications from a service worker */
      }
    }
  });
}
