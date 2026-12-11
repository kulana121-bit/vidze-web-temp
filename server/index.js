/*
 * VidZe web — server.
 *
 * Zero dependencies: node:http + the modules in this folder. `npm start` and
 * it is up. Two jobs:
 *
 *   1. /api/*  turns YouTube's InnerTube endpoints into the handful of shapes
 *      the UI needs (home shelves, search, watch, channel, playlist, shorts).
 *   2. /api/media proxies googlevideo byte ranges, because those URLs carry no
 *      CORS headers and refuse a request whose headers do not match the client
 *      that minted them.
 */
'use strict';

require('./net').install();

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const it = require('./innertube');
const parse = require('./parse');
const player = require('./player');
const store = require('./store');

const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(__dirname, '..', 'public');

// ---- helpers --------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function fail(res, code, message, extra = {}) {
  sendJson(res, code, { error: message, ...extra });
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** Wrap an async route: one place turns a thrown error into a JSON 500. */
function route(fn) {
  return async (req, res, url, params) => {
    try {
      await fn(req, res, url, params);
    } catch (e) {
      const code = e.code === 'NO_STREAM' ? 502 : 500;
      console.error(`[api] ${url.pathname}:`, e.message);
      if (!res.headersSent) fail(res, code, e.message, e.failures ? { failures: e.failures } : {});
      else res.end();
    }
  };
}

// ---- content shaping ------------------------------------------------------------

/** Attach the fields the cards need, and drop the ones only sorting used. */
function card(v) {
  if (!v) return v;
  return {
    type: v.type,
    id: v.id,
    title: v.title,
    channel: v.channel || { id: '', name: '' },
    thumb: v.thumb || (v.thumbs && v.thumbs.length ? v.thumbs[v.thumbs.length - 1] : ''),
    duration: v.duration || '',
    durationSec: v.durationSec || 0,
    views: v.views || '',
    published: v.published || '',
    badges: v.badges || [],
    live: !!v.live,
    description: v.description || '',
    count: v.count || '',
    subs: v.subs || '',
    videos: v.videos || '',
  };
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const i of items) {
    if (!i || !i.id) continue;
    const k = `${i.type}:${i.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}

// Home fallback shelves. Each is a real search, view-sorted over the past week:
// YouTube's own anonymous home feed is closed to fresh visitors, and a shelf of
// real search results is honest where an invented feed would not be.
const HOME_TOPICS = [
  { title: 'Popular this week', q: 'trending videos', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Music', q: 'new music video', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Gaming', q: 'gameplay walkthrough', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Tech & reviews', q: 'tech review', sp: 'CAMSBAgEEAE%3D' },
  { title: 'News & politics', q: 'news explainer', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Learning', q: 'documentary explained', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Podcasts & talks', q: 'podcast episode', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Movies & trailers', q: 'official trailer', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Cooking', q: 'recipe cooking', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Travel', q: 'travel vlog', sp: 'CAMSBAgEEAE%3D' },
];

const EXPLORE_TOPICS = [
  { title: 'Live now', q: 'live news', sp: 'EgJAAQ%3D%3D' },
  { title: 'Music', q: 'music', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Gaming', q: 'gaming', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Movies', q: 'movie trailer', sp: 'CAMSBAgEEAE%3D' },
  { title: 'News', q: 'breaking news', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Sports', q: 'sports highlights', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Learning', q: 'lecture course', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Podcasts', q: 'podcast', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Fashion & beauty', q: 'fashion beauty', sp: 'CAMSBAgEEAE%3D' },
  { title: 'Science', q: 'science explained', sp: 'CAMSBAgEEAE%3D' },
];

async function topicShelves(topics, perShelf = 12) {
  const results = await Promise.allSettled(topics.map((t) => it.search(t.q, t.sp)));
  const shelves = [];
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    const items = parse
      .collectItems(r.value)
      .filter((x) => x.type === 'video')
      .slice(0, perShelf)
      .map(card);
    if (items.length >= 4) shelves.push({ title: topics[i].title, items });
  });
  return shelves;
}

/** New uploads from the channels this viewer follows. */
async function subscriptionShelf(limit = 4) {
  const subs = store.load().subscriptions.slice(0, limit);
  if (!subs.length) return null;
  const results = await Promise.allSettled(subs.map((s) => it.browse(s.id, 'EgZ2aWRlb3PyBgQKAjoA')));
  const items = [];
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    const sub = subs[i];
    const vids = parse.collectItems(r.value).filter((x) => x.type === 'video').slice(0, 3);
    // A channel's own videos tab carries no byline, so the name comes from the
    // subscription itself rather than from the row.
    for (const v of vids) {
      const c = card(v);
      // Every row here came from this channel's own videos tab, so the byline is
      // known even when the renderer omits it.
      c.channel = { id: sub.id, name: sub.name || c.channel.name, thumb: sub.thumb };
      items.push(c);
    }
  });
  if (!items.length) return null;
  return { title: 'New from your subscriptions', items: items.slice(0, 16) };
}

function historyShelf() {
  const h = store.load().history.slice(0, 12);
  if (!h.length) return null;
  return {
    title: 'Continue watching',
    items: h.map((e) =>
      card({
        type: 'video',
        id: e.id,
        title: e.title,
        channel: { id: e.channelId, name: e.channel },
        thumb: e.thumb,
        duration: e.duration,
        durationSec: e.durationSec,
        views: '',
        published: '',
        progress: e.durationSec ? Math.min(1, (e.position || 0) / e.durationSec) : 0,
      })
    ),
  };
}

// ---- routes ---------------------------------------------------------------------

const ROUTES = [];
const add = (method, pattern, handler) => ROUTES.push({ method, pattern, handler });

add('GET', '/api/health', route(async (req, res) => {
  const v = await it.ensureVisitor();
  let searchOk = false;
  try {
    const r = await it.search('test', 'EgIQAQ%3D%3D');
    searchOk = parse.collectItems(r).length > 0;
  } catch {
    searchOk = false;
  }
  sendJson(res, 200, {
    ok: true,
    visitor: !!v,
    search: searchOk,
    proxy: require('./net').usingProxy,
    version: 1,
  });
}));

add('GET', '/api/state', route(async (req, res) => {
  sendJson(res, 200, store.state());
}));

add('POST', '/api/settings', route(async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, store.updateSettings(body));
}));

add('POST', '/api/history', route(async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, store.addHistory(body) || {});
}));

add('DELETE', '/api/history', route(async (req, res) => {
  store.clearHistory();
  sendJson(res, 200, { ok: true });
}));

add('DELETE', '/api/history/:id', route(async (req, res, url, p) => {
  store.removeHistory(p.id);
  sendJson(res, 200, { ok: true });
}));

add('POST', '/api/subscriptions', route(async (req, res) => {
  const body = await readBody(req);
  const result = store.toggleSubscription(body.channel || body);
  sendJson(res, 200, { ...result, subscriptions: store.load().subscriptions });
}));

add('POST', '/api/saved', route(async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, store.toggleSaved(body.video || body));
}));

add('POST', '/api/like', route(async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, store.toggleLike(body.video || body.id));
}));

add('POST', '/api/playlists', route(async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, store.createPlaylist(body.name));
}));

add('POST', '/api/playlists/:id/items', route(async (req, res, url, p) => {
  const body = await readBody(req);
  const pl = store.playlistAdd(p.id, body.video || body);
  if (!pl) return fail(res, 404, 'playlist not found');
  sendJson(res, 200, pl);
}));

add('DELETE', '/api/playlists/:id/items/:vid', route(async (req, res, url, p) => {
  sendJson(res, 200, store.playlistRemove(p.id, p.vid) || {});
}));

add('DELETE', '/api/playlists/:id', route(async (req, res, url, p) => {
  store.deletePlaylist(p.id);
  sendJson(res, 200, { ok: true });
}));

add('POST', '/api/notifications/read', route(async (req, res) => {
  store.markNotificationsRead();
  sendJson(res, 200, { ok: true });
}));

add('GET', '/api/suggest', route(async (req, res, url) => {
  sendJson(res, 200, { suggestions: await it.suggest(url.searchParams.get('q') || '') });
}));

add('GET', '/api/home', route(async (req, res) => {
  const shelves = [];

  const cont = historyShelf();
  if (cont) shelves.push(cont);

  const subs = await subscriptionShelf().catch(() => null);
  if (subs) shelves.push(subs);

  // The real home feed, when YouTube answers it for this network. Fresh
  // visitors and datacentre addresses get an empty nudge instead, hence the
  // fallback below.
  let personalised = [];
  try {
    const home = await it.browse('FEwhat_to_watch');
    personalised = parse.collectItems(home).filter((i) => i.type === 'video' || i.type === 'short').map(card);
    const homeShelves = parse.collectShelves(home);
    for (const s of homeShelves) {
      const items = s.items.filter((i) => i.type === 'video').map(card);
      if (items.length >= 3) shelves.push({ title: s.title, items: items.slice(0, 16), token: s.token || undefined });
    }
  } catch {
    personalised = [];
  }

  if (personalised.length >= 6 && shelves.length < 3) {
    shelves.push({ title: 'Recommended', items: personalised.slice(0, 20) });
  }

  if (!shelves.some((s) => s.title !== 'Continue watching' && s.title !== 'New from your subscriptions')) {
    const fallback = await topicShelves(HOME_TOPICS);
    shelves.push(...fallback);
  }

  // One video appears once on the page, in the first shelf that claimed it.
  const seen = new Set();
  const cleaned = shelves
    .map((s) => {
      const items = [];
      for (const item of s.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return { ...s, items };
    })
    .filter((s) => s.items.length >= 2);

  sendJson(res, 200, { shelves: cleaned, personalised: personalised.length });
}));

add('GET', '/api/subs-feed', route(async (req, res) => {
  const subs = store.load().subscriptions;
  if (!subs.length) return sendJson(res, 200, { items: [], channels: [] });
  const picked = subs.slice(0, 12);
  const results = await Promise.allSettled(picked.map((s) => it.browse(s.id, 'EgZ2aWRlb3PyBgQKAjoA')));
  const items = [];
  results.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    for (const v of parse.collectItems(r.value).filter((x) => x.type === 'video').slice(0, 4)) items.push(card(v));
  });
  sendJson(res, 200, { items: dedupe(items).slice(0, 60), channels: subs });
}));

add('GET', '/api/explore', route(async (req, res) => {
  const shelves = await topicShelves(EXPLORE_TOPICS);
  sendJson(res, 200, { shelves });
}));

const SEARCH_FILTERS = {
  all: '',
  videos: 'EgIQAQ%3D%3D',
  channels: 'EgIQAg%3D%3D',
  playlists: 'EgIQAw%3D%3D',
  live: 'EgJAAQ%3D%3D',
  movies: 'EgIQBA%3D%3D',
  newest: 'CAISAhAB',
  views: 'CAMSAhAB',
};

add('GET', '/api/search', route(async (req, res, url) => {
  const q = (url.searchParams.get('q') || '').trim();
  const filter = url.searchParams.get('filter') || 'all';
  const token = url.searchParams.get('token') || '';
  if (!q && !token) return fail(res, 400, 'q is required');

  const data = token ? await it.searchContinuation(token) : await it.search(q, SEARCH_FILTERS[filter] || '');
  const items = dedupe(parse.collectItems(data)).map(card);
  const shelves = parse.collectShelves(data)
    .map((s) => ({ title: s.title, items: s.items.map(card) }))
    .filter((s) => s.items.length >= 2);

  // Shorts arrive as their own shelf; the UI renders them as a rail.
  const shorts = items.filter((i) => i.type === 'short');

  sendJson(res, 200, {
    query: q,
    filter,
    items: items.filter((i) => i.type !== 'short'),
    shorts,
    shelves,
    token: parse.findContinuation(data) || '',
  });
}));

add('GET', '/api/watch/:id', route(async (req, res, url, p) => {
  const id = p.id;
  if (!/^[\w-]{6,20}$/.test(id)) return fail(res, 400, 'bad video id');

  const [video, relatedRaw] = await Promise.all([
    player.getVideo(id),
    it.next(id).catch(() => null),
  ]);

  let related = [];
  let commentsToken = '';
  let commentsCount = '';

  if (relatedRaw) {
    related = dedupe(parse.collectItems(relatedRaw))
      .filter((i) => i.type === 'video' || i.type === 'short')
      .filter((i) => i.id !== id)
      .map(card);

    parse.walk(relatedRaw, (o) => {
      const panel = o.engagementPanelSectionListRenderer;
      if (!commentsToken && panel && panel.panelIdentifier === 'engagement-panel-comments-section') {
        parse.walk(panel, (x) => {
          if (!commentsToken && x.continuationItemRenderer && x.continuationItemRenderer.continuationEndpoint &&
            x.continuationItemRenderer.continuationEndpoint.continuationCommand) {
            commentsToken = x.continuationItemRenderer.continuationEndpoint.continuationCommand.token || '';
          }
        });
      }
      const hdr = o.commentsEntryPointHeaderRenderer;
      if (hdr && hdr.commentCount) commentsCount = parse.TEXT(hdr.commentCount);
    });
  }

  const subscribed = store.isSubscribed(video.channelId);
  sendJson(res, 200, {
    video: {
      id: video.id,
      title: video.title,
      description: video.description,
      lengthSeconds: video.lengthSeconds,
      views: video.views,
      author: video.author,
      channelId: video.channelId,
      keywords: video.keywords,
      live: video.live,
      category: video.category,
      publishDate: video.publishDate,
      thumbnails: video.thumbnails,
      captions: video.captions.map((c) => ({ lang: c.lang, name: c.name, auto: c.auto, url: c.url })),
      codecFamily: video.codecFamily,
      client: video.client,
      hls: video.hls,
      progressive: video.progressive,
      video: video.video,
      audio: video.audio,
    },
    related,
    comments: { token: commentsToken, count: commentsCount },
    subscribed,
    liked: store.isLiked(video.id),
    saved: store.load().saved.some((s) => s.id === video.id),
    position: (store.load().history.find((h) => h.id === video.id) || {}).position || 0,
  });
}));

add('GET', '/api/comments/:id', route(async (req, res, url, p) => {
  const token = url.searchParams.get('token');
  if (!token) return fail(res, 400, 'token required');
  let data;
  try {
    data = await it.next(p.id, undefined).then(() => null);
  } catch {
    /* fall through to the direct call */
  }
  try {
    data = await it.postRaw(
      'next',
      {
        context: { client: { ...it.WEB_CLIENT, hl: 'en', gl: 'IN', visitorData: it.getVisitor() } },
        continuation: token,
      },
      { headers: it.webHeaders(it.getVisitor()) }
    );
  } catch (e) {
    return fail(res, 503, 'Comments are not available right now', { detail: String(e.message).slice(0, 120) });
  }

  const comments = [];
  parse.walk(data, (o) => {
    const t = o.commentThreadRenderer;
    if (!t) return;
    const payload = parse.firstOf(t, 'commentEntityPayload');
    if (!payload) return;
    const props = payload.properties || {};
    const author = payload.author || {};
    const toolbar = payload.toolbar || {};
    comments.push({
      id: props.commentId || '',
      text: (props.content && props.content.content) || '',
      author: (author.displayName) || '',
      authorThumb: (author.avatarThumbnailUrl) || '',
      likes: (toolbar.likeCountNotliked || toolbar.likeCountLiked || '').toString(),
      published: (props.publishedTime) || '',
      replies: (toolbar.replyCount || '').toString(),
    });
  });

  sendJson(res, 200, { comments, token: parse.findContinuation(data) || '' });
}));

const CHANNEL_TABS = {
  home: '',
  videos: 'EgZ2aWRlb3PyBgQKAjoA',
  shorts: 'EgZzaG9ydHPyBgUKA5oBAA%3D%3D',
  playlists: 'EglwbGF5bGlzdHPyBgQKAkIA',
  live: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D',
};

add('GET', '/api/channel/:id', route(async (req, res, url, p) => {
  const id = p.id;
  const tab = CHANNEL_TABS[url.searchParams.get('tab') || 'home'] ?? '';
  const data = await it.browse(id, tab || undefined);

  const header = {};
  parse.walk(data, (o) => {
    const c = o.channelMetadataRenderer;
    if (c && !header.id) {
      header.id = c.externalId || id;
      header.title = c.title || '';
      header.description = c.description || '';
      header.avatar = ((c.avatar && c.avatar.thumbnails) || []).slice(-1)[0]?.url || '';
      header.banner = ((c.banner && c.banner.thumbnails) || []).slice(-1)[0]?.url || '';
      header.handle = (c.vanityChannelUrl || '').split('/').pop() || '';
    }
    const a = o.aboutChannelViewModel;
    if (a && !header.subs) {
      header.subs = a.subscriberCountText || '';
      header.videos = a.videoCountText || '';
      header.views = a.viewCountText || '';
      header.joined = a.joinedDateText || '';
      header.country = a.country || '';
    }
    const pv = o.pageHeaderViewModel;
    if (pv && !header.title) {
      header.title = (pv.title && pv.title.dynamicTextViewModel && pv.title.dynamicTextViewModel.text && pv.title.dynamicTextViewModel.text.content) || '';
      const meta = pv.metadata && pv.metadata.contentMetadataViewModel && pv.metadata.contentMetadataViewModel.metadataRows;
      if (Array.isArray(meta)) {
        const parts = meta.flatMap((r) => (r.metadataParts || []).map((x) => parse.TEXT(x.text))).filter(Boolean);
        header.handle = parts[0] || header.handle;
        header.subs = parts[1] || header.subs;
        header.videos = parts[2] || header.videos;
      }
      const av = pv.image && pv.image.decoratedAvatarViewModel && pv.image.decoratedAvatarViewModel.avatar &&
        pv.image.decoratedAvatarViewModel.avatar.avatarViewModel && pv.image.decoratedAvatarViewModel.avatar.avatarViewModel.image;
      if (av && av.sources) header.avatar = av.sources.slice(-1)[0].url;
      const bn = pv.banner && pv.banner.imageBannerViewModel && pv.banner.imageBannerViewModel.image && pv.banner.imageBannerViewModel.image.sources;
      if (bn) header.banner = bn.slice(-1)[0].url;
    }
  });

  const items = dedupe(parse.collectItems(data)).map(card);
  const shelves = parse.collectShelves(data)
    .map((s) => ({ title: s.title, items: s.items.map(card) }))
    .filter((s) => s.items.length >= 2);

  sendJson(res, 200, {
    channel: {
      id,
      title: header.title || '',
      handle: header.handle || '',
      avatar: header.avatar || '',
      banner: header.banner || '',
      subs: header.subs || '',
      videos: header.videos || '',
      views: header.views || '',
      joined: header.joined || '',
      country: header.country || '',
      description: header.description || '',
    },
    tab: url.searchParams.get('tab') || 'home',
    items: items.filter((i) => i.type !== 'short' || tab === 'shorts'),
    shorts: items.filter((i) => i.type === 'short'),
    shelves,
    token: parse.findContinuation(data) || '',
    subscribed: store.isSubscribed(id),
  });
}));

add('GET', '/api/continuation', route(async (req, res, url) => {
  const token = url.searchParams.get('token');
  if (!token) return fail(res, 400, 'token required');
  const data = await it.browseContinuation(token);
  sendJson(res, 200, {
    items: dedupe(parse.collectItems(data)).map(card),
    shelves: parse.collectShelves(data).map((s) => ({ title: s.title, items: s.items.map(card) })),
    token: parse.findContinuation(data) || '',
  });
}));

add('GET', '/api/playlist/:id', route(async (req, res, url, p) => {
  const raw = p.id;
  const browseId = raw.startsWith('VL') ? raw : `VL${raw}`;
  const data = await it.browse(browseId);

  let title = '';
  let author = '';
  let thumb = '';
  let count = '';
  let description = '';

  parse.walk(data, (o) => {
    const h = o.playlistHeaderRenderer;
    if (h && !title) {
      title = parse.TEXT(h.title);
      author = parse.TEXT(h.ownerText);
      thumb = parse.pickThumb((h.playlistHeaderRenderer && []) || (h.thumbnail && h.thumbnail.thumbnails) || []);
      count = parse.TEXT(h.numVideosText);
      description = parse.TEXT(h.descriptionText);
    }
    const ph = o.pageHeaderViewModel;
    if (ph && !title) {
      title = parse.TEXT(ph.title);
      const meta = ph.metadata && ph.metadata.contentMetadataViewModel && ph.metadata.contentMetadataViewModel.metadataRows;
      if (Array.isArray(meta)) {
        const parts = meta.flatMap((r) => (r.metadataParts || []).map((x) => parse.TEXT(x.avatarStack) || parse.TEXT(x.text))).filter(Boolean);
        for (const part of parts) {
          if (/video|song|episode/i.test(part)) count = part;
          else if (!author) author = part;
        }
      }
      const img = ph.image && ph.image.imageBannerViewModel && ph.image.imageBannerViewModel.image && ph.image.imageBannerViewModel.image.sources;
      if (img) thumb = img.slice(-1)[0].url;
      const desc = parse.firstOf(ph, 'description');
      description = parse.TEXT(desc) || description;
    }
  });

  const items = dedupe(parse.collectItems(data))
    .filter((i) => i.type === 'video')
    .map(card);

  sendJson(res, 200, {
    playlist: {
      id: raw.replace(/^VL/, ''),
      title: title || 'Playlist',
      author,
      thumb: thumb || (items[0] && items[0].thumb) || '',
      count: count || `${items.length} videos`,
      description,
    },
    items,
    token: parse.findContinuation(data) || '',
  });
}));

add('GET', '/api/shorts', route(async (req, res, url) => {
  const q = url.searchParams.get('q') || '';
  // Shorts are only offered inside *unfiltered* results — the video-type filter
  // (sp=EgIQAQ) drops the Shorts shelf entirely.
  const queries = q ? [q] : ['funny', 'dance', 'workout', 'motivation', 'cat', 'lofi hip hop'];
  const results = await Promise.allSettled(queries.map((x) => it.search(x)));
  const items = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    const shorts = parse.collectItems(r.value).filter((i) => i.type === 'short');
    for (const s of shorts) items.push(card(s));
  }
  sendJson(res, 200, { items: dedupe(items).slice(0, 40) });
}));

add('GET', '/api/trending', route(async (req, res) => {
  const shelves = await topicShelves(HOME_TOPICS.slice(0, 6));
  sendJson(res, 200, { shelves });
}));

add('GET', '/api/captions', route(async (req, res, url) => {
  const raw = url.searchParams.get('u');
  if (!raw) return fail(res, 400, 'u is required');
  let target;
  try {
    target = new URL(raw);
  } catch {
    return fail(res, 400, 'bad url');
  }
  if (!/(^|\.)youtube\.com$/i.test(target.hostname)) return fail(res, 400, 'host not allowed');
  target.searchParams.set('fmt', 'json3');

  const upstream = await fetch(target.toString(), {
    headers: { 'user-agent': it.WEB_UA, 'accept-language': 'en' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!upstream.ok) return fail(res, 502, `captions ${upstream.status}`);
  const json = await upstream.json().catch(() => null);
  if (!json) return fail(res, 502, 'captions were not JSON');

  const cues = [];
  for (const ev of json.events || []) {
    if (!ev.segs) continue;
    const text = ev.segs.map((s) => s.utf8 || '').join('').replace(/\n+/g, ' ').trim();
    if (!text) continue;
    const start = (ev.tStartMs || 0) / 1000;
    cues.push({ start, end: start + (ev.dDurationMs || 2000) / 1000, text });
  }
  sendJson(res, 200, cues);
}));

// ---- media proxy ----------------------------------------------------------------

const MEDIA_HOST_OK = /(^|\.)googlevideo\.com$/i;
// Extra hosts the media proxy may fetch from — a self-hosted mirror, or a test
// server. Comma-separated; empty by default so this never becomes an open proxy.
const EXTRA_MEDIA_HOSTS = (process.env.VIDZE_MEDIA_HOSTS || '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

add('GET', '/api/media', route(async (req, res, url) => {
  const raw = url.searchParams.get('u');
  if (!raw) return fail(res, 400, 'u is required');
  let target;
  try {
    target = new URL(raw);
  } catch {
    return fail(res, 400, 'bad url');
  }
  // Only googlevideo (plus anything explicitly allowed). Otherwise this is an open proxy.
  if (!MEDIA_HOST_OK.test(target.hostname) && !EXTRA_MEDIA_HOSTS.includes(target.hostname.toLowerCase())) {
    return fail(res, 400, 'host not allowed');
  }

  // Dress the fetch as the client that minted the URL: googlevideo compares
  // `c=`/`cver=` in the URL with the headers of the request for the bytes.
  const c = player.forStreamUrl(raw);
  const headers = {
    ...player.mediaHeaders(c),
    accept: '*/*',
    'accept-encoding': 'identity',
  };
  const range = req.headers.range;
  if (range) headers.range = range;

  let upstream;
  try {
    upstream = await fetch(target.toString(), { headers, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    // googlevideo is unreachable or refused the headers. Say so plainly: the
    // player falls back to the progressive stream on a non-2xx.
    return fail(res, 502, 'The video host could not be reached from this machine.', {
      detail: String(e.message).slice(0, 120),
    });
  }

  const out = {
    'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
    'cache-control': 'private, max-age=3600',
  };
  for (const h of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const v = upstream.headers.get(h);
    if (v) out[h] = v;
  }
  if (url.searchParams.get('download')) {
    out['content-disposition'] = `attachment; filename="${(url.searchParams.get('name') || 'video').replace(/[^\w.\-]/g, '_')}.mp4"`;
  }

  res.writeHead(upstream.status, out);
  if (!upstream.body) return res.end();
  const reader = upstream.body.getReader();
  const pump = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) await new Promise((r) => res.once('drain', r));
    }
    res.end();
  };
  pump().catch(() => res.destroy());
}));

// ---- static ---------------------------------------------------------------------

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA fallback: any unknown path renders the shell and the router decides.
      fs.readFile(path.join(PUBLIC, 'index.html'), (e2, buf) => {
        if (e2) {
          res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
          return;
        }
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
        res.end(buf);
      });
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---- dispatcher -----------------------------------------------------------------

function matchRoute(method, pathname) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const parts = r.pattern.split('/');
    const got = pathname.split('/');
    if (parts.length !== got.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].startsWith(':')) params[parts[i].slice(1)] = decodeURIComponent(got[i]);
      else if (parts[i] !== got[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { handler: r.handler, params };
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  res.setHeader('x-content-type-options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,range',
    });
    return res.end();
  }

  if (url.pathname.startsWith('/api/')) {
    const hit = matchRoute(req.method, url.pathname);
    if (!hit) return fail(res, 404, `no route for ${req.method} ${url.pathname}`);
    return hit.handler(req, res, url, hit.params);
  }

  serveStatic(req, res, url.pathname);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use.\n  Start on another one:  PORT=5174 npm start\n`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, HOST, async () => {
  const v = await it.ensureVisitor().catch(() => null);
  console.log(`\n  VidZe web  →  http://${HOST}:${PORT}`);
  console.log(`  visitor id: ${v ? 'ok' : 'unavailable (search still works)'}`);
  console.log(`  proxy: ${require('./net').usingProxy ? 'yes' : 'no'}\n`);
});

module.exports = server;
