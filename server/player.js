/*
 * VidZe web — the `player` endpoint.
 *
 * A direct port of UpZe's PlayerClient list + StreamResolver walk
 * (playback/StreamResolvers.kt, yt/PlayerClient.kt). The rules UpZe encodes and
 * this file keeps:
 *
 *  - Client identity, User-Agent and Origin travel together. googlevideo bakes
 *    the client into the URL as `c=`/`cver=` and compares it with the headers of
 *    the request that comes back for the bytes, so the media proxy re-derives
 *    the identity from the URL itself (see forStreamUrl).
 *  - The client list is walked, never fixed: an identity that answers OK today
 *    is refused with a bare 400 next month.
 *  - Only formats that carry a plain `url` are usable. A ciphered format needs
 *    YouTube's player JavaScript and a signature solve, which is why UpZe keeps
 *    ANDROID/WEB_REMIX out of the anonymous walk.
 */
'use strict';

const { API_KEY, YT_BASE, WEB_UA, playerCache, ensureVisitor, webHeaders } = require('./innertube');

const MUSIC_ORIGIN = 'https://music.youtube.com';

/** One client identity. Same fields as UpZe's PlayerClient data class. */
function client(cfg) {
  return {
    referer: cfg.origin ? cfg.origin + '/' : undefined,
    ...cfg,
  };
}

const IOS = client({
  clientName: 'IOS',
  clientVersion: '21.26.4',
  clientId: '5',
  userAgent: 'com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
  osName: 'iPhone',
  osVersion: '18.3.2.22D82',
  deviceMake: 'Apple',
  deviceModel: 'iPhone16,2',
});

const IOS_RECENT = client({
  ...IOS,
  clientVersion: '21.29.1',
  userAgent: 'com.google.ios.youtube/21.29.1 (iPhone16,2; U; CPU iOS 18_5 like Mac OS X;)',
  osVersion: '18.5.22F70',
});

const ANDROID = client({
  clientName: 'ANDROID',
  clientVersion: '21.26.364',
  clientId: '3',
  userAgent:
    'com.google.android.youtube/21.26.364 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002; Cronet/132.0.6834.79) gzip',
  osName: 'Android',
  osVersion: '15',
  deviceMake: 'Google',
  deviceModel: 'Pixel 9 Pro',
  androidSdkVersion: '35',
});

const ANDROID_MUSIC = client({
  clientName: 'ANDROID_MUSIC',
  clientVersion: '8.39.42',
  clientId: '21',
  userAgent:
    'com.google.android.apps.youtube.music/8.39.42 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002) gzip',
  osName: 'Android',
  osVersion: '15',
  deviceMake: 'Google',
  deviceModel: 'Pixel 9 Pro',
  androidSdkVersion: '35',
});

/** Version must stay ≤ 1.65.10, or YouTube answers SABR-only with no URLs. */
const ANDROID_VR = client({
  clientName: 'ANDROID_VR',
  clientVersion: '1.65.10',
  clientId: '28',
  userAgent:
    'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
  osName: 'Android',
  osVersion: '12L',
  deviceMake: 'Oculus',
  deviceModel: 'Quest 3',
  androidSdkVersion: '32',
});

const ANDROID_VR_LEGACY = client({
  ...ANDROID_VR,
  clientVersion: '1.43.32',
  userAgent:
    'com.google.android.apps.youtube.vr.oculus/1.43.32 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)',
});

/** Apple Vision Pro. Uncifered, no player JS, and not behind the PO-token wall. */
const VISIONOS = client({
  clientName: 'VISIONOS',
  clientVersion: '1.02',
  clientId: '101',
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  osName: 'visionOS',
  osVersion: '26.5.23O471',
  deviceMake: 'Apple',
  deviceModel: 'RealityDevice17,1',
});

const TVHTML5 = client({
  clientName: 'TVHTML5',
  clientVersion: '7.20260707.07.00',
  clientId: '7',
  userAgent:
    'Mozilla/5.0 (PlayStation; PlayStation 4/12.00) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Safari/605.1.15',
  origin: 'https://www.youtube.com',
});

const WEB_REMIX = client({
  clientName: 'WEB_REMIX',
  clientVersion: '1.20260707.12.00',
  clientId: '67',
  userAgent: WEB_UA,
  origin: MUSIC_ORIGIN,
});

/**
 * The anonymous walk, in the order UpZe tries them. Ciphered-only identities
 * (ANDROID, WEB_REMIX) are deliberately absent.
 */
const WALK = [ANDROID_VR, VISIONOS, IOS, ANDROID_MUSIC, TVHTML5, ANDROID_VR_LEGACY, IOS_RECENT];

const BY_NAME = {
  IOS,
  IOS_RECENT,
  ANDROID,
  ANDROID_MUSIC,
  ANDROID_VR,
  ANDROID_VR_LEGACY,
  VISIONOS,
  TVHTML5,
  WEB_REMIX,
};

/** Which client a googlevideo URL says minted it (UpZe PlayerClient.forStreamUrl). */
function forStreamUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return ANDROID_VR;
  }
  const name = (u.searchParams.get('c') || '').toUpperCase();
  const version = u.searchParams.get('cver');
  if (name.startsWith('IOS')) return version === IOS_RECENT.clientVersion ? IOS_RECENT : IOS;
  if (name === 'ANDROID_VR') return version === ANDROID_VR_LEGACY.clientVersion ? ANDROID_VR_LEGACY : ANDROID_VR;
  if (name === 'ANDROID_MUSIC') return ANDROID_MUSIC;
  if (name === 'VISIONOS') return VISIONOS;
  if (name.startsWith('ANDROID')) return ANDROID;
  if (name.startsWith('TVHTML5')) return TVHTML5;
  if (name === 'WEB_REMIX') return WEB_REMIX;
  if (name.startsWith('WEB') || name === 'MWEB') return TVHTML5;
  return ANDROID_VR;
}

/** Media headers the stream fetch must repeat for a URL this client minted. */
function mediaHeaders(c) {
  const h = { 'user-agent': c.userAgent };
  if (c.origin) h.origin = c.origin;
  if (c.referer) h.referer = c.referer;
  return h;
}

function playerBody(c, videoId) {
  const ctx = {
    client: {
      clientName: c.clientName,
      clientVersion: c.clientVersion,
      hl: 'en',
      gl: 'IN',
      clientId: c.clientId,
    },
  };
  if (c.osName) ctx.client.osName = c.osName;
  if (c.osVersion) ctx.client.osVersion = c.osVersion;
  if (c.deviceMake) ctx.client.deviceMake = c.deviceMake;
  if (c.deviceModel) ctx.client.deviceModel = c.deviceModel;
  if (c.androidSdkVersion) ctx.client.androidSdkVersion = c.androidSdkVersion;
  ctx.client.userAgent = c.userAgent;
  return { context: ctx, videoId, contentCheckOk: true, racyCheckOk: true };
}

async function callPlayer(c, videoId) {
  const res = await fetch(`${YT_BASE}/youtubei/v1/player?key=${API_KEY}&prettyPrint=false`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': c.userAgent,
      ...(c.origin ? { origin: c.origin, referer: c.referer } : {}),
      'accept-language': 'en-US,en;q=0.9',
    },
    body: JSON.stringify(playerBody(c, videoId)),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) {
    const e = new Error(`player ${c.clientName} HTTP ${res.status}`);
    e.status = res.status;
    e.body = text.slice(0, 200);
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`player ${c.clientName}: not JSON`);
  }
}

function hasPlayable(formats) {
  return formats.some((f) => f.url);
}

function normalizeFormat(f, kind) {
  const mime = f.mimeType || '';
  const codecMatch = mime.match(/codecs="([^"]+)"/);
  return {
    itag: f.itag,
    kind,
    url: f.url,
    mime: mime.split(';')[0].trim(),
    codec: codecMatch ? codecMatch[1] : '',
    width: f.width || 0,
    height: f.height || 0,
    fps: f.fps || 0,
    bitrate: f.bitrate || 0,
    averageBitrate: f.averageBitrate || 0,
    qualityLabel: f.qualityLabel || (kind === 'audio' ? `${Math.round((f.bitrate || 0) / 1000)} kbps` : ''),
    contentLength: Number(f.contentLength || 0),
    initRange: f.initRange || null,
    indexRange: f.indexRange || null,
    approxDurationMs: Number(f.approxDurationMs || 0),
    audioChannels: f.audioChannels || 0,
    audioSampleRate: f.audioSampleRate || 0,
  };
}

/**
 * Resolve a video id to everything the watch screen needs.
 * Walks the client list until one answers with playable URLs.
 */
async function getVideo(videoId) {
  const cached = playerCache.get(videoId);
  if (cached) return cached;

  await ensureVisitor();
  const failures = [];
  let best = null;

  // Two passes. YouTube refuses a client on a schedule of its own, so a second
  // walk in the opposite order — a moment later — sometimes gets an answer the
  // first one did not. Cheap, and it costs nothing when the first pass works.
  for (const c of [...WALK, ...WALK.slice().reverse()]) {
    let json;
    try {
      json = await callPlayer(c, videoId);
    } catch (e) {
      failures.push(`${c.clientName}: ${e.status || ''} ${String(e.message).slice(0, 90)}`);
      continue;
    }
    const status = json.playabilityStatus && json.playabilityStatus.status;
    const sd = json.streamingData || {};
    const progressive = (sd.formats || []).filter((f) => f.url);
    const adaptive = (sd.adaptiveFormats || []).filter((f) => f.url);

    if (status && status !== 'OK' && !hasPlayable(progressive) && !hasPlayable(adaptive) && !sd.hlsManifestUrl) {
      failures.push(`${c.clientName}: ${status} ${json.playabilityStatus.reason || ''}`.trim());
      // A permanent refusal will not be fixed by another client.
      if (json.playabilityStatus.reason &&
        /private video|removed by the uploader|terminated|not available in your country/i.test(json.playabilityStatus.reason)) {
        break;
      }
      continue;
    }
    if (!hasPlayable(progressive) && !hasPlayable(adaptive) && !sd.hlsManifestUrl) {
      failures.push(`${c.clientName}: no formats`);
      continue;
    }
    best = { json, c };
    // Prefer a client that returned progressive mp4 as well: it is the fallback
    // when MediaSource is unavailable. Otherwise take the first that plays.
    if (progressive.length) break;
  }

  if (!best) {
    const gated = failures.some((f) => /LOGIN_REQUIRED|not a bot|sign in/i.test(f));
    const err = new Error(
      gated
        ? 'YouTube asked this network to confirm it is not a bot before it would serve the video. ' +
          'That is a per-address limit: wait a few minutes, or try again from another connection.'
        : 'No playable stream. ' + failures.slice(0, 3).join(' | ')
    );
    err.code = 'NO_STREAM';
    err.failures = failures;
    throw err;
  }

  const { json, c } = best;
  const sd = json.streamingData || {};
  const vd = json.videoDetails || {};
  const mf = (json.microformat && json.microformat.playerMicroformatRenderer) || {};

  const adaptiveAll = (sd.adaptiveFormats || []).filter((f) => f.url);
  const videoFormats = adaptiveAll
    .filter((f) => (f.mimeType || '').startsWith('video/'))
    .map((f) => normalizeFormat(f, 'video'));
  const audioFormats = adaptiveAll
    .filter((f) => (f.mimeType || '').startsWith('audio/'))
    .map((f) => normalizeFormat(f, 'audio'));

  // One codec family for the whole ladder, so switching quality never
  // re-initialises the decoder. avc1 first: it is what every browser decodes.
  const families = ['avc1', 'vp9', 'vp09', 'av01'];
  let family = null;
  for (const fam of families) {
    if (videoFormats.some((f) => f.codec.toLowerCase().startsWith(fam))) {
      family = fam;
      break;
    }
  }
  const videoLadder = videoFormats
    .filter((f) => (family ? f.codec.toLowerCase().startsWith(family) : true))
    .sort((a, b) => a.height - b.height || a.bitrate - b.bitrate);

  // Audio: AAC in mp4 pairs with avc1 without a container switch; Opus is the
  // fallback when only webm is on offer.
  const audio =
    audioFormats.filter((f) => f.mime === 'audio/mp4').sort((a, b) => b.bitrate - a.bitrate)[0] ||
    audioFormats.sort((a, b) => b.bitrate - a.bitrate)[0] ||
    null;

  const captions = (((json.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || []).map((t) => ({
    url: t.baseUrl,
    name: (t.name && (t.name.simpleText || (t.name.runs || []).map((r) => r.text).join(''))) || t.languageCode,
    lang: t.languageCode,
    auto: !!(t.kind && /asr/.test(t.kind)),
    vss: t.vssId || '',
  }));

  const out = {
    id: videoId,
    client: c.clientName,
    title: vd.title || '',
    description: vd.shortDescription || '',
    lengthSeconds: Number(vd.lengthSeconds || 0),
    views: Number(vd.viewCount || 0),
    author: vd.author || mf.ownerChannelName || '',
    channelId: vd.channelId || mf.externalChannelId || '',
    keywords: vd.keywords || [],
    live: !!vd.isLiveContent && !Number(vd.lengthSeconds),
    category: mf.category || '',
    publishDate: mf.publishDate || mf.uploadDate || '',
    thumbnails: ((vd.thumbnail && vd.thumbnail.thumbnails) || []).map((t) => t.url),
    progressive: (sd.formats || [])
      .filter((f) => f.url)
      .map((f) => normalizeFormat(f, 'progressive')),
    video: videoLadder,
    audio,
    audioAll: audioFormats,
    hls: sd.hlsManifestUrl || '',
    captions,
    codecFamily: family,
    playability: json.playabilityStatus && json.playabilityStatus.status,
    // The proxy re-derives its headers from the URL; this is the sanity check.
    mediaClient: c.clientName,
  };

  playerCache.set(videoId, out);
  return out;
}

module.exports = { getVideo, forStreamUrl, mediaHeaders, WALK, BY_NAME };
