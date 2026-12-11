/*
 * VidZe web — renderer parsers.
 *
 * YouTube's browse/search/next responses are a tree of *Renderer objects with
 * no schema. Three shapes matter for a video surface, and each one arrives in
 * more than one flavour:
 *
 *   videoRenderer        classic grid/list item (search, shelves)
 *   lockupViewModel      the newer item YouTube now uses in watch-next and on
 *                        channel tabs — no `videoRenderer` anywhere in it
 *   shortsLockupViewModel a Short, which carries no duration and no channel
 *
 * Everything here returns the same small model so the UI never branches on
 * which flavour a row happened to arrive in.
 */
'use strict';

const TEXT = (o) => {
  if (!o) return '';
  if (typeof o === 'string') return o;
  if (o.simpleText) return o.simpleText;
  if (o.content) return o.content;
  if (Array.isArray(o.runs)) return o.runs.map((r) => r.text || '').join('');
  // pageHeaderViewModel-era wrappers
  if (o.dynamicTextViewModel) return TEXT(o.dynamicTextViewModel.text);
  if (o.avatarStackViewModel) return TEXT(o.avatarStackViewModel.text);
  if (o.text) return TEXT(o.text);
  return '';
};

/** First non-empty string anywhere under a node — the escape hatch for shapes
 *  YouTube renames every few months (pageHeaderViewModel, metadataRows, ...). */
function textOf(node, keys = ['text', 'title', 'content', 'simpleText', 'description']) {
  for (const k of keys) {
    const v = node && node[k];
    const t = TEXT(v);
    if (t) return t;
  }
  return '';
}

/** Best thumbnail: the widest one, so a grid card is not upscaled from 168px. */
function pickThumb(thumbs) {
  if (!Array.isArray(thumbs) || !thumbs.length) return '';
  let best = thumbs[0];
  for (const t of thumbs) {
    if ((t.width || 0) > (best.width || 0)) best = t;
  }
  return best.url || '';
}

function thumbFrom(obj) {
  if (!obj) return '';
  const t = obj.thumbnail || obj.thumbnails;
  if (!t) return '';
  return pickThumb(t.thumbnails || t);
}

function allThumbs(obj) {
  const t = obj && (obj.thumbnail || obj.thumbnails);
  const list = (t && (t.thumbnails || t)) || [];
  return Array.isArray(list) ? list.map((x) => x.url).filter(Boolean) : [];
}

/** "12:45" / "1:02:03" → seconds. */
function durationToSeconds(text) {
  if (!text) return 0;
  const parts = String(text).trim().split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/** "1,234,567 views" → 1234567. Used for sorting, never displayed. */
function viewsToNumber(text) {
  if (!text) return 0;
  const s = String(text).toLowerCase().replace(/,/g, '');
  const m = s.match(/([\d.]+)\s*([kmb])?/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1;
  return Math.round(n * mult);
}

/** Walk every object in the tree, depth-first, in document order. */
function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, fn);
    return;
  }
  fn(node);
  for (const key of Object.keys(node)) walk(node[key], fn);
}

function firstOf(node, key) {
  let found = null;
  walk(node, (o) => {
    if (!found && o[key] !== undefined) found = o[key];
  });
  return found;
}

/** endpoint → channel id, from any of the shapes YouTube uses. */
function channelFromEndpoint(ep) {
  if (!ep) return null;
  // The endpoint may sit on the node itself or on any of its runs: ownerText is
  // usually { runs: [ { navigationEndpoint: { browseEndpoint } } ] }.
  const candidates = [ep];
  if (Array.isArray(ep.runs)) candidates.push(...ep.runs);
  for (const c of candidates) {
    const browse = c && (c.browseEndpoint || (c.navigationEndpoint && c.navigationEndpoint.browseEndpoint));
    const id = browse && browse.browseId;
    if (id && String(id).startsWith('UC')) return { id, handle: browse.canonicalBaseUrl || '' };
  }
  return null;
}

// ---- item normalisers -----------------------------------------------------------

function fromVideoRenderer(v) {
  const ch = channelFromEndpoint(v.longBylineText) || channelFromEndpoint(v.ownerText) || {};
  const durationText = TEXT(v.lengthText);
  return {
    type: 'video',
    id: v.videoId,
    title: TEXT(v.title),
    channel: { id: ch.id || '', name: TEXT(v.ownerText) || TEXT(v.longBylineText), handle: ch.handle || '' },
    thumb: pickThumb((v.thumbnail && v.thumbnail.thumbnails) || []),
    thumbs: allThumbs(v.thumbnail),
    duration: durationText,
    durationSec: durationToSeconds(durationText),
    views: TEXT(v.viewCountText) || TEXT(v.shortViewCountText),
    viewsNum: viewsToNumber(TEXT(v.viewCountText) || TEXT(v.shortViewCountText)),
    published: TEXT(v.publishedTimeText),
    description: TEXT(v.detailedMetadataSnippets && v.detailedMetadataSnippets[0] && v.detailedMetadataSnippets[0].snippetText),
    badges: (v.badges || []).map((b) => TEXT(b.metadataBadgeRenderer && b.metadataBadgeRenderer.label)).filter(Boolean),
    live: !!(v.badges || []).some((b) => /LIVE/i.test(TEXT(b.metadataBadgeRenderer && b.metadataBadgeRenderer.label))),
  };
}

/**
 * lockupViewModel — the modern one. Content id is on the root, the title and
 * the byline live under metadata.lockupMetadataViewModel, and the duration is
 * a thumbnail overlay badge.
 */
function fromLockup(l) {
  const meta = (l.metadata && l.metadata.lockupMetadataViewModel) || {};
  const contentType = l.contentType || '';
  const contentId = l.contentId || '';

  let duration = '';
  walk(l.contentImage, (o) => {
    const b = o.thumbnailBadgeViewModel;
    if (!duration && b && b.text && /^\d+(:\d+)+$/.test(b.text)) duration = b.text;
  });

  const rows = (meta.metadata && meta.metadata.contentMetadataViewModel && meta.metadata.contentMetadataViewModel.metadataRows) || [];
  const parts = [];
  for (const row of rows) for (const p of row.metadataParts || []) {
    const t = TEXT(p.text);
    if (t) parts.push({ text: t, label: p.accessibilityLabel || '' });
  }
  // Rows are positional only on a search grid. On a channel tab the first row
  // is the view count and there is no byline at all, so classify instead of
  // indexing — otherwise "975K views" becomes a channel name.
  let byline = '';
  let views = '';
  let published = '';
  for (const part of parts) {
    const t = part.text;
    if (!t) continue;
    if (/view|watching|no views/i.test(t) || /^[\d.,]+\s*[KMB]?$/i.test(t)) {
      if (!views) views = t;
    } else if (/ago$|^streamed|^premiered|^scheduled/i.test(t)) {
      if (!published) published = t;
    } else if (!byline) {
      byline = t;
    }
  }

  let channelId = '';
  walk(l.metadata, (o) => {
    if (!channelId && o.browseEndpoint && String(o.browseEndpoint.browseId || '').startsWith('UC')) {
      channelId = o.browseEndpoint.browseId;
    }
  });

  const isPlaylist = /PLAYLIST/.test(contentType);
  const isChannel = /CHANNEL/.test(contentType);

  const base = {
    id: contentId,
    title: TEXT(meta.title),
    channel: { id: channelId, name: byline, handle: '' },
    thumb: thumbFrom(l.contentImage && l.contentImage.thumbnailViewModel && l.contentImage.thumbnailViewModel.image) ||
      pickThumb((l.contentImage && l.contentImage.thumbnailViewModel && l.contentImage.thumbnailViewModel.image &&
        l.contentImage.thumbnailViewModel.image.sources) || []),
    thumbs: [],
    duration,
    durationSec: durationToSeconds(duration),
    views: views && /view|watch/i.test(views) ? views : '',
    viewsNum: viewsToNumber(views),
    published,
    badges: [],
    description: '',
  };

  if (isChannel) return { ...base, type: 'channel', name: base.title, subs: views };
  if (isPlaylist) return { ...base, type: 'playlist', count: views };
  return { ...base, type: 'video' };
}

function fromShortsLockup(s) {
  const id =
    (s.onTap && s.onTap.innertubeCommand && s.onTap.innertubeCommand.reelWatchEndpoint &&
      s.onTap.innertubeCommand.reelWatchEndpoint.videoId) ||
    String(s.entityId || '').replace('shorts-shelf-item-', '');
  const acc = s.accessibilityText || '';
  const title = acc.split(',')[0] || '';
  const viewsMatch = acc.match(/([\d.,]+\s*[KMB]?\s*views?)/i);
  return {
    type: 'short',
    id,
    title,
    channel: { id: '', name: '', handle: '' },
    thumb: (s.thumbnail && s.thumbnail.sources && pickThumb(s.thumbnail.sources)) || '',
    thumbs: [],
    duration: '',
    durationSec: 0,
    views: viewsMatch ? viewsMatch[1] : '',
    viewsNum: viewsToNumber(viewsMatch ? viewsMatch[1] : ''),
    published: '',
    badges: [],
    description: '',
  };
}

function fromChannelRenderer(c) {
  return {
    type: 'channel',
    id: c.channelId,
    title: TEXT(c.title),
    name: TEXT(c.title),
    handle: TEXT(c.subscriberCountText) ? '' : '',
    subs: TEXT(c.subscriberCountText),
    videos: TEXT(c.videoCountText),
    thumb: pickThumb((c.thumbnail && c.thumbnail.thumbnails) || []),
    description: TEXT(c.descriptionSnippet),
    channel: { id: c.channelId, name: TEXT(c.title), handle: '' },
  };
}

function fromPlaylistRenderer(p) {
  return {
    type: 'playlist',
    id: p.playlistId,
    title: TEXT(p.title),
    channel: { id: (channelFromEndpoint(p.shortBylineText) || {}).id || '', name: TEXT(p.shortBylineText) },
    thumb: pickThumb((p.thumbnails && p.thumbnails[0] && p.thumbnails[0].thumbnails) || []),
    count: TEXT(p.videoCountText),
    views: '',
    published: '',
    duration: '',
    durationSec: 0,
    viewsNum: 0,
    badges: [],
    description: '',
  };
}

function fromPlaylistVideoRenderer(v) {
  const durationText = TEXT(v.lengthText);
  return {
    type: 'video',
    id: v.videoId,
    title: TEXT(v.title),
    channel: { id: '', name: TEXT(v.shortBylineText), handle: '' },
    thumb: pickThumb((v.thumbnail && v.thumbnail.thumbnails) || []),
    thumbs: [],
    duration: durationText,
    durationSec: durationToSeconds(durationText),
    views: TEXT(v.videoInfo),
    viewsNum: 0,
    published: '',
    badges: [],
    description: '',
    index: TEXT(v.index),
  };
}

const ITEM_KEYS = [
  ['videoRenderer', fromVideoRenderer],
  ['compactVideoRenderer', fromVideoRenderer],
  ['gridVideoRenderer', fromVideoRenderer],
  ['playlistVideoRenderer', fromPlaylistVideoRenderer],
  ['lockupViewModel', fromLockup],
  ['shortsLockupViewModel', fromShortsLockup],
  ['reelItemRenderer', (r) => ({
    type: 'short',
    id: r.videoId,
    title: TEXT(r.headline),
    thumb: pickThumb((r.thumbnail && r.thumbnail.thumbnails) || []),
    views: TEXT(r.viewCountText),
    channel: { id: '', name: '', handle: '' },
  })],
  ['channelRenderer', fromChannelRenderer],
  ['gridChannelRenderer', fromChannelRenderer],
  ['playlistRenderer', fromPlaylistRenderer],
  ['gridPlaylistRenderer', fromPlaylistRenderer],
  ['radioRenderer', fromPlaylistRenderer],
];

/** Collect every content item in document order, de-duplicated by type+id. */
function collectItems(node) {
  const out = [];
  const seen = new Set();
  walk(node, (o) => {
    for (const [key, fn] of ITEM_KEYS) {
      if (o[key] && typeof o[key] === 'object') {
        // Promoted videos arrive as lockupViewModel with no title and a
        // feedAdMetadataViewModel instead of real metadata. They are ads, not
        // content: drop them before they become an "Untitled" card.
        if (o[key].metadata && o[key].metadata.feedAdMetadataViewModel) continue;
        if (o[key].contentType && /AD/.test(String(o[key].contentType))) continue;
        let item;
        try {
          item = fn(o[key]);
        } catch {
          continue;
        }
        if (!item || !item.id) continue;
        if (!item.title && item.type !== 'channel' && item.type !== 'playlist') continue;
        const k = `${item.type}:${item.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(item);
      }
    }
  });
  return out;
}

/**
 * Shelves, in order: richSectionRenderer → shelfRenderer → itemSectionRenderer.
 * Each carries a title and its own slice of the tree, so items stay grouped.
 */
function collectShelves(data) {
  const shelves = [];
  const seen = new Set();

  const titleOf = (node) => {
    const t = firstOf(node, 'title');
    return TEXT(t);
  };

  walk(data, (o) => {
    for (const key of ['shelfRenderer', 'reelShelfRenderer', 'richShelfRenderer', 'gridShelfRenderer']) {
      const s = o[key];
      if (!s) continue;
      const title = TEXT(s.title) || TEXT(s.header && s.header.shelfHeaderRenderer && s.header.shelfHeaderRenderer.title) || '';
      const content = s.content || s;
      const items = collectItems(content);
      if (!items.length) continue;
      const cToken = (s.content && s.content.continuationItemRenderer && s.content.continuationItemRenderer.continuationEndpoint) || null;
      const k = title + ':' + items[0].id;
      if (seen.has(k)) continue;
      seen.add(k);
      shelves.push({
        title: title || 'More to watch',
        items,
        token: (cToken && cToken.continuationCommand && cToken.continuationCommand.token) || '',
      });
    }
  });

  return shelves;
}

/** The continuation token of a response, wherever it sits. */
function findContinuation(data) {
  let token = '';
  walk(data, (o) => {
    if (token) return;
    const c = o.continuationItemRenderer;
    if (c && c.continuationEndpoint && c.continuationEndpoint.continuationCommand) {
      token = c.continuationEndpoint.continuationCommand.token || '';
    }
  });
  return token;
}

/** Shorts shelves keep their items under reelItemRenderer / shortsLockupViewModel. */
function collectShorts(node) {
  return collectItems(node).filter((i) => i.type === 'short');
}

module.exports = {
  TEXT,
  textOf,
  walk,
  firstOf,
  pickThumb,
  durationToSeconds,
  viewsToNumber,
  collectItems,
  collectShelves,
  collectShorts,
  findContinuation,
  channelFromEndpoint,
  fromVideoRenderer,
  fromLockup,
  fromShortsLockup,
  fromChannelRenderer,
};
