/*
 * VidZe web — InnerTube transport.
 *
 * Ported from UpZe (com.ravi.musicspot.yt.Innertube / PlayerClient), which is
 * itself a port of OpenTune 1.0.4's innertube client (GPL-3.0-or-later).
 * Same three things UpZe sends on every call, kept together on purpose:
 *
 *   1. a client identity in the request body  (context.client)
 *   2. the matching User-Agent on the socket
 *   3. the visitor id, both in the body and in x-goog-visitor-id
 *
 * UpZe talks to music.youtube.com (WEB_REMIX). VidZe is a *video* surface, so
 * browse/search/next go to www.youtube.com as the WEB client; only the player
 * endpoint uses the device clients, exactly as UpZe's StreamResolver does.
 */
'use strict';

const YT_BASE = 'https://www.youtube.com';
const API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';

const WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

const WEB_CLIENT = {
  clientName: 'WEB',
  clientVersion: '2.20240708.00.00',
};

// Region/language of the browse context. Overridable from settings.
const region = { gl: 'IN', hl: 'en' };

function webHeaders(visitorData, extra = {}) {
  const h = {
    'content-type': 'application/json',
    'user-agent': WEB_UA,
    origin: YT_BASE,
    'x-youtube-client-name': '1',
    'x-youtube-client-version': WEB_CLIENT.clientVersion,
    'accept-language': 'en-US,en;q=0.9',
    ...extra,
  };
  if (visitorData) h['x-goog-visitor-id'] = visitorData;
  return h;
}

/** In-memory TTL cache. Browse responses are large and rarely change inside a minute. */
class TTLCache {
  constructor(max = 200, ttlMs = 60_000) {
    this.max = max;
    this.ttl = ttlMs;
    this.map = new Map();
  }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() > e.exp) {
      this.map.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k, v, ttl = this.ttl) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    this.map.set(k, { v, exp: Date.now() + ttl });
  }
}

const cache = new TTLCache(300, 90_000);
const playerCache = new TTLCache(120, 25 * 60_000);

let visitor = null;
let visitorAt = 0;
let visitorPromise = null;

/**
 * Visitor id, from sw.js_data — the same source UpZe reads, and single-flight
 * for the same reason: a cold home page asks for a dozen shelves at once and
 * each would otherwise fetch its own id.
 */
async function ensureVisitor(force = false) {
  if (!force && visitor && Date.now() - visitorAt < 6 * 3600_000) return visitor;
  if (visitorPromise) return visitorPromise;
  visitorPromise = (async () => {
    try {
      const res = await fetch(`${YT_BASE}/sw.js_data`, {
        headers: { 'user-agent': WEB_UA, 'accept-language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(12_000),
      });
      const text = await res.text();
      const m = text.match(/"(Cgt[A-Za-z0-9_\-%]+)"/);
      if (m) {
        visitor = m[1];
        visitorAt = Date.now();
      }
    } catch {
      /* a missing visitor id is not fatal: search still answers */
    } finally {
      visitorPromise = null;
    }
    return visitor;
  })();
  return visitorPromise;
}

function setVisitor(v) {
  visitor = v || null;
  visitorAt = Date.now();
}

function getVisitor() {
  return visitor;
}

async function postRaw(endpoint, body, { headers, host = YT_BASE, timeout = 20_000 } = {}) {
  const url = `${host}/youtubei/v1/${endpoint}?key=${API_KEY}&prettyPrint=false`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`innertube ${endpoint} ${res.status}: ${text.slice(0, 180)}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`innertube ${endpoint}: response was not JSON`);
  }
}

/** One browse/search/next call with the WEB client. */
async function post(endpoint, body, { ttl, cacheKey } = {}) {
  const key = cacheKey || `${endpoint}:${JSON.stringify(body)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const vd = await ensureVisitor();
  const payload = {
    ...body,
    context: {
      client: { ...WEB_CLIENT, ...region, visitorData: vd || undefined },
      user: { lockedSafetyMode: false },
      request: { useSsl: true },
    },
  };
  const json = await postRaw(endpoint, payload, { headers: webHeaders(vd) });
  cache.set(key, json, ttl);
  return json;
}

// ---- endpoints ------------------------------------------------------------------

const browse = (browseId, params) =>
  post('browse', params ? { browseId, params } : { browseId }, { cacheKey: `browse:${browseId}:${params || ''}` });

const browseContinuation = (token) =>
  post('browse', { continuation: token }, { cacheKey: `bct:${token}` });

const search = (query, params) =>
  post('search', params ? { query, params } : { query }, { cacheKey: `search:${query}:${params || ''}` });

const searchContinuation = (token) =>
  post('search', { continuation: token }, { cacheKey: `sct:${token}` });

const next = (videoId, playlistId) =>
  post(
    'next',
    { videoId, ...(playlistId ? { playlistId } : {}), contentCheckOk: true, racyCheckOk: true },
    { cacheKey: `next:${videoId}:${playlistId || ''}`, ttl: 45_000 }
  );

/** Search suggestions. Google's public completion endpoint, no key, no login. */
async function suggest(input) {
  const q = String(input || '').trim();
  if (!q) return [];
  const key = `sug:${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const res = await fetch(
      `https://suggestqueries.google.com/complete/search?client=youtube&ds=yt&hl=en&q=${encodeURIComponent(q)}`,
      { headers: { 'user-agent': WEB_UA }, signal: AbortSignal.timeout(6000) }
    );
    const text = await res.text();
    const start = text.indexOf('(');
    const end = text.lastIndexOf(')');
    const arr = JSON.parse(text.slice(start + 1, end));
    const out = (arr[1] || []).map((x) => (Array.isArray(x) ? x[0] : String(x))).slice(0, 10);
    cache.set(key, out, 10 * 60_000);
    return out;
  } catch {
    return [];
  }
}

module.exports = {
  API_KEY,
  YT_BASE,
  WEB_UA,
  WEB_CLIENT,
  region,
  webHeaders,
  TTLCache,
  cache,
  playerCache,
  postRaw,
  browse,
  browseContinuation,
  search,
  searchContinuation,
  next,
  suggest,
  ensureVisitor,
  setVisitor,
  getVisitor,
};
