/*
 * VidZe web — local state.
 *
 * Everything a viewer builds up (history, subscriptions, playlists, watch
 * later, settings) lives in one JSON file next to the server. No account, no
 * database: the app has to work the moment it is started, and a file is the
 * smallest thing that survives a restart. Writes are debounced and atomic so a
 * kill in the middle never leaves half a document behind.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.VIDZE_DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const DEFAULTS = {
  settings: {
    theme: 'light', // light | dark | system
    quality: 'auto', // auto | 2160 | 1440 | 1080 | 720 | 480 | 360
    region: 'IN',
    language: 'en',
    autoplay: true,
    dataSaver: false,
    ambient: true,
    reduceMotion: false,
    shortsAutoplay: true,
  },
  history: [],
  subscriptions: [],
  playlists: [],
  saved: [],
  likes: [],
  notifications: [],
  shortsSeen: [],
  visitorData: null,
};

let db = null;
let writeTimer = null;

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

function load() {
  if (db) return db;
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    db = { ...clone(DEFAULTS), ...parsed, settings: { ...DEFAULTS.settings, ...(parsed.settings || {}) } };
  } catch {
    db = clone(DEFAULTS);
  }
  return db;
}

function persistNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, FILE); // atomic: a reader sees the old file or the new one
  } catch (e) {
    console.error('[store] write failed:', e.message);
  }
}

function save() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    persistNow();
  }, 250);
}

function state() {
  const d = load();
  return {
    settings: d.settings,
    history: d.history.slice(0, 200),
    subscriptions: d.subscriptions,
    playlists: d.playlists,
    saved: d.saved,
    likes: d.likes,
    notifications: d.notifications.slice(0, 50),
  };
}

// ---- history --------------------------------------------------------------------

function addHistory(entry) {
  const d = load();
  if (!entry || !entry.id) return;
  const rec = {
    id: entry.id,
    title: entry.title || '',
    channel: entry.channel || '',
    channelId: entry.channelId || '',
    thumb: entry.thumb || '',
    duration: entry.duration || '',
    durationSec: entry.durationSec || 0,
    position: Math.max(0, Math.round(entry.position || 0)),
    at: Date.now(),
  };
  d.history = [rec, ...d.history.filter((h) => h.id !== rec.id)].slice(0, 500);
  save();
  return rec;
}

function clearHistory() {
  load().history = [];
  save();
}

function removeHistory(id) {
  const d = load();
  d.history = d.history.filter((h) => h.id !== id);
  save();
}

// ---- subscriptions ---------------------------------------------------------------

function toggleSubscription(ch) {
  const d = load();
  if (!ch || !ch.id) return { subscribed: false };
  const i = d.subscriptions.findIndex((s) => s.id === ch.id);
  if (i >= 0) {
    d.subscriptions.splice(i, 1);
    save();
    return { subscribed: false };
  }
  d.subscriptions.unshift({
    id: ch.id,
    name: ch.name || '',
    handle: ch.handle || '',
    thumb: ch.thumb || '',
    subs: ch.subs || '',
    at: Date.now(),
  });
  save();
  return { subscribed: true };
}

function isLiked(id) {
  return load().likes.some((l) => (typeof l === 'string' ? l : l.id) === id);
}

function isSubscribed(id) {
  return load().subscriptions.some((s) => s.id === id);
}

// ---- playlists -------------------------------------------------------------------

function createPlaylist(name) {
  const d = load();
  const pl = {
    id: 'pl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || 'New playlist').slice(0, 80),
    items: [],
    createdAt: Date.now(),
  };
  d.playlists.unshift(pl);
  save();
  return pl;
}

function playlistAdd(playlistId, video) {
  const d = load();
  const pl = d.playlists.find((p) => p.id === playlistId);
  if (!pl || !video || !video.id) return null;
  if (!pl.items.some((i) => i.id === video.id)) {
    pl.items.push({
      id: video.id,
      title: video.title || '',
      channel: video.channel || '',
      channelId: video.channelId || '',
      thumb: video.thumb || '',
      duration: video.duration || '',
    });
  }
  save();
  return pl;
}

function playlistRemove(playlistId, videoId) {
  const d = load();
  const pl = d.playlists.find((p) => p.id === playlistId);
  if (!pl) return null;
  pl.items = pl.items.filter((i) => i.id !== videoId);
  save();
  return pl;
}

function deletePlaylist(playlistId) {
  const d = load();
  d.playlists = d.playlists.filter((p) => p.id !== playlistId);
  save();
}

// ---- saved / likes ---------------------------------------------------------------

function toggleSaved(video) {
  const d = load();
  const i = d.saved.findIndex((s) => s.id === video.id);
  if (i >= 0) {
    d.saved.splice(i, 1);
    save();
    return { saved: false };
  }
  d.saved.unshift({
    id: video.id,
    title: video.title || '',
    channel: video.channel || '',
    channelId: video.channelId || '',
    thumb: video.thumb || '',
    duration: video.duration || '',
    durationSec: video.durationSec || 0,
    at: Date.now(),
  });
  save();
  return { saved: true };
}

/** Likes keep the card data too, so the Liked screen does not need a round trip. */
function toggleLike(video) {
  const d = load();
  const id = typeof video === 'string' ? video : video && video.id;
  if (!id) return { liked: false };
  const i = d.likes.findIndex((l) => (typeof l === 'string' ? l : l.id) === id);
  if (i >= 0) {
    d.likes.splice(i, 1);
    save();
    return { liked: false };
  }
  d.likes.unshift(
    typeof video === 'string'
      ? { id }
      : {
          id,
          title: video.title || '',
          channel: video.channel || '',
          channelId: video.channelId || '',
          thumb: video.thumb || '',
          duration: video.duration || '',
          durationSec: video.durationSec || 0,
          at: Date.now(),
        }
  );
  d.likes = d.likes.slice(0, 500);
  save();
  return { liked: true };
}

// ---- notifications / settings ----------------------------------------------------

function notify(n) {
  const d = load();
  d.notifications.unshift({
    id: 'n_' + Date.now().toString(36),
    title: n.title || '',
    body: n.body || '',
    link: n.link || '',
    thumb: n.thumb || '',
    at: Date.now(),
    read: false,
  });
  d.notifications = d.notifications.slice(0, 100);
  save();
}

function markNotificationsRead() {
  const d = load();
  for (const n of d.notifications) n.read = true;
  save();
}

function updateSettings(patch) {
  const d = load();
  d.settings = { ...d.settings, ...(patch || {}) };
  save();
  return d.settings;
}

function markShortSeen(id) {
  const d = load();
  if (!d.shortsSeen.includes(id)) {
    d.shortsSeen.unshift(id);
    d.shortsSeen = d.shortsSeen.slice(0, 500);
    save();
  }
}

module.exports = {
  load,
  save,
  state,
  addHistory,
  clearHistory,
  removeHistory,
  toggleSubscription,
  isSubscribed,
  createPlaylist,
  playlistAdd,
  playlistRemove,
  deletePlaylist,
  toggleSaved,
  toggleLike,
  isLiked,
  notify,
  markNotificationsRead,
  updateSettings,
  markShortSeen,
  FILE,
};
