/* VidZe web — GitHub Pages edition.
   Pages cannot run server/, so this adapter talks browser-direct to a public
   Invidious instance (CORS-open), falling back to Piped instances when
   Invidious fails/times out/returns nothing usable, and keeps state in
   localStorage, returning exactly the shapes server/index.js returns.
   Original server kept in repo. */

const INV = 'https://yt.chocolatemoo53.com';
// Piped fallbacks (verified 2026-12-11, CORS *). /streams sometimes 500s
// (bot-block) on both — then Invidious is tried again / error surfaces.
const PIPED = ['https://pipedapi.ducks.party', 'https://api.piped.private.coffee'];
const jsonCache = new Map();
const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.val);
  return fn().then((val) => { // never cache an empty feed/shelf result
      const emptyFeed = val && Array.isArray(val.feed) && !val.feed.length && !(val.shelves || []).length;
      if (!emptyFeed) cache.set(key, { at: Date.now(), val });
      return val; })
    .catch((e) => { if (hit) return hit.val; throw e; }); // stale beats empty
}
// Both backends rate-limit bursts: cap concurrent calls at 4 each, queue rest.
function makeSlot(cap) {
  let active = 0; const queue = [];
  // prio>0 (watch/stream) jumps ahead of queued feed/search calls: coming
  // from Home, the background feed refresh can saturate the queue with
  // ~20 searches, and the watch page sat on a gray skeleton behind them.
  return (prio = 0) => new Promise((res) => {
    const run = () => { active++; res(() => { active--; const n = queue.shift(); if (n) n(); }); };
    if (active < cap || (prio > 0 && active < cap + 2)) run(); // watch never waits for feed calls
    else if (prio > 0) { const i = queue.findIndex((q) => !q._prio); queue.splice(i < 0 ? queue.length : i, 0, run); }
    else queue.push(run);
    run._prio = prio > 0;
  });
}
const invSlot = makeSlot(4), pipedSlot = makeSlot(4);
async function fetchJson(url, timeout, attempt = 0) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ac.signal });
    if (!r.ok) {
      // Instances intermittently 500 under burst/rate-limit (seen live
      // 2026-12-12) — one short-backoff retry before giving up to fallback.
      if (r.status >= 500 && attempt < 1) {
        await new Promise((res) => setTimeout(res, 700));
        return fetchJson(url, timeout, attempt + 1);
      }
      throw new Error('YouTube source answered ' + r.status);
    }
    return await r.json();
  } catch (e) {
    if (ac.signal.aborted) throw new Error('YouTube source timed out');
    throw e;
  } finally { clearTimeout(t); }
}
// Single attempt with a short timeout — the Piped fallback is the retry now
// (the old 3x retry with no timeout could hang the whole feed on a dead host).
async function inv(path, timeout = 10000, prio = 0) {
  const release = await invSlot(prio);
  try { return await fetchJson(INV + path, timeout); } finally { release(); }
}
// Try Piped instances in turn (last working one first, remembered ~5 min);
// an unusable payload (e.g. empty relatedStreams) also moves to the next.
let pipedPref = { base: '', until: 0 };
async function piped(path, { timeout = 10000, usable = null, prio = 0 } = {}) {
  const bases = pipedPref.base && Date.now() < pipedPref.until
    ? [pipedPref.base, ...PIPED.filter((b) => b !== pipedPref.base)] : PIPED;
  let lastErr, unusable;
  for (const base of bases) {
    const release = await pipedSlot(prio);
    try {
      const d = await fetchJson(base + path, timeout);
      if (!usable || usable(d)) { pipedPref = { base, until: Date.now() + 5 * 60e3 }; return d; }
      if (unusable === undefined) unusable = d;
    } catch (e) { lastErr = e; } finally { release(); }
  }
  if (unusable !== undefined) return unusable;
  throw lastErr || new Error('YouTube source unreachable');
}
// Invidious first, Piped on failure/timeout/unusable result. Whichever
// backend last worked is preferred for ~5 min (per group, so a search-side
// flip never hides a working Invidious stream endpoint, and vice versa),
// then Invidious is re-probed. An unusable-but-real result from either side
// beats throwing when the other side fails outright.
const backendPref = {};
async function backendCall(group, invFn, pipedFn, usable = () => true) {
  const pref = backendPref[group];
  const order = pref && pref.name === 'piped' && Date.now() < pref.until
    ? ['piped', 'inv'] : ['inv', 'piped'];
  let lastErr, unusable;
  for (const name of order) {
    try {
      const val = await (name === 'inv' ? invFn() : pipedFn());
      let ok = false;
      try { ok = !!usable(val); } catch { ok = false; }
      if (ok) { backendPref[group] = { name, until: Date.now() + 5 * 60e3 }; return val; }
      if (unusable === undefined) unusable = val;
    } catch (e) { lastErr = e; }
  }
  if (unusable !== undefined) return unusable;
  throw lastErr || new Error('YouTube source unreachable');
}
// Run fn over items in batches (home used to fire ~29 calls at once).
async function mapBatch(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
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
// ---- Piped mapping (same shapes as vid() above) ----
// Piped urls are paths: /watch?v=ID, /channel/UC…, /playlist?list=ID.
const pId = (url, key) => {
  const m = String(url || '').match(new RegExp('[?&]' + key + '=([^&]+)'));
  return m ? decodeURIComponent(m[1]) : '';
};
const pChannelId = (url) => String(url || '').replace(/^\/channel\//, '').split(/[/?#]/)[0];
function pVid(v) {
  if (!v) return null;
  const id = pId(v.url, 'v');
  if (!id) return null;
  const dur = Number(v.duration) || 0;
  const upMs = Number(v.uploaded) || 0;
  return { type: 'video', id, title: v.title || '',
    channel: { id: pChannelId(v.uploaderUrl), name: v.uploaderName || '', handle: '' },
    thumb: thumb(id), duration: dur > 0 ? fmtDur(dur) : '', durationSec: Math.max(0, dur),
    views: fmtViews(v.views), viewsNum: Number(v.views) || 0,
    published: (upMs > 0 ? relDate(upMs / 1000) : '') || (v.uploadedDate && v.uploadedDate !== 'None' ? v.uploadedDate : ''),
    publishedTs: upMs > 0 ? upMs / 1000 : 0, badges: [],
    live: dur < 0, description: v.shortDescription && v.shortDescription !== 'None' ? v.shortDescription : '',
    count: '', subs: '', videos: '' };
}
const pItems = (d) => dedupe(((d && d.items) || []).map(pVid).filter(Boolean));
async function searchVideos(q, sort = 'relevance') {
  return cached('sv:' + sort + ':' + q, 5 * 60e3, () => backendCall('data',
    async () => {
      const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=video&sort_by=${sort}&region=IN&hl=en`);
      return dedupe((Array.isArray(d) ? d : []).map(vid).filter(Boolean));
    },
    async () => {
      // Piped search has no sort param — sort client-side like api.search does.
      const items = pItems(await piped(`/search?q=${encodeURIComponent(q)}&filter=videos`,
        { usable: (d) => pItems(d).length > 0 }));
      if (sort === 'view_count') items.sort((a, b) => (b.viewsNum || 0) - (a.viewsNum || 0));
      if (sort === 'upload_date') items.sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0));
      return items;
    },
    (list) => list.length > 0));
}
// A channel's latest videos, whichever backend answers (home subs shelf,
// watch related, channel page, subs feed all share this).
async function channelVideos(id) {
  return backendCall('data',
    async () => {
      const d = await inv(`/api/v1/channels/${encodeURIComponent(id)}/videos`);
      return dedupe((d.videos || []).map(vid).filter(Boolean));
    },
    async () => {
      const d = await piped('/channel/' + encodeURIComponent(id),
        { usable: (x) => ((x && x.relatedStreams) || []).length > 0 });
      return dedupe(((d && d.relatedStreams) || []).map(pVid).filter(Boolean));
    },
    (list) => list.length > 0);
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
  history: [], subscriptions: [], playlists: [], saved: [], likes: [], notifications: [], dislikes: [], bell: {}, queue: [], hidden: [], searchHistory: [], seenShorts: [] };
let db;
try { db = { ...structuredClone(DEFAULTS), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
catch { db = structuredClone(DEFAULTS); }
db.settings = { ...DEFAULTS.settings, ...(db.settings || {}) };
// Audio-only is a per-session choice, never persisted across opens — a
// stuck-on setting made every video open black/blurred with no obvious way
// back (seen live 2026-12-12). Reset on load; toggling still works in-session.
db.settings.audioOnly = false;
if (!db.bell || typeof db.bell !== 'object') db.bell = {};
for (const k of ['history', 'subscriptions', 'playlists', 'saved', 'likes', 'notifications', 'dislikes', 'queue', 'hidden', 'searchHistory', 'seenShorts'])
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
// ---- YT-style affinity logic -------------------------------------------------
// Watch-time weighted: finished > mostly-watched > clicked; recency decay;
// likes/saves/subs boost channel+topic; dislikes/hidden push down.
const decay = (at) => Math.exp(-Math.max(0, Date.now() - (at || Date.now())) / (14 * 864e5));
const chKey = (c) => (typeof c === 'string' ? c : c?.id || c?.name || '').toLowerCase();
function affinity() {
  const ch = new Map(), topic = new Map();
  const add = (map, k, w) => { if (k) map.set(k, (map.get(k) || 0) + w); };
  const addTitle = (title, w) => keywords(title).split(' ').forEach((t) => add(topic, t, w));
  for (const h of db.history || []) {
    const frac = h.durationSec ? (h.position || 0) / h.durationSec : 0;
    const w = (frac >= 0.9 ? 3 : frac >= 0.5 ? 2 : frac > 0.1 ? 1 : 0.5) * decay(h.at);
    add(ch, chKey(h.channelId || h.channel), w); add(ch, chKey(h.channel), w * 0.8);
    addTitle(h.title, w * 0.6);
  }
  for (const l of db.likes || []) { add(ch, chKey(l.channelId || l.channel), 2.5); add(ch, chKey(l.channel), 2); addTitle(l.title, 1.5); }
  for (const l of db.saved || []) { add(ch, chKey(l.channelId || l.channel), 1.5); addTitle(l.title, 0.8); }
  for (const sub of db.subscriptions || []) { add(ch, chKey(sub.id), 3); add(ch, chKey(sub.name), 2.4); }
  for (const d of db.dislikes || []) { add(ch, chKey(d.channelId || d.channel), -3); addTitle(d.title, -1.5); }
  for (const h of db.hidden || []) { add(ch, chKey(h.channelId || h.channel), -2); addTitle(h.title, -1); }
  for (const q of db.searchHistory || []) addTitle(q.q, 1.2 * decay(q.at));
  return { ch, topic };
}
function scoreVideo(v, aff) {
  let score = Math.log10((v.viewsNum || 0) + 10) + (OFFICIAL.test(v.channel?.name || '') ? 1.2 : 0);
  score += (aff.ch.get(chKey(v.channel?.id)) || 0) + (aff.ch.get(chKey(v.channel?.name)) || 0) * 0.8;
  for (const t of keywords(v.title).split(' ')) score += (aff.topic.get(t) || 0) * 0.35;
  const ageDays = v.publishedTs ? (Date.now() / 1000 - v.publishedTs) / 86400 : 999;
  if (ageDays < 2) score += 1; else if (ageDays < 7) score += 0.5; else if (ageDays > 365) score -= 0.3;
  return score;
}
const hiddenIds = () => new Set((db.hidden || []).map((h) => h.id));
const finishedIds = () => new Set((db.history || []).filter((h) => h.durationSec && h.position >= h.durationSec * 0.9).map((h) => h.id));
function rankVideos(list, aff) {
  const hid = hiddenIds(), fin = finishedIds();
  return (list || []).filter((v) => v && !hid.has(v.id) && !fin.has(v.id))
    .map((v) => ({ ...v, _score: scoreVideo(v, aff) })).sort((a, b) => b._score - a._score);
}
function diversify(list) { // never 3 from same channel in a row
  const out = [], pool = [...list];
  while (pool.length) {
    let i = pool.findIndex((v) => {
      const last2 = out.slice(-2);
      return !(last2.length === 2 && last2.every((x) => chKey(x.channel?.id || x.channel?.name) === chKey(v.channel?.id || v.channel?.name) && chKey(v.channel?.name)));
    });
    if (i < 0) i = 0;
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}
async function shortsItems() {
  const queries = ['hindi shorts #shorts', 'funny shorts #shorts', 'dance shorts #shorts', 'music shorts #shorts', 'comedy shorts #shorts', 'viral shorts #shorts'];
  const lists = await mapBatch(queries, 3, (x) => searchVideos(x, 'relevance').catch(() => []));
  const seen = new Set(db.seenShorts || []), aff = affinity();
  return rankVideos(dedupe(lists.flat()).filter((v) => v.durationSec > 0 && v.durationSec <= 60 && !v.live
    && !/trailer|teaser|promo|movie|film|episode|full song|lyrical|dialogue|scene|live/i.test(v.title)
    && (/#shorts/i.test(v.title) || v.durationSec <= 45)), aff)
    .sort((a, b) => ((seen.has(a.id) ? 1 : 0) - (seen.has(b.id) ? 1 : 0)) || b._score - a._score)
    .slice(0, 20).map((v) => ({ ...v, type: 'short' }));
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
  return cached('cat:' + cat, 10 * 60e3, async () => {
  const q = CATEGORY_QUERIES[cat]; if (!q) return [];
  const opts = cat === 'podcasts' || cat === 'learning' ? { max: 3600 } : {};
  let items = cleanFeed(await searchVideos(q, 'view_count').catch(() => []), cat, opts);
  if (items.length < 8 && CATEGORY_FALLBACK[cat]) {
    const more = cleanFeed(await searchVideos(CATEGORY_FALLBACK[cat], 'relevance').catch(() => []), cat, opts);
    items = dedupe([...items, ...more]);
  }
  return items;
  });
}
async function buildHome() {
  const hist = db.history || [], subs = db.subscriptions || [], likes = db.likes || [];
  const watchedIds = new Set(hist.map((h) => h.id));
  // personal queries from recent channels + title keywords + likes
  const aff = affinity();
  const pq = [];
  // strongest channels/topics first (watch-time weighted), then search history
  for (const [name] of [...aff.ch.entries()].filter(([, w]) => w > 1).sort((a, b) => b[1] - a[1]).slice(0, 3)) pq.push(name);
  for (const [t] of [...aff.topic.entries()].filter(([, w]) => w > 1).sort((a, b) => b[1] - a[1]).slice(0, 3)) pq.push(t);
  for (const q of (db.searchHistory || []).slice(0, 3)) pq.push(q.q);
  for (const h of hist.slice(0, 4)) { if (h.channel) pq.push(h.channel); const k = keywords(h.title); if (k) pq.push(k); }
  const personalQueries = [...new Set(pq.filter(Boolean))].slice(0, 4);
  const cats = Object.entries(CATEGORY_QUERIES);
  // Sequential batches of <=4 — parallel-everything tripped Invidious limits
  // and emptied the whole feed while single category chips still worked.
  const personalLists = await mapBatch(personalQueries, 4, (q) => searchVideos(q, 'relevance').catch(() => []));
  const subLists = await mapBatch(subs.slice(0, 4), 4, (sub) => channelVideos(sub.id).catch(() => []));
  const catLists = await mapBatch(cats, 4, ([c]) => categoryFeed(c).catch(() => []));
  const shorts = await shortsItems().catch(() => []);
  const personal = rankVideos(cleanFeed(personalLists.flat(), 'foryou'), aff);
  const subItems = rankVideos(cleanFeed(subLists.flat(), 'subs'), aff);
  const forYou = diversify(interleave([personal.slice(0, 24), subItems.slice(0, 12)])
    .filter((v, i, a) => a.findIndex((x) => x.id === v.id) === i));
  const catBuckets = catLists.map((l) => rankVideos(l, aff).slice(0, 14));
  const mixed = diversify(interleave(catBuckets));
  // final feed: for-you first (heavier), then mixed categories, dedupe id+title
  const feedAll = interleave([forYou, mixed, mixed.slice(10)]);
  const seen = new Set(); const feed = [];
  for (const v of feedAll) { const k = normTitle(v.title);
    if (seen.has(v.id) || seen.has(k)) continue; seen.add(v.id); seen.add(k); feed.push(v); }
  const feedDiv = diversify(feed); feed.length = 0; feed.push(...feedDiv);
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
  if (!feed.length) { // partial beats empty: any shelf/category item becomes the feed
    const pool = dedupe([...catLists.flat(), ...personalLists.flat().map((v) => ({ ...v, _cat: 'foryou' }))]);
    feed.push(...diversify(rankVideos(cleanFeed(pool, 'trending'), aff)).slice(0, 40));
  }
  if (!feed.length) { // last resort: one plain search, sequential
    const l = await searchVideos('trending india today', 'view_count').catch(() => []);
    feed.push(...cleanFeed(l, 'trending').slice(0, 24));
  }
  if (!feed.length) { // search dead on both backends — trending endpoints
    try {
      const d = await piped('/trending?region=IN', { usable: (x) => Array.isArray(x) && x.length > 0 });
      feed.push(...cleanFeed(dedupe((Array.isArray(d) ? d : []).map(pVid).filter(Boolean)), 'trending').slice(0, 24));
    } catch {}
  }
  if (!feed.length) {
    try {
      const d = await inv('/api/v1/trending?region=IN');
      feed.push(...cleanFeed(dedupe((Array.isArray(d) ? d : []).map(vid).filter(Boolean)), 'trending').slice(0, 24));
    } catch {}
  }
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
// ---- watch cores: { video, relatedBase } from either backend, then one
// shared assembly (related enrichment + local state) so shapes stay identical.
const qualityCap = () => {
  const conn = (typeof navigator !== 'undefined' && navigator.connection) || {};
  const minDim = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 9999;
  return (conn.saveData || /2g|3g/.test(conn.effectiveType || '') || minDim < 500) ? 480 : 720;
};
const ladderOf = (fmts) => { // best bitrate per height, ascending, 144–1080
  const best = new Map();
  for (const f of fmts) if (f.height >= 144 && f.height <= 1080
    && (!best.has(f.height) || f.bitrate > best.get(f.height).bitrate)) best.set(f.height, f);
  return [...best.values()].sort((a, b) => a.height - b.height);
};
const pickHeight = (ladder) => (ladder.filter((f) => f.height <= qualityCap()).pop() || ladder[0] || {}).height || 0;
async function invWatchCore(id) {
  const d = await inv('/api/v1/videos/' + encodeURIComponent(id), 12000, 1);
  const adaptive = d.adaptiveFormats || [];
  const byHeight = ladderOf(adaptive.filter((f) => String(f.type).startsWith('video/mp4') && f.url && f.qualityLabel)
    .map((f) => ({ height: parseInt(f.qualityLabel) || 0, qualityLabel: f.qualityLabel, url: f.url,
      bitrate: f.bitrate || 0, fps: f.fps || 0, mime: 'video/mp4', codec: '' })));
  const aud = adaptive.filter((f) => String(f.type).startsWith('audio/') && f.url)
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  return {
    video: { id: d.videoId, title: d.title || '', description: d.description || stripHtml(d.descriptionHtml),
      lengthSeconds: d.lengthSeconds || 0, views: d.viewCount || 0, author: d.author || '',
      channelId: d.authorId || '', keywords: d.keywords || [], live: !!d.liveNow,
      category: d.genre || '', publishDate: relDate(d.published) || d.publishedText || '',
      thumbnails: [thumb(d.videoId)], captions: (d.captions || []).map((c) => ({
        lang: c.languageCode || '', name: c.label || '', auto: /auto/i.test(c.label || ''),
        url: c.url ? INV + c.url : '' })),
      codecFamily: '', client: 'invidious', hls: d.hlsUrl || '',
      progressive: byHeight, video: byHeight, activeHeight: pickHeight(byHeight),
      chapters: parseChapters(d.description || stripHtml(d.descriptionHtml)),
      audio: aud ? { url: aud.url } : null },
    relatedBase: dedupe((d.recommendedVideos || []).map(vid).filter(Boolean)),
  };
}
async function pipedWatchCore(id) {
  const d = await piped('/streams/' + encodeURIComponent(id), { timeout: 12000, prio: 1,
    usable: (x) => !!x && (((x.videoStreams || []).some((f) => f.url)) || !!x.hls) });
  const desc = stripHtml(d.description || '');
  const fmt = (f, fallbackHeight) => ({ height: Number(f.height) || parseInt(f.quality) || fallbackHeight,
    qualityLabel: (Number(f.height) || parseInt(f.quality) || fallbackHeight) + 'p', url: f.url,
    bitrate: Number(f.bitrate) || 0, fps: Number(f.fps) || 0, mime: 'video/mp4', codec: '' });
  const mp4 = (d.videoStreams || []).filter((f) => f.url && String(f.mimeType || '').startsWith('video/mp4'));
  const adaptive = ladderOf(mp4.filter((f) => f.videoOnly).map((f) => fmt(f, 0)));
  // Muxed (picture+sound) streams — often just 360p, sometimes height-less
  // (LBRY): those become the progressive ladder when no separate audio
  // exists, so the player must NOT start a companion audio element for them.
  const muxed = ladderOf(mp4.filter((f) => !f.videoOnly).map((f) => fmt(f, 360)));
  const aud = (d.audioStreams || []).filter((f) => f.url)
    .sort((a, b) => ((String(b.mimeType).startsWith('audio/mp4') ? 1 : 0) - (String(a.mimeType).startsWith('audio/mp4') ? 1 : 0))
      || ((Number(b.bitrate) || 0) - (Number(a.bitrate) || 0)))[0];
  const progressive = aud ? (adaptive.length ? adaptive : muxed) : (muxed.length ? muxed : adaptive);
  const chapters = (d.chapters || []).map((c) => ({ t: Number(c.start) || 0, label: String(c.title || '').slice(0, 80) }))
    .filter((c) => c.label);
  return {
    video: { id, title: d.title || '', description: desc,
      lengthSeconds: Math.max(0, Number(d.duration) || 0), views: Number(d.views) || 0, author: d.uploader || '',
      channelId: pChannelId(d.uploaderUrl), keywords: d.tags || [], live: !!d.livestream,
      category: d.category || '',
      publishDate: relDate(Number(d.uploaded) > 0 ? Number(d.uploaded) / 1000 : d.uploadDate) || '',
      thumbnails: [thumb(id)], captions: (d.subtitles || []).map((c) => ({
        lang: c.code || '', name: c.name || '', auto: !!c.autoGenerated, url: c.url || '' })),
      codecFamily: '', client: 'piped', hls: d.hls || '',
      progressive, video: adaptive, activeHeight: pickHeight(progressive),
      chapters: chapters.length >= 3 ? chapters : parseChapters(desc),
      audio: aud ? { url: aud.url } : null },
    relatedBase: dedupe((d.relatedStreams || []).map(pVid).filter(Boolean)),
  };
}
async function assembleWatch(id, { video, relatedBase }) {
  // Time-boxed: relatedBase alone is a fine Up-next; enrichment queued
  // behind a home-feed refresh must never hold the player/title hostage.
  const [sameCh, topic] = await Promise.race([
    Promise.all([
      video.channelId ? channelVideos(video.channelId).catch(() => []) : Promise.resolve([]),
      searchVideos(keywords(video.title || '') || video.title || '').catch(() => []),
    ]),
    new Promise((res) => setTimeout(() => res([[], []]), 1200)),
  ]);
  const related = diversify(rankVideos(dedupe([...relatedBase, ...sameCh.slice(0, 8), ...topic.slice(0, 8)])
    .filter((v) => v.id !== id && !SPAM.test(v.title)), affinity())).slice(0, 24);
  return {
    video, related, comments: { token: '1', count: '' },
    subscribed: db.subscriptions.some((s) => s.id === video.channelId),
    liked: db.likes.some((s) => s.id === id), disliked: db.dislikes.some((s) => s.id === id),
    bell: db.bell[video.channelId] || 'all',
    saved: db.saved.some((s) => s.id === id),
    position: (db.history.find((h) => h.id === id) || {}).position || 0,
  };
}
// Last-good home/explore in localStorage: a dead source must show the
// previous feed, never a bare "answered 500" error screen.
const lastGood = {
  get(k) { try { return JSON.parse(localStorage.getItem('vidze-last-' + k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('vidze-last-' + k, JSON.stringify(v)); } catch {} },
};
const hasItems = (d) => !!(d && ((d.feed || []).length || (d.shelves || []).some((s) => (s.items || []).length)));
async function withStale(k, fn, empty) {
  const stale0 = lastGood.get(k);
  if (stale0 && hasItems(stale0)) {
    // Instant paint from last good feed; refresh in background for next open.
    fn().then((d) => { if (hasItems(d)) lastGood.set(k, d); }).catch(() => {});
    return stale0;
  }
  try {
    const d = await fn();
    if (hasItems(d)) { lastGood.set(k, d); return d; }
    return lastGood.get(k) || d; // empty result: stale beats blank
  } catch (e) {
    const stale = lastGood.get(k);
    if (stale) return stale;
    if (empty) return empty; // first run + source down: retry UI, not 500 box
    throw e;
  }
}
export const api = {
  health: async () => ({ ok: true, visitor: true, search: true, proxy: false, version: 1 }),
  state: async () => structuredClone({ settings: db.settings, history: db.history.slice(0, 200),
    subscriptions: db.subscriptions, playlists: db.playlists, saved: db.saved,
    likes: db.likes, dislikes: db.dislikes, bell: db.bell, queue: db.queue, notifications: db.notifications.slice(0, 50) }),
  categoryFeed,
  home: () => withStale('home', () => cached('home:' + (db.history[0]?.id || '') + ':' + db.subscriptions.map((x) => x.id).join(',') + ':' + db.likes.length, 10 * 60e3, buildHome),
    { feed: [], forYou: [], shelves: [], continueWatching: [], shorts: [], personalized: false }),
  explore: () => withStale('explore', () => cached('explore', 10 * 60e3, () => shelves([
    ['Music', 'music video official'], ['Gaming', 'gaming'],
    ['Movies', 'movie trailer'], ['News', 'india news today'],
    ['Sports', 'cricket highlights'], ['Learning', 'lecture hindi'],
    ['Podcasts', 'podcast hindi'], ['Science', 'science explained'],
  ])), { shelves: [] }),
  trending: async () => {
    const shelf = await shelfOf('Trending', 'trending india');
    if (!shelf.items.length) { // both search backends empty — Piped trending shelf
      try {
        const d = await piped('/trending?region=IN', { usable: (x) => Array.isArray(x) && x.length > 0 });
        shelf.items = dedupe((Array.isArray(d) ? d : []).map(pVid).filter(Boolean)).slice(0, 12);
      } catch {}
    }
    return { shelves: [shelf] };
  },
  search: async (q, filter = 'all') => {
    if (q && filter === 'all') {
      db.searchHistory = [{ q, at: Date.now() }, ...(db.searchHistory || []).filter((x) => x.q.toLowerCase() !== q.toLowerCase())].slice(0, 30);
      save();
    }
    const sort = filter === 'views' ? 'view_count' : filter === 'newest' ? 'upload_date' : 'relevance';
    if (filter === 'channels') {
      const items = await backendCall('data',
        async () => {
          const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=channel&region=IN`);
          return dedupe((Array.isArray(d) ? d : []).map((c) => ({
            type: 'channel', id: c.authorId, title: c.author || '',
            channel: { id: c.authorId, name: c.author || '', handle: '' },
            thumb: lastThumb(c.authorThumbnails), duration: '', durationSec: 0,
            views: '', published: '', badges: [], live: false, description: c.description || '',
            count: '', subs: c.subCount ? Number(c.subCount).toLocaleString('en-IN') + ' subscribers' : '',
            videos: c.videoCount ? c.videoCount + ' videos' : '' })));
        },
        async () => {
          const d = await piped(`/search?q=${encodeURIComponent(q)}&filter=channels`,
            { usable: (x) => ((x && x.items) || []).length > 0 });
          return dedupe(((d && d.items) || []).map((c) => {
            const cid = pChannelId(c.url);
            return { type: 'channel', id: cid, title: c.name || '',
              channel: { id: cid, name: c.name || '', handle: '' },
              thumb: c.thumbnail || '', duration: '', durationSec: 0,
              views: '', published: '', badges: [], live: false, description: c.description || '',
              count: '', subs: c.subscribers > 0 ? Number(c.subscribers).toLocaleString('en-IN') + ' subscribers' : '',
              videos: c.videos > 0 ? c.videos + ' videos' : '' };
          }));
        },
        (list) => list.length > 0);
      return { query: q, filter, token: '', shorts: [], items };
    }
    if (filter === 'playlists') {
      const items = await backendCall('data',
        async () => {
          const d = await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=playlist&region=IN`);
          return dedupe((Array.isArray(d) ? d : []).map((p) => ({
            type: 'playlist', id: p.playlistId, title: p.title || '',
            channel: { id: p.authorId || '', name: p.author || '', handle: '' },
            thumb: p.playlistThumbnail || '', duration: '', durationSec: 0, views: '', published: '',
            badges: [], live: false, description: '', count: p.videoCount ? p.videoCount + ' videos' : '',
            subs: '', videos: '' })));
        },
        async () => {
          const d = await piped(`/search?q=${encodeURIComponent(q)}&filter=playlists`,
            { usable: (x) => ((x && x.items) || []).length > 0 });
          return dedupe(((d && d.items) || []).map((p) => ({
            type: 'playlist', id: pId(p.url, 'list'), title: p.name || '',
            channel: { id: pChannelId(p.uploaderUrl), name: p.uploaderName || '', handle: '' },
            thumb: p.thumbnail || '', duration: '', durationSec: 0, views: '', published: '',
            badges: [], live: false, description: '', count: p.videos > 0 ? p.videos + ' videos' : '',
            subs: '', videos: '' })));
        },
        (list) => list.length > 0);
      return { query: q, filter, token: '', shorts: [], items };
    }
    let items = await searchVideos(filter === 'live' ? q + ' live' : q, sort);
    if (filter === 'live') items = items.filter((v) => v.live);
    if (filter === 'all' || filter === 'videos') {
      // YT-like rank: relevance position + views + recency + your affinity
      const aff = affinity(), hid = hiddenIds();
      items = items.filter((v) => !hid.has(v.id)).map((v, i) => ({ ...v,
        _rank: (items.length - i) * 0.35 + scoreVideo(v, aff) })).sort((a, b) => b._rank - a._rank);
    }
    if (filter === 'views') items = [...items].sort((a, b) => (b.viewsNum || 0) - (a.viewsNum || 0));
    if (filter === 'newest') items = [...items].sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0));
    return { query: q, filter, items, token: '',
      shorts: items.filter((v) => v.durationSec > 0 && v.durationSec <= 60).slice(0, 10) };
  },
  suggest: async (q) => {
    const own = (db.searchHistory || []).map((x) => x.q)
      .filter((x) => x.toLowerCase().includes(q.toLowerCase()) && x.toLowerCase() !== q.toLowerCase());
    try {
      const remote = await backendCall('data',
        async () => (await inv(`/api/v1/search/suggestions?q=${encodeURIComponent(q)}`, 6000)).suggestions || [],
        async () => {
          const d = await piped(`/suggestions?query=${encodeURIComponent(q)}`,
            { timeout: 6000, usable: (x) => Array.isArray(x) && x.length > 0 });
          return Array.isArray(d) ? d.filter((s) => typeof s === 'string') : [];
        },
        (list) => list.length > 0);
      return { suggestions: [...new Set([...own, ...remote])].slice(0, 8) };
    } catch { return { suggestions: own.slice(0, 8) }; }
  },
  watch: async (id) => {
    // Hedged race + retry rounds (2026-12-12: Invidious /videos intermittently
    // 500s while Piped /streams bot-blocks some videos with 500 — sequential
    // single-shot fallback surfaced "YouTube source answered 500" even though
    // Invidious answered 200 moments later). Primary starts immediately,
    // secondary hedges in after 4s or on primary failure; first usable wins.
    // Both fail -> another round after backoff, up to 3 rounds.
    const usable = (c) => c && c.video && (c.video.progressive.length > 0 || !!c.video.hls);
    const pref = backendPref.streams;
    const order = pref && pref.name === 'piped' && Date.now() < pref.until
      ? [['piped', () => pipedWatchCore(id)], ['inv', () => invWatchCore(id)]]
      : [['inv', () => invWatchCore(id)], ['piped', () => pipedWatchCore(id)]];
    let lastErr, unusable;
    for (let round = 0; round < 3; round++) {
      if (round) await new Promise((res) => setTimeout(res, 1200 * round));
      const winner = await new Promise((resolve) => {
        let settled = false, started = 0, finished = 0, hedgeTimer = null;
        const done = (val) => { if (!settled) { settled = true; clearTimeout(hedgeTimer); resolve(val); } };
        const start = (i) => {
          if (i >= order.length || settled) return;
          started++;
          const [name, fn] = order[i];
          Promise.resolve().then(fn).then((val) => {
            finished++;
            if (usable(val)) {
              backendPref.streams = { name, until: Date.now() + 5 * 60e3 };
              done(val);
            } else {
              if (unusable === undefined) unusable = val;
              if (started < order.length) { clearTimeout(hedgeTimer); start(started); }
              else if (finished >= order.length) done(null);
            }
          }).catch((e) => {
            finished++; lastErr = e;
            if (started < order.length) { clearTimeout(hedgeTimer); start(started); }
            else if (finished >= order.length) done(null);
          });
        };
        start(0);
        hedgeTimer = setTimeout(() => { if (!settled && started < order.length) start(started); }, 4000);
      });
      if (winner) return assembleWatch(id, winner);
    }
    if (unusable !== undefined) return assembleWatch(id, unusable);
    throw new Error('YouTube source is busy right now (500) — tap Try again in a moment.');
  },
  comments: async (id, _token, sort = 'top') => {
    const comments = await backendCall('data',
      async () => {
        const d = await inv('/api/v1/comments/' + encodeURIComponent(id) + '?sort_by=' + (sort === 'new' ? 'new' : 'top'));
        return (d.comments || []).map((c) => ({ id: c.commentId,
          author: c.author || '', authorId: c.authorId || '',
          authorThumb: lastThumb(c.authorThumbnails), text: c.content || '',
          likes: c.likeCount ? Number(c.likeCount).toLocaleString('en-IN') : '', published: relDate(c.published) || c.publishedText || '' }));
      },
      async () => {
        const d = await piped('/comments/' + encodeURIComponent(id),
          { usable: (x) => ((x && x.comments) || []).length > 0 });
        return ((d && d.comments) || []).map((c) => ({ id: c.commentId,
          author: c.author || '', authorId: pChannelId(c.commentorUrl),
          authorThumb: c.thumbnail || '', text: c.commentText || '',
          likes: c.likeCount ? Number(c.likeCount).toLocaleString('en-IN') : '', published: c.commentedTime || '' }));
      },
      (list) => list.length > 0);
    return { token: '', comments };
  },
  channel: async (id, tab = 'home') => backendCall('data',
    async () => {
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
    async () => {
      const c = await piped('/channel/' + encodeURIComponent(id),
        { usable: (x) => !!x && (!!x.name || ((x.relatedStreams || []).length > 0)) });
      const items = dedupe(((c && c.relatedStreams) || []).map(pVid).filter(Boolean));
      let playlists = [];
      if (tab === 'playlists' && c && c.name) {
        // Piped has no channel-playlists endpoint: playlist search by channel
        // name, kept only when the uploader is this channel.
        try {
          const d = await piped(`/search?q=${encodeURIComponent(c.name)}&filter=playlists`);
          playlists = dedupe(((d && d.items) || [])
            .filter((p) => pChannelId(p.uploaderUrl) === id)
            .map((p) => ({ type: 'playlist', id: pId(p.url, 'list'), title: p.name || '',
              channel: { id, name: c.name || '', handle: '' },
              thumb: p.thumbnail || '', duration: '', durationSec: 0, views: '', published: '',
              badges: [], live: false, description: '',
              count: p.videos > 0 ? p.videos + ' videos' : '', subs: '', videos: '' })));
        } catch {}
      }
      return { channel: { id: (c && c.id) || id, title: (c && c.name) || '', handle: '',
        avatar: (c && c.avatarUrl) || '', banner: (c && c.bannerUrl) || '',
        subs: c && c.subscriberCount > 0 ? Number(c.subscriberCount).toLocaleString('en-IN') + ' subscribers' : '',
        videos: '', joined: '', country: '', description: (c && c.description) || '' },
        items: tab === 'playlists' ? playlists : items,
        shorts: items.filter((v) => v.durationSec > 0 && v.durationSec <= 60),
        shelves: [], token: '', subscribed: db.subscriptions.some((s) => s.id === id) };
    },
    (r) => !!(r.channel.title || r.items.length)),
  continuation: async () => ({ items: [], token: '' }),
  playlist: async (id) => backendCall('data',
    async () => {
      const d = await inv('/api/v1/playlists/' + encodeURIComponent(id));
      const items = dedupe((d.videos || []).map(vid).filter(Boolean));
      return { playlist: { id: d.playlistId, title: d.title || '', description: d.description || '',
        thumb: d.playlistThumbnail || '', author: d.author || '',
        count: items.length + ' videos', channel: { id: d.authorId || '', name: d.author || '' } },
        items, token: '' };
    },
    async () => {
      const d = await piped('/playlists/' + encodeURIComponent(id),
        { usable: (x) => !!x && (((x.relatedStreams || []).length > 0) || !!x.name) });
      const items = dedupe(((d && d.relatedStreams) || []).map(pVid).filter(Boolean));
      return { playlist: { id, title: (d && d.name) || '', description: (d && d.description) || '',
        thumb: (d && d.thumbnailUrl) || '', author: (d && d.uploader) || '',
        count: (d && d.videos > 0 ? d.videos : items.length) + ' videos',
        channel: { id: pChannelId(d && d.uploaderUrl), name: (d && d.uploader) || '' } },
        items, token: '' };
    },
    (r) => r.items.length > 0 || !!r.playlist.title),
  shorts: async (q = '') => ({ items: q ? (await searchVideos(q + ' #shorts', 'relevance').catch(() => [])).filter((v) => v.durationSec > 0 && v.durationSec <= 60).map((v) => ({ ...v, type: 'short' })) : await shortsItems() }),
  subsFeed: async () => {
    const lists = await mapBatch(db.subscriptions.slice(0, 8), 4,
      (s) => channelVideos(s.id).then((l) => l.slice(0, 6)).catch(() => []));
    return { items: dedupe(lists.flat()) };
  },
  setSettings: async (patch) => { Object.assign(db.settings, patch || {}); save(); return { settings: db.settings }; },
  addHistory: async (entry) => {
    if (!entry || !entry.id) return {};
    const rec = { id: entry.id, title: entry.title || '', channel: entry.channel || '',
      channelId: entry.channelId || '', thumb: entry.thumb || '', duration: entry.duration || '',
      durationSec: entry.durationSec || 0, position: Math.max(0, Math.round(entry.position || 0)), at: Date.now() };
    db.history = [rec, ...db.history.filter((h) => h.id !== rec.id)].slice(0, 500); save(); return rec;
  },
  clearHistory: async () => { // resets personalization like YT clear watch history
    db.history = []; db.searchHistory = []; db.seenShorts = []; save(); return { ok: true };
  },
  hideVideo: async (item) => {
    if (!db.hidden.some((h) => h.id === item.id)) db.hidden.unshift(item);
    db.hidden = db.hidden.slice(0, 200); save(); return { hidden: true };
  },
  markShortSeen: async (id) => {
    db.seenShorts = [id, ...(db.seenShorts || []).filter((x) => x !== id)].slice(0, 300); save(); return { ok: true };
  },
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
