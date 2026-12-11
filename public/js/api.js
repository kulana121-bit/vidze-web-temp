/* VidZe web — GitHub Pages edition.
   Pages cannot run server/, so this adapter talks browser-direct to a public
   Invidious instance (CORS-open) and keeps state in localStorage, returning
   exactly the shapes server/index.js returns. Original server kept in repo. */

const INV = 'https://yt.chocolatemoo53.com';
const jsonCache = new Map();
const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.val);
  return fn().then((val) => { cache.set(key, { at: Date.now(), val }); return val; });
}
async function inv(path) {
  let err;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(INV + path);
      if (!r.ok) throw new Error('YouTube source answered ' + r.status);
      return await r.json();
    } catch (e) { err = e; }
  }
  throw err || new Error('YouTube source unreachable');
}
const fmtDur = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const fmtViews = (n) => n ? Number(n).toLocaleString('en-IN') + ' views' : '';
const relDate = (ts) => { if (typeof ts === 'string') ts = Date.parse(ts) / 1000; if (!ts || ts > Date.now() / 1000) return ''; const s = Date.now() / 1000 - ts; if (s < 60) return '';
  const u = [[31536e3, 'year'], [2592e3, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [sec, name] of u) if (s >= sec) { const n = Math.floor(s / sec); return n + ' ' + name + (n > 1 ? 's' : '') + ' ago'; }
  return 'just now'; };
const stripHtml = (h) => (h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const thumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const lastThumb = (arr) => (arr || []).slice(-1)[0]?.url || '';
function vid(v) {
  if (!v || !v.videoId) return null;
  return { type: 'video', id: v.videoId, title: v.title || '',
    channel: { id: v.authorId || '', name: v.author || '', handle: '' },
    thumb: thumb(v.videoId), duration: v.lengthSeconds ? fmtDur(v.lengthSeconds) : '', durationSec: v.lengthSeconds || 0,
    views: fmtViews(v.viewCount) || v.viewCountText || '', viewsNum: v.viewCount || 0,
    published: relDate(v.published) || v.publishedText || '', publishedTs: typeof v.published === 'string' ? Date.parse(v.published) / 1000 : v.published || 0, badges: [],
    live: !!v.liveNow, description: v.description || '', count: '', subs: '', videos: '' };
}
const dedupe = (list) => { const s = new Set(); return list.filter((x) => x && x.id && !s.has(x.id) && s.add(x.id)); };
async function searchVideos(q, sort = 'relevance') {
  return cached('sv:' + sort + ':' + q, 5 * 60e3, async () => {
    const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=video&sort_by=${sort}&region=IN&hl=en`);
    return dedupe((Array.isArray(d) ? d : []).map(vid).filter(Boolean));
  });
}
async function shelfOf(title, q) {
  try { return { title, items: (await searchVideos(q, 'view_count')).slice(0, 12) }; }
  catch { return { title, items: [] }; }
}
const shelves = async (defs) => ({ shelves: (await Promise.all(defs.map(([t, q]) => shelfOf(t, q))))
  .filter((s) => s.items.length) });

// ---- local state (server/store.js shapes) ----
const KEY = 'vidze-web-v1';
const DEFAULTS = { settings: { theme: 'light', quality: 'auto', region: 'IN', language: 'en',
  autoplay: true, dataSaver: false, ambient: true, reduceMotion: false, shortsAutoplay: true },
  history: [], subscriptions: [], playlists: [], saved: [], likes: [], notifications: [] };
let db;
try { db = { ...structuredClone(DEFAULTS), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
catch { db = structuredClone(DEFAULTS); }
db.settings = { ...DEFAULTS.settings, ...(db.settings || {}) };
for (const k of ['history', 'subscriptions', 'playlists', 'saved', 'likes', 'notifications'])
  if (!Array.isArray(db[k])) db[k] = [];
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };
const toggleIn = (list, item) => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) { list.splice(i, 1); save(); return false; }
  list.unshift(item); save(); return true;
};

export const api = {
  health: async () => ({ ok: true, visitor: true, search: true, proxy: false, version: 1 }),
  state: async () => structuredClone({ settings: db.settings, history: db.history.slice(0, 200),
    subscriptions: db.subscriptions, playlists: db.playlists, saved: db.saved,
    likes: db.likes, notifications: db.notifications.slice(0, 50) }),
  home: () => cached('home', 10 * 60e3, () => shelves([
    ['Popular this week', 'new hindi song official video'],
    ['Music', 'bollywood hit songs official'],
    ['Trending in India', 'trending india today'],
    ['Gaming', 'gaming india'],
    ['Movies', 'movie trailer hindi'],
  ])),
  explore: () => cached('explore', 10 * 60e3, () => shelves([
    ['Music', 'music video official'], ['Gaming', 'gaming'],
    ['Movies', 'movie trailer'], ['News', 'india news today'],
    ['Sports', 'cricket highlights'], ['Learning', 'lecture hindi'],
    ['Podcasts', 'podcast hindi'], ['Science', 'science explained'],
  ])),
  trending: async () => ({ shelves: [await shelfOf('Trending', 'trending india')] }),
  search: async (q, filter = 'all') => {
    const sort = filter === 'views' ? 'view_count' : filter === 'newest' ? 'upload_date' : 'relevance';
    if (filter === 'channels') {
      const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=channel&region=IN`);
      return { query: q, filter, token: '', shorts: [], items: dedupe((Array.isArray(d) ? d : []).map((c) => ({
        type: 'channel', id: c.authorId, title: c.author || '',
        channel: { id: c.authorId, name: c.author || '', handle: '' },
        thumb: lastThumb(c.authorThumbnails), duration: '', durationSec: 0,
        views: '', published: '', badges: [], live: false, description: c.description || '',
        count: '', subs: c.subCount ? Number(c.subCount).toLocaleString('en-IN') + ' subscribers' : '',
        videos: c.videoCount ? c.videoCount + ' videos' : '' }))) };
    }
    if (filter === 'playlists') {
      const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=playlist&region=IN`);
      return { query: q, filter, token: '', shorts: [], items: dedupe((Array.isArray(d) ? d : []).map((p) => ({
        type: 'playlist', id: p.playlistId, title: p.title || '',
        channel: { id: p.authorId || '', name: p.author || '', handle: '' },
        thumb: p.playlistThumbnail || '', duration: '', durationSec: 0, views: '', published: '',
        badges: [], live: false, description: '', count: p.videoCount ? p.videoCount + ' videos' : '',
        subs: '', videos: '' }))) };
    }
    let items = await searchVideos(filter === 'live' ? q + ' live' : q, sort);
    if (filter === 'live') items = items.filter((v) => v.live);
    if (filter === 'views') items = [...items].sort((a, b) => (b.viewsNum || 0) - (a.viewsNum || 0));
    if (filter === 'newest') items = [...items].sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0));
    return { query: q, filter, items, token: '',
      shorts: items.filter((v) => v.durationSec > 0 && v.durationSec <= 60).slice(0, 10) };
  },
  suggest: async (q) => {
    try {
      const d = await inv(`/api/v1/search/suggestions?q=${encodeURIComponent(q)}`);
      return { suggestions: d.suggestions || [] };
    } catch { return { suggestions: [] }; }
  },
  watch: async (id) => {
    const d = await inv('/api/v1/videos/' + encodeURIComponent(id));
    const adaptive = d.adaptiveFormats || [];
    const vids = adaptive.filter((f) => String(f.type).startsWith('video/mp4') && f.url && f.qualityLabel)
      .map((f) => ({ height: parseInt(f.qualityLabel) || 0, qualityLabel: f.qualityLabel, url: f.url,
        mime: 'video/mp4', codec: '' })).filter((f) => f.height >= 240);
    const byHeight = [...new Map(vids.map((v) => [v.height, v])).values()].sort((a, b) => a.height - b.height);
    const aud = adaptive.filter((f) => String(f.type).startsWith('audio/') && f.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
    const conn = navigator.connection || {};
    const cap = (conn.saveData || /2g|3g/.test(conn.effectiveType || '') || Math.min(screen.width, screen.height) < 500) ? 480 : 720;
    const pick = byHeight.filter((f) => f.height <= cap).pop() || byHeight[0];
    let related = dedupe((d.recommendedVideos || []).map(vid).filter(Boolean));
    if (!related.length) { try { related = (await searchVideos(d.title || '')).filter((v) => v.id !== id); } catch {} }
    return {
      video: { id: d.videoId, title: d.title || '', description: d.description || stripHtml(d.descriptionHtml),
        lengthSeconds: d.lengthSeconds || 0, views: d.viewCount || 0, author: d.author || '',
        channelId: d.authorId || '', keywords: d.keywords || [], live: !!d.liveNow,
        category: d.genre || '', publishDate: relDate(d.published) || d.publishedText || '',
        thumbnails: [thumb(d.videoId)], captions: (d.captions || []).map((c) => ({
          lang: c.languageCode || '', name: c.label || '', auto: /auto/i.test(c.label || ''),
          url: c.url ? INV + c.url : '' })),
        codecFamily: '', client: 'invidious', hls: d.hlsUrl || '',
        progressive: pick ? [pick] : [], video: [], audio: aud ? { url: aud.url } : null },
      related, comments: { token: '1', count: '' },
      subscribed: db.subscriptions.some((s) => s.id === d.authorId),
      liked: db.likes.some((s) => s.id === id),
      saved: db.saved.some((s) => s.id === id),
      position: (db.history.find((h) => h.id === id) || {}).position || 0,
    };
  },
  comments: async (id) => {
    const d = await inv('/api/v1/comments/' + encodeURIComponent(id));
    return { token: '', comments: (d.comments || []).map((c) => ({ id: c.commentId,
      author: c.author || '', authorId: c.authorId || '',
      authorThumb: lastThumb(c.authorThumbnails), text: c.content || '',
      likes: c.likeCount ? Number(c.likeCount).toLocaleString('en-IN') : '', published: relDate(c.published) || c.publishedText || '' })) };
  },
  channel: async (id, tab = 'home') => {
    const c = await inv('/api/v1/channels/' + encodeURIComponent(id));
    let items = dedupe((c.latestVideos || []).map(vid).filter(Boolean));
    if (tab === 'videos' || tab === 'shorts' || !items.length) {
      try { const d = await inv(`/api/v1/channels/${encodeURIComponent(id)}/videos`);
        items = dedupe((d.videos || []).map(vid).filter(Boolean)); } catch {}
    }
    let playlists = [];
    if (tab === 'playlists') {
      try { const d = await inv(`/api/v1/channels/${encodeURIComponent(id)}/playlists`);
        playlists = dedupe((d.playlists || []).map((p) => ({ type: 'playlist', id: p.playlistId,
          title: p.title || '', channel: { id, name: c.author || '', handle: '' },
          thumb: p.playlistThumbnail || '', duration: '', durationSec: 0, views: '', published: '',
          badges: [], live: false, description: '',
          count: p.videoCount ? p.videoCount + ' videos' : '', subs: '', videos: '' }))); } catch {}
    }
    return { channel: { id: c.authorId, title: c.author || '', handle: '',
      avatar: lastThumb(c.authorThumbnails), banner: lastThumb(c.authorBanners),
      subs: c.subCount ? Number(c.subCount).toLocaleString('en-IN') + ' subscribers' : '',
      videos: c.totalViews ? '' : '', joined: '', country: c.authorVerified ? '' : '',
      description: c.description || '' },
      items: tab === 'playlists' ? playlists : items,
      shorts: items.filter((v) => v.durationSec > 0 && v.durationSec <= 60),
      shelves: [], token: '', subscribed: db.subscriptions.some((s) => s.id === id) };
  },
  continuation: async () => ({ items: [], token: '' }),
  playlist: async (id) => {
    const d = await inv('/api/v1/playlists/' + encodeURIComponent(id));
    const items = dedupe((d.videos || []).map(vid).filter(Boolean));
    return { playlist: { id: d.playlistId, title: d.title || '', description: d.description || '',
      thumb: d.playlistThumbnail || '', author: d.author || '',
      count: items.length + ' videos', channel: { id: d.authorId || '', name: d.author || '' } },
      items, token: '' };
  },
  shorts: async (q = '') => {
    const queries = q ? [q + ' #shorts'] : ['hindi shorts #shorts', 'funny shorts #shorts', 'dance shorts #shorts', 'music shorts #shorts', 'comedy shorts #shorts', 'viral shorts #shorts'];
    const lists = await Promise.all(queries.map((x) => searchVideos(x, 'relevance').catch(() => [])));
    const items = dedupe(lists.flat()).filter((v) => v.durationSec > 0 && v.durationSec <= 60 && !v.live
      && !/trailer|teaser|promo|movie|film|episode|full song|lyrical|dialogue|scene|live/i.test(v.title)
      && (/#shorts/i.test(v.title) || v.durationSec <= 45));
    return { items: items.slice(0, 20) };
  },
  subsFeed: async () => {
    const out = [];
    for (const s of db.subscriptions.slice(0, 8)) {
      try { const d = await inv(`/api/v1/channels/${encodeURIComponent(s.id)}/videos`);
        out.push(...(d.videos || []).slice(0, 6).map(vid).filter(Boolean)); } catch {}
    }
    return { items: dedupe(out) };
  },
  setSettings: async (patch) => { Object.assign(db.settings, patch || {}); save(); return { settings: db.settings }; },
  addHistory: async (entry) => {
    if (!entry || !entry.id) return {};
    const rec = { id: entry.id, title: entry.title || '', channel: entry.channel || '',
      channelId: entry.channelId || '', thumb: entry.thumb || '', duration: entry.duration || '',
      durationSec: entry.durationSec || 0, position: Math.max(0, Math.round(entry.position || 0)), at: Date.now() };
    db.history = [rec, ...db.history.filter((h) => h.id !== rec.id)].slice(0, 500); save(); return rec;
  },
  clearHistory: async () => { db.history = []; save(); return { ok: true }; },
  removeHistory: async (id) => { db.history = db.history.filter((h) => h.id !== id); save(); return { ok: true }; },
  toggleSubscription: async (channel) => ({ subscribed: toggleIn(db.subscriptions, channel) }),
  toggleSaved: async (video) => ({ saved: toggleIn(db.saved, video) }),
  toggleLike: async (item) => ({ liked: toggleIn(db.likes, typeof item === 'string' ? { id: item } : item) }),
  createPlaylist: async (name) => {
    const pl = { id: 'pl' + Date.now().toString(36), name: name || 'Playlist', items: [], at: Date.now() };
    db.playlists.unshift(pl); save(); return pl;
  },
  addToPlaylist: async (id, video) => {
    const pl = db.playlists.find((p) => p.id === id);
    if (pl && !pl.items.some((v) => v.id === video.id)) pl.items.push(video);
    save(); return { ok: true };
  },
  removeFromPlaylist: async (id, vidId) => {
    const pl = db.playlists.find((p) => p.id === id);
    if (pl) pl.items = pl.items.filter((v) => v.id !== vidId);
    save(); return { ok: true };
  },
  deletePlaylist: async (id) => { db.playlists = db.playlists.filter((p) => p.id !== id); save(); return { ok: true }; },
  readNotifications: async () => { db.notifications = []; save(); return { ok: true }; },
};

/** Direct stream URL — plain media element plays it cross-origin. */
export function mediaUrl(u) { return u; }
export async function req() { throw new Error('Not available in the Pages edition.'); }
export { jsonCache };
