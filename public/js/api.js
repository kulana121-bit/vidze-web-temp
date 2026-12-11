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
  autoplay: true, dataSaver: false, ambient: true, reduceMotion: false, shortsAutoplay: true,
  speed: 1, loop: false, theater: false, audioOnly: false, sponsorSkip: true },
  history: [], subscriptions: [], playlists: [], saved: [], likes: [], notifications: [], dislikes: [], bell: {}, queue: [] };
let db;
try { db = { ...structuredClone(DEFAULTS), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
catch { db = structuredClone(DEFAULTS); }
db.settings = { ...DEFAULTS.settings, ...(db.settings || {}) };
if (!db.bell || typeof db.bell !== 'object') db.bell = {};
for (const k of ['history', 'subscriptions', 'playlists', 'saved', 'likes', 'notifications', 'dislikes', 'queue'])
  if (!Array.isArray(db[k])) db[k] = [];
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };
const toggleIn = (list, item) => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) { list.splice(i, 1); save(); return false; }
  list.unshift(item); save(); return true;
};


// ---- home feed (YouTube-style recommendations) ----
const SPAM = /mashup|jukebox|non ?stop|back to back|status video|whatsapp status|ringtone|slowed|reverb|8d audio|bass boosted|nightcore|full album|all songs|top \d+ songs|best of|collection|new song 20\d\d|free download|earn money|giveaway|reels viral|viral hindi songs|8k video song/i;
const OFFICIAL = /t-series|zee music|sony music|yrf|tips official|saregama|venus|panorama|eros|speed records|desi music|white hill|aditya music|lahari|think music|junglee|times music|aaj tak|ndtv|india today|news18|abp|republic|wion|star sports|hotstar|jio|voot|colors|netflix|prime video|disney|marvel|dc\b|ign|gamespot|techburner|technical guruji|carryminati|bb ki vines|ashish chanchlani|harsh beniwal|round2hell|mrbeast|veritasium|kurzgesagt|ted\b|physics wallah|unacademy|khan academy/i;
const normTitle = (t) => (t || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
function cleanFeed(list, cat, { min = 60, max = 1200 } = {}) {
  const seen = new Set(); const out = [];
  for (const v of list || []) {
    if (!v || !v.id || v.live) continue;
    if (v.durationSec && (v.durationSec < min || v.durationSec > max)) continue;
    if (SPAM.test(v.title)) continue;
    const k = normTitle(v.title); if (!k || seen.has(k) || seen.has(v.id)) continue;
    seen.add(k); seen.add(v.id);
    out.push({ ...v, _cat: cat, _score: Math.log10((v.viewsNum || 0) + 10) + (OFFICIAL.test(v.channel?.name || '') ? 1.2 : 0) });
  }
  return out.sort((a, b) => b._score - a._score);
}
// deterministic-ish shuffle: seed changes every 30 min so refresh varies, not chaotic
function seededShuffle(list, seedStr) {
  let h = 2166136261; const str = seedStr + Math.floor(Date.now() / 18e5);
  for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) % 10000) / 10000; };
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function interleave(buckets) { // round-robin so categories mix like YT home
  const out = []; const idx = buckets.map(() => 0); let left = true;
  while (left) { left = false;
    buckets.forEach((b, i) => { if (idx[i] < b.length) { out.push(b[idx[i]++]); left = true; } });
  }
  return out;
}
const keywords = (title) => normTitle(title).split(' ')
  .filter((w) => w.length > 3 && !/official|video|song|full|feat|with|from|this|that|2024|2025|2026/.test(w)).slice(0, 4).join(' ');
async function shortsItems() {
  const queries = ['hindi shorts #shorts', 'funny shorts #shorts', 'dance shorts #shorts', 'music shorts #shorts', 'comedy shorts #shorts', 'viral shorts #shorts'];
  const lists = await Promise.all(queries.map((x) => searchVideos(x, 'relevance').catch(() => [])));
  return dedupe(lists.flat()).filter((v) => v.durationSec > 0 && v.durationSec <= 60 && !v.live
    && !/trailer|teaser|promo|movie|film|episode|full song|lyrical|dialogue|scene|live/i.test(v.title)
    && (/#shorts/i.test(v.title) || v.durationSec <= 45)).slice(0, 20)
    .map((v) => ({ ...v, type: 'short' }));
}
const CATEGORY_QUERIES = {
  trending: 'trending india today', music: 'new hindi song official video',
  comedy: 'hindi comedy video', gaming: 'gaming india',
  movies: 'movie trailer hindi official', news: 'india news today hindi',
  tech: 'tech review hindi', sports: 'cricket highlights india',
  learning: 'lecture hindi explained', podcasts: 'podcast hindi interview',
};
const CATEGORY_FALLBACK = {
  music: 'bollywood hit songs official video', gaming: 'gaming gameplay hindi',
  news: 'breaking news india', comedy: 'funny hindi comedy', tech: 'smartphone review hindi',
  sports: 'india cricket match highlights', learning: 'hindi explained lecture',
  movies: 'hindi movie trailer official', podcasts: 'hindi podcast',
};
// Category chip fallback: fresh tagged items when the loaded feed has too few.
async function categoryFeed(cat) {
  const q = CATEGORY_QUERIES[cat]; if (!q) return [];
  const opts = cat === 'podcasts' || cat === 'learning' ? { max: 3600 } : {};
  let items = cleanFeed(await searchVideos(q, 'view_count').catch(() => []), cat, opts);
  if (items.length < 8 && CATEGORY_FALLBACK[cat]) {
    const more = cleanFeed(await searchVideos(CATEGORY_FALLBACK[cat], 'relevance').catch(() => []), cat, opts);
    items = dedupe([...items, ...more]);
  }
  return items;
}
async function buildHome() {
  const hist = db.history || [], subs = db.subscriptions || [], likes = db.likes || [];
  const watchedIds = new Set(hist.map((h) => h.id));
  // personal queries from recent channels + title keywords + likes
  const pq = [];
  for (const h of hist.slice(0, 6)) { if (h.channel) pq.push(h.channel); const k = keywords(h.title); if (k) pq.push(k); }
  for (const l of likes.slice(0, 4)) { const k = keywords(l.title); if (k) pq.push(k); if (l.channel) pq.push(typeof l.channel === 'string' ? l.channel : l.channel.name); }
  const personalQueries = [...new Set(pq.filter(Boolean))].slice(0, 6);
  const cats = Object.entries(CATEGORY_QUERIES);
  const [personalLists, subLists, catLists, shorts] = await Promise.all([
    Promise.all(personalQueries.map((q) => searchVideos(q, 'relevance').catch(() => []))),
    Promise.all(subs.slice(0, 6).map(async (sub) => {
      try { const d = await inv(`/api/v1/channels/${encodeURIComponent(sub.id)}/videos`);
        return (d.videos || []).map(vid).filter(Boolean); } catch { return []; }
    })),
    Promise.all(cats.map(([c, q]) => searchVideos(q, 'view_count').then((l) => cleanFeed(l, c, c === 'podcasts' || c === 'learning' ? { max: 3600 } : {})).catch(() => []))),
    shortsItems().catch(() => []),
  ]);
  const personal = cleanFeed(personalLists.flat(), 'foryou').filter((v) => !watchedIds.has(v.id));
  const subItems = cleanFeed(subLists.flat(), 'subs').filter((v) => !watchedIds.has(v.id));
  // For you: personal + subs interleaved, view-sorted within bucket, seeded shuffle of top slice
  const forYou = interleave([seededShuffle(personal.slice(0, 24), 'fy'), subItems.slice(0, 12)])
    .filter((v, i, a) => a.findIndex((x) => x.id === v.id) === i);
  const catBuckets = catLists.map((l) => seededShuffle(l.slice(0, 14), l[0]?._cat || 'c'));
  const mixed = interleave(catBuckets);
  // final feed: for-you first (heavier), then mixed categories, dedupe id+title
  const feedAll = interleave([forYou, mixed, mixed.slice(10)]);
  const seen = new Set(); const feed = [];
  for (const v of feedAll) { const k = normTitle(v.title);
    if (seen.has(v.id) || seen.has(k)) continue; seen.add(v.id); seen.add(k); feed.push(v); }
  const continueWatching = hist.filter((h) => h.position > 5 && (!h.durationSec || h.position < h.durationSec * 0.95))
    .slice(0, 12).map((h) => ({ type: 'video', id: h.id, title: h.title,
      channel: { id: h.channelId || '', name: h.channel || '', handle: '' },
      thumb: h.thumb || thumb(h.id), duration: h.duration || '', durationSec: h.durationSec || 0,
      views: '', published: '', badges: [], live: false, description: '', count: '', subs: '', videos: '',
      progress: h.durationSec ? Math.min(1, h.position / h.durationSec) : 0 }));
  const shelvesOut = [];
  if (continueWatching.length) shelvesOut.push({ title: 'Continue watching', items: continueWatching });
  if (subItems.length) shelvesOut.push({ title: 'New from your subscriptions', items: subItems.slice(0, 12) });
  if (shorts.length) shelvesOut.push({ title: 'Shorts', items: shorts, shorts: true });
  cats.forEach(([c], i) => { if (catLists[i].length) shelvesOut.push({ title: c[0].toUpperCase() + c.slice(1), items: catLists[i].slice(0, 12) }); });
  return { feed: feed.slice(0, 60), forYou: forYou.slice(0, 24), shelves: shelvesOut,
    continueWatching, shorts, personalized: !!(personalQueries.length || subs.length) };
}

function parseChapters(desc) {
  const out = [];
  for (const line of String(desc || '').split('\n')) {
    const m = line.trim().match(/^(?:[-•*]\s*)?(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—:]?\s+(.+)$/);
    if (!m) continue;
    const parts = m[1].split(':').map(Number);
    const t = parts.length === 3 ? parts[0]*3600+parts[1]*60+parts[2] : parts[0]*60+parts[1];
    if (out.length && t <= out[out.length-1].t) continue;
    out.push({ t, label: m[2].trim().slice(0, 80) });
  }
  return out.length >= 3 && out[0].t <= 10 ? out : [];
}
export const api = {
  health: async () => ({ ok: true, visitor: true, search: true, proxy: false, version: 1 }),
  state: async () => structuredClone({ settings: db.settings, history: db.history.slice(0, 200),
    subscriptions: db.subscriptions, playlists: db.playlists, saved: db.saved,
    likes: db.likes, dislikes: db.dislikes, bell: db.bell, queue: db.queue, notifications: db.notifications.slice(0, 50) }),
  categoryFeed,
  home: () => cached('home:' + (db.history[0]?.id || '') + ':' + db.subscriptions.map((x) => x.id).join(',') + ':' + db.likes.length, 10 * 60e3, buildHome),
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
        progressive: byHeight.length ? byHeight : (pick ? [pick] : []), video: byHeight, activeHeight: pick ? pick.height : 0,
        chapters: parseChapters(d.description || stripHtml(d.descriptionHtml)),
        audio: aud ? { url: aud.url } : null },
      related, comments: { token: '1', count: '' },
      subscribed: db.subscriptions.some((s) => s.id === d.authorId),
      liked: db.likes.some((s) => s.id === id), disliked: db.dislikes.some((s) => s.id === id),
      bell: db.bell[d.authorId] || 'all',
      saved: db.saved.some((s) => s.id === id),
      position: (db.history.find((h) => h.id === id) || {}).position || 0,
    };
  },
  comments: async (id, _token, sort = 'top') => {
    const d = await inv('/api/v1/comments/' + encodeURIComponent(id) + '?sort_by=' + (sort === 'new' ? 'new' : 'top'));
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
  shorts: async (q = '') => ({ items: q ? (await searchVideos(q + ' #shorts', 'relevance').catch(() => [])).filter((v) => v.durationSec > 0 && v.durationSec <= 60).map((v) => ({ ...v, type: 'short' })) : await shortsItems() }),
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
  toggleLike: async (item) => { const on = toggleIn(db.likes, typeof item === 'string' ? { id: item } : item); if (on) { db.dislikes = db.dislikes.filter((x) => x.id !== item.id); save(); } return { liked: on }; },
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
  toggleDislike: async (item) => {
    const on = toggleIn(db.dislikes, typeof item === 'string' ? { id: item } : item);
    if (on) db.likes = db.likes.filter((x) => x.id !== item.id);
    save(); return { disliked: on };
  },
  setBell: async (channelId, level) => { db.bell[channelId] = level; save(); return { bell: level }; },
  queueAdd: async (item) => { if (!db.queue.some((x) => x.id === item.id)) db.queue.push(item); save(); return { queue: db.queue }; },
  queueRemove: async (id) => { db.queue = db.queue.filter((x) => x.id !== id); save(); return { queue: db.queue }; },
  queueClear: async () => { db.queue = []; save(); return { queue: [] }; },
  queueShift: async () => { const item = db.queue.shift() || null; save(); return { item, queue: db.queue }; },
  // Premium data sources — both CORS-open (verified 2026-12-11: ACAO *)
  sponsorSegments: async (id) => {
    try {
      const cats = encodeURIComponent(JSON.stringify(['sponsor','selfpromo','interaction','intro','outro']));
      const r = await fetch(`https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(id)}&categories=${cats}`);
      if (!r.ok) return [];
      const d = await r.json();
      return (Array.isArray(d) ? d : []).map((x) => ({ start: x.segment[0], end: x.segment[1], category: x.category }))
        .filter((x) => x.end > x.start).sort((a, b) => a.start - b.start);
    } catch { return []; }
  },
  dislikeCount: async (id) => {
    try {
      const r = await fetch('https://returnyoutubedislikeapi.com/votes?videoId=' + encodeURIComponent(id));
      if (!r.ok) return null;
      const d = await r.json();
      return { likes: d.likes || 0, dislikes: d.dislikes || 0 };
    } catch { return null; }
  },
  readNotifications: async () => { db.notifications = []; save(); return { ok: true }; },
};

/** Direct stream URL — plain media element plays it cross-origin. */
export function mediaUrl(u) { return u; }
export async function req() { throw new Error('Not available in the Pages edition.'); }
export { jsonCache };
