/* VidZe web — screens. Each returns a cleanup function (players, timers). */

import { api, mediaUrl } from './api.js?v=15';
import { VidZePlayer } from './player.js?v=15';
import {
  icon,
  esc,
  fmtCount,
  fmtDuration,
  timeAgo,
  ytDate,
  initials,
  thumbOf,
  avatarOf,
  videoCard,
  shortCard,
  rowItem,
  channelCard,
  playlistCard,
  cardFor,
  shelf,
  skeletonCards,
  skeletonRail,
  empty,
  errorBox,
  toast,
  sheet,
  prompt,
} from './ui.js?v=15';

const chips = (items, active) =>
  `<div class="chips">${items
    .map(
      (c) =>
        `<button class="chip ${c.value === active ? 'active' : ''}" data-chip="${esc(c.value)}" data-nav="${esc(c.href || '')}">${esc(c.label)}</button>`
    )
    .join('')}</div>`;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const head = (title, sub = '') =>
  `<div style="margin:8px 0 16px"><h1 class="page-title" style="margin:0">${esc(title)}</h1>${
    sub ? `<div class="page-sub" style="margin:4px 0 0">${esc(sub)}</div>` : ''
  }</div>`;

// =====================================================================================
// Home
// =====================================================================================

export async function home(root, params, ctx) {
  const CHIPS = [
    { label: 'All', value: 'all' }, { label: 'Music', value: 'music' },
    { label: 'Gaming', value: 'gaming' }, { label: 'News', value: 'news' },
    { label: 'Comedy', value: 'comedy' }, { label: 'Tech', value: 'tech' },
    { label: 'Sports', value: 'sports' }, { label: 'Learning', value: 'learning' },
    { label: 'Movies', value: 'movies' }, { label: 'Podcasts', value: 'podcasts' },
    { label: 'Live', value: 'live', href: '/search?q=live&filter=live' },
  ];
  root.innerHTML = `<div class="page">${chips(CHIPS, 'all')}
    <div class="section-head"><h2>Loading your feed…</h2></div>${skeletonCards(12)}</div>`;
  let data;
  try { data = await api.home(); } catch (e) {
    root.innerHTML = `<div class="page">${errorBox(e.message, '/')}</div>`; return;
  }
  if (ctx.cancelled) return;
  const feed = data.feed || [];
  const shelves = data.shelves || [];
  let active = 'all';
  const extra = {}; // cat -> fallback items fetched on demand
  let feedToken = 0;
  const localItems = () => active === 'all' ? feed
    : dedupeFeed([...feed.filter((v) => v._cat === active || (active === 'music' && v._cat === 'trending')),
        ...(extra[active] || [])]);
  function dedupeFeed(list) { const seen = new Set();
    return list.filter((v) => v && v.id && !seen.has(v.id) && seen.add(v.id)); }
  const paint = (items, note = '') => {
    if (location.hash && location.hash !== '#/' && !location.hash.startsWith('#/?')) return;
    const first = items.slice(0, 12), rest = items.slice(12);
    const mid = shelves.filter((sh) => sh.title === 'Continue watching' || sh.title === 'Shorts' || sh.title === 'New from your subscriptions');
    const shelfHtml = (sh) => sh.shorts
      ? `<section class="shelf-block"><div class="section-head"><h2>Shorts</h2><a class="more" href="#/shorts" data-nav="/shorts">See all</a></div>
         <div class="rail-scroll">${sh.items.map(shortCard).join('')}</div></section>`
      : shelf(sh.title, sh.items);
    root.innerHTML = `<div class="page">${chips(CHIPS, active)}
      ${data.personalized && active === 'all' ? '<div class="section-head"><h2>For you</h2></div>' : ''}
      ${note}
      ${first.length ? `<div class="grid">${first.map(videoCard).join('')}</div>` : ''}
      ${active === 'all' ? mid.map(shelfHtml).join('') : ''}
      ${rest.length ? `<div class="grid" style="margin-top:8px">${rest.map(videoCard).join('')}</div>` : ''}
      ${!items.length && !note ? empty('offline', 'Nothing came back', 'YouTube did not answer with a feed. Check the connection and try again.', '<button class="btn btn-primary" data-chip-retry>Retry</button>') : ''}
    </div>`;
    root.querySelector('.chips')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-chip]'); if (!b || b.dataset.nav) return;
      active = b.dataset.chip; renderFeed();
    });
    root.querySelector('[data-chip-retry]')?.addEventListener('click', () => {
      delete extra[active]; renderFeed(); // retry SAME chip, not All
    });
  };
  const renderFeed = async () => {
    const token = ++feedToken;
    let items = localItems();
    if (active !== 'all' && items.length < 8 && !extra[active]) {
      paint(items, `<div class="section-head"><h2>Loading ${esc(active)}…</h2></div>${items.length ? '' : skeletonCards(8)}`);
      try { extra[active] = await api.categoryFeed(active); }
      catch { extra[active] = []; }
      if (ctx.cancelled || token !== feedToken) return;
      items = localItems();
    }
    paint(items);
  };
  renderFeed();
}

// =====================================================================================
// Explore
// =====================================================================================

export async function explore(root, params, ctx) {
  root.innerHTML = `<div class="page">${head('Explore', 'Real YouTube categories, sorted by what people are watching this week.')}${skeletonRail(4)}${skeletonCards(8)}</div>`;
  let data;
  try {
    data = await api.explore();
  } catch (e) {
    root.innerHTML = `<div class="page">${head('Explore')}${errorBox(e.message, '/explore')}</div>`;
    return;
  }
  if (ctx.cancelled) return;
  root.innerHTML = `<div class="page">
    ${head('Explore', 'Real YouTube categories, sorted by what people are watching this week.')}
    ${(data.shelves || []).map((s) => shelf(s.title, s.items)).join('')}
  </div>`;
}

// =====================================================================================
// Search
// =====================================================================================

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'videos', label: 'Videos' },
  { value: 'channels', label: 'Channels' },
  { value: 'playlists', label: 'Playlists' },
  { value: 'live', label: 'Live' },
  { value: 'views', label: 'Most viewed' },
  { value: 'newest', label: 'Newest' },
];

export async function search(root, params, ctx) {
  const q = params.get('q') || '';
  let filter = params.get('filter') || 'all';

  root.innerHTML = `<div class="page">
    <div style="margin-top:6px">${chips(FILTERS, filter)}</div>
    <div id="results">${q ? skeletonCards(6) : ''}</div>
  </div>`;

  // Single search bar lives in the topbar (app.js); sync it with this route.
  const input = document.getElementById('topq');
  if (input) input.value = q;
  const results = root.querySelector('#results');
  let query = q;
  let token = '';
  let loading = false;

  const runSearch = async (reset = true) => {
    query = (document.getElementById('topq')?.value || query || '').trim();
    if (!query) {
      results.innerHTML = empty('search', 'Search VidZe', 'Find videos, channels, playlists and Shorts — all of it real YouTube data.');
      return;
    }
    loading = true;
    if (reset) {
      token = '';
      results.innerHTML = skeletonCards(6);
    }
    try {
      const data = await api.search(query, filter, reset ? '' : token);
      if (ctx.cancelled) return;
      token = data.token || '';
      const html = [];
      if (reset) {
        if (data.shorts && data.shorts.length) {
          html.push(`<div class="section-head"><h2>Shorts</h2></div>
            <div class="rail-scroll" style="gap:12px">${data.shorts.slice(0, 12).map((s) => `<div style="flex:0 0 150px;max-width:150px">${cardFor(s)}</div>`).join('')}</div>`);
        }
        if (data.shelves && data.shelves.length) {
          for (const s of data.shelves.slice(0, 2)) {
            const cards = s.items.filter((i) => i.type === 'video');
            if (cards.length >= 3) html.push(`<div class="section-head"><h2>${esc(s.title)}</h2></div><div class="grid">${cards.slice(0, 8).map(videoCard).join('')}</div>`);
          }
        }
      }
      if (data.items && data.items.length) {
        html.push(`<div class="section-head"><h2>${reset ? 'Results' : 'More results'}</h2></div>`);
        html.push(`<div class="${data.items.every((i) => i.type === 'video') ? 'grid' : 'grid'}" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))">${data.items
          .map((i) => (i.type === 'video' ? videoCard(i) : i.type === 'channel' ? channelCard(i) : playlistCard(i)))
          .join('')}</div>`);
      }
      if (token) html.push(`<div style="text-align:center;margin:24px 0"><button class="btn" data-more>Load more</button></div>`);
      if (!html.length) html.push(empty('search', 'No results', `Nothing matched “${query}”. Try another word.`));
      if (reset) results.innerHTML = html.join('');
      else results.insertAdjacentHTML('beforeend', html.join(''));
    } catch (e) {
      results.innerHTML = errorBox(e.message);
    } finally {
      loading = false;
    }
  };

  results.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) {
      e.preventDefault();
      if (!loading) runSearch(false);
    }
  });

  root.querySelector('.chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    filter = b.dataset.chip;
    root.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    ctx.setQuery({ q: query, filter });
    runSearch(true);
  });

  if (q) {
    runSearch(true);
  } else {
    results.innerHTML = empty('search', 'Search VidZe', 'Find videos, channels, playlists and Shorts — all of it real YouTube data.');
    setTimeout(() => document.getElementById('topq')?.focus(), 80);
  }

  return () => {};
}

function queuePanelHtml(queue) {
  return `<div class="queue-panel"><div class="upnext-head" style="margin:0 0 6px"><h3>Queue · ${queue.length}</h3>
    <button class="btn btn-sm" data-queue-clear>Clear</button></div>
    ${queue.map((q, i) => `<div class="queue-row"><span class="queue-n">${i + 1}</span>
      <a href="#/watch/${esc(q.id)}" data-nav="/watch/${esc(q.id)}" class="queue-t">${esc(q.title)}</a>
      <button class="icon-btn" data-queue-rm="${esc(q.id)}" aria-label="Remove from queue">${icon('close')}</button></div>`).join('')}</div>`;
}
const prevStack = []; // session back-stack for Prev button

// =====================================================================================
// Watch
// =====================================================================================

export async function watch(root, params, ctx) {
  const id = params.get('id');
  const settings = ctx.state.settings || {};
  // Returning from mini-player: reuse cached watch data, no skeleton/refetch.
  const miniCached = ctx._mini && ctx._mini.meta.id === id ? ctx._mini.meta.data : null;
  if (!miniCached) root.innerHTML = `<div class="page"><div class="skeleton" style="aspect-ratio:16/9;border-radius:var(--r-xl);overflow:hidden;position:relative"><img src="https://i.ytimg.com/vi/${esc(id)}/hqdefault.jpg" alt="" style="width:100%;height:100%;object-fit:cover;display:block" onerror="this.remove()"><span style="position:absolute;inset:auto 12px 12px auto;background:rgba(0,0,0,.65);color:#fff;padding:4px 10px;border-radius:999px;font-size:12px">Loading video…</span></div><div class="skeleton sk-line" style="width:60%;height:20px;margin-top:16px"></div><div class="skeleton sk-line" style="width:36%"></div></div>`;

  let data = miniCached;
  try {
    if (!data) data = await api.watch(id);
  } catch (e) {
    root.innerHTML = `<div class="page">${errorBox(e.message, `/watch/${id}`)}</div>`;
    return;
  }
  if (ctx.cancelled || !location.hash.startsWith('#/watch/' + id)) return;

  const v = data.video;
  const chName = v.author || '';
  const startAt = Number(params.get('t') || 0) || data.position || 0;

  const queue = ctx.state.queue || [];
  root.innerHTML = `<div class="watch-layout ${settings.theater ? 'theater' : ''}">
    <div class="watch-main">
      <div class="stage sticky-stage"><div class="stage-inner" id="stage"></div><div class="end-screen" data-end style="display:none"></div></div>
      <div class="watch-body">
        <h1 class="watch-title">${esc(v.title)}</h1>
        <div class="watch-stats">
          <span>${v.views ? fmtCount(v.views) + ' views' : 'No views yet'}</span>
          ${v.publishDate ? `<span class="sep">·</span><span>${esc(ytDate(v.publishDate))}</span>` : ''}
          ${v.live ? `<span class="sep">·</span><span style="color:var(--coral-red);font-weight:700">Live</span>` : ''}
          ${v.category ? `<span class="sep">·</span><span>${esc(v.category)}</span>` : ''}
        </div>

        <div class="channel-row">
          <a href="#/channel/${esc(v.channelId)}" data-nav="/channel/${esc(v.channelId)}" class="avatar" style="width:44px;height:44px">
            ${esc(initials(chName))}
          </a>
          <div style="flex:1;min-width:0">
            <a href="#/channel/${esc(v.channelId)}" data-nav="/channel/${esc(v.channelId)}"><div class="name">${esc(chName)}</div></a>
            <div class="sub">${data.subscribed ? 'Subscribed' : 'Channel'}</div>
          </div>
          <button class="btn ${data.subscribed ? 'on' : 'btn-primary'}" data-sub>${data.subscribed ? 'Subscribed' : 'Subscribe'}</button>
          ${data.subscribed ? `<button class="icon-btn bell-btn" data-bell aria-label="Notification settings" title="Notifications: ${esc(data.bell || 'all')}">${icon('bell')}<span class="bell-level">${esc(data.bell || 'all')}</span></button>` : ''}
        </div>

        <div class="action-row">
          <button class="btn ${data.liked ? 'on' : ''}" data-like>${icon(data.liked ? 'liked' : 'like')}<span data-like-count>${data.liked ? 'Liked' : 'Like'}</span></button>
          <button class="btn ${data.disliked ? 'on' : ''}" data-dislike aria-label="Dislike"><span class="dislike-ico">${icon('like')}</span><span data-dislike-count></span></button>
          <button class="btn ${data.saved ? 'on' : ''}" data-save>${icon(data.saved ? 'saved' : 'save')}<span>${data.saved ? 'Saved' : 'Save'}</span></button>
          <button class="btn" data-playlist>${icon('playlist')}<span>Playlist</span></button>
          <button class="btn" data-share>${icon('share')}<span>Share</span></button>
          <button class="btn" data-download>${icon('download')}<span>Download</span></button>
          <button class="btn" data-queue-self>${icon('queue')}<span>Add to queue</span></button>
          <button class="btn" data-theater-btn>${icon('explore')}<span>Theater</span></button>
        </div>

        <div class="desc-box clamped" data-desc>${esc(v.description || 'No description.')}</div>
        <button class="desc-more" data-desc-toggle>Show more</button>
        ${(v.chapters && v.chapters.length) ? `<div class="chapters"><h3>Chapters</h3>${v.chapters.map((c) => `<button class="chapter" data-chapter="${c.t}"><span class="chapter-t">${fmtDuration(c.t)}</span><span>${esc(c.label)}</span></button>`).join('')}</div>` : ''}

        <div class="upnext-head" style="margin-top:22px">
          <h3>Comments${data.comments && data.comments.count ? ` <span class="pill-count">${esc(data.comments.count)}</span>` : ''}</h3>
          <div class="comment-sort"><button class="chip active" data-csort="top">Top</button><button class="chip" data-csort="new">Newest</button></div>
        </div>
        <div id="comments"><div class="skeleton sk-line" style="width:70%"></div><div class="skeleton sk-line" style="width:52%"></div></div>
      </div>
    </div>
    <aside class="upnext-col">
      <div class="upnext-head" style="margin-top:0">
        <h3>Up next</h3>
        <label class="switch"><input type="checkbox" data-autoplay ${settings.autoplay ? 'checked' : ''} /> Autoplay</label>
      </div>
      <div id="queue-panel">${queue.length ? queuePanelHtml(queue) : ''}</div>
      <div id="related">${data.related.slice(0, 20).map((r) => rowItem(r, { trailing: `<span style="display:flex;flex:none"><button class="icon-btn queue-add" data-queue-add="${esc(r.id)}" aria-label="Add to queue" title="Add to queue">${icon('queue')}</button><button class="icon-btn queue-add" data-hide="${esc(r.id)}" data-hide-title="${esc(r.title)}" data-hide-channel="${esc(r.channel?.name || '')}" aria-label="Not interested" title="Not interested">${icon('close')}</button></span>` })).join('')}</div>
    </aside>
  </div>`;

  // ---- player (reuse the floating mini-player's element when returning) ----
  let endTimer = null;
  const goNext = async () => {
    const q = await api.queueShift().catch(() => ({ item: null }));
    if (q.item) { prevStack.push(id); ctx.state.queue = q.queue; return ctx.navigate(`/watch/${q.item.id}`); }
    const next = data.related.find((r) => r.type === 'video');
    if (next) { prevStack.push(id); ctx.navigate(`/watch/${next.id}`); }
    else toast('Nothing queued up next.');
  };
  const showEndScreen = () => {
    const box = root.querySelector('[data-end]');
    if (!box) return;
    const next = (ctx.state.queue || [])[0] || data.related.find((r) => r.type === 'video');
    const autoplay = root.querySelector('[data-autoplay]')?.checked;
    let count = 5;
    box.style.display = 'grid';
    const paint = () => {
      box.innerHTML = `<div class="end-card"><div class="tiny" style="color:#fff;opacity:.8">${autoplay && next ? `Up next in ${count}` : 'Up next'}</div>
        ${next ? `<img src="${esc(thumbOf(next))}" alt=""><b>${esc(next.title)}</b>
        <div style="display:flex;gap:8px;justify-content:center"><button class="btn btn-primary" data-end-play>Play now</button>
        <button class="btn" data-end-cancel>Cancel</button></div>` : '<b>Nothing up next</b>'}</div>`;
      box.querySelector('[data-end-play]')?.addEventListener('click', () => { clearInterval(endTimer); goNext(); });
      box.querySelector('[data-end-cancel]')?.addEventListener('click', () => { clearInterval(endTimer); box.style.display = 'none'; });
    };
    paint();
    clearInterval(endTimer);
    if (autoplay && next) endTimer = setInterval(() => { count--; if (count <= 0) { clearInterval(endTimer); goNext(); } else paint(); }, 1000);
  };
  const playerOpts = {
    quality: settings.quality || 'auto',
    ambient: settings.ambient !== false,
    speed: settings.speed || 1,
    loop: !!settings.loop,
    sponsorSkip: settings.sponsorSkip !== false,
    isActive: () => !ctx.cancelled && document.body.classList.contains('route-watch'),
    onTime: (t, dur) => {
      if (dur > 20 && t > 3) ctx.trackProgress({ ...v, position: t, durationSec: dur, thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }) });
    },
    onEnded: showEndScreen,
    onNext: goNext,
    onPrev: () => {
      const prev = prevStack.pop();
      if (prev) ctx.navigate(`/watch/${prev}`);
      else { player.seek(0); toast('Start of video'); }
    },
    onSettings: () => openQualitySheet(player, data, ctx),
    onTheater: () => toggleTheater(),
    onMini: () => ctx.navigate('/'),
    onSpeed: (r) => { api.setSettings({ speed: r }); ctx.state.settings.speed = r; },
    onLoop: (on) => { api.setSettings({ loop: on }); ctx.state.settings.loop = on; },
    onAudioOnly: (on) => { api.setSettings({ audioOnly: on }); ctx.state.settings.audioOnly = on; },
  };
  const mini = ctx.takeMini ? ctx.takeMini(id) : null;
  let player;
  if (mini) {
    player = mini.player;
    Object.assign(player.opts, playerOpts);
    root.querySelector('#stage').replaceWith(player.stage); // move, not recreate
    const miniEl = document.getElementById('mini');
    if (miniEl) miniEl.innerHTML = ''; // stage already moved out — safe to clear
    player.data = v;
    player._paintPlayState();
    player.resumeAfterMove(mini.wasPlaying); // rAF + canplay + retry, same position
  } else {
    player = new VidZePlayer(root.querySelector('#stage'), playerOpts);
    await player.load(v, { startAt, quality: settings.quality || 'auto' });
    if (settings.audioOnly) player.setAudioOnly(true);
  }
  const toggleTheater = () => {
    const on = root.querySelector('.watch-layout').classList.toggle('theater');
    api.setSettings({ theater: on }); ctx.state.settings.theater = on;
    toast(on ? 'Theater mode' : 'Default view');
  };
  // Premium data: SponsorBlock segments + dislike count (both CORS-open)
  if (settings.sponsorSkip !== false) api.sponsorSegments(id).then((segs) => {
    if (segs.length && !ctx.cancelled) { player.setSkipSegments(segs); toast(segs.length + ' sponsor segment' + (segs.length > 1 ? 's' : '') + ' will auto-skip'); }
  }).catch(() => {});
  api.dislikeCount(id).then((d) => {
    if (!d || ctx.cancelled) return;
    const lc = root.querySelector('[data-like-count]'), dc = root.querySelector('[data-dislike-count]');
    if (lc && d.likes) lc.textContent = fmtCount(d.likes);
    if (dc && d.dislikes) dc.textContent = fmtCount(d.dislikes);
  }).catch(() => {});
  ctx.setResume({ id: v.id, title: v.title, thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }), channel: chName });

  // ---- interactions ----
  root.querySelector('[data-sub]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const res = await api.toggleSubscription({ id: v.channelId, name: chName, thumb: '' });
    btn.classList.toggle('btn-primary', !res.subscribed);
    btn.classList.toggle('on', res.subscribed);
    btn.textContent = res.subscribed ? 'Subscribed' : 'Subscribe';
    root.querySelector('.channel-row .sub').textContent = res.subscribed ? 'Subscribed' : 'Channel';
    toast(res.subscribed ? 'Subscribed' : 'Unsubscribed');
    if (res.subscribed && !root.querySelector('[data-bell]')) {
      btn.insertAdjacentHTML('afterend', `<button class="icon-btn bell-btn" data-bell aria-label="Notification settings" title="Notifications: all">${icon('bell')}<span class="bell-level">all</span></button>`);
      wireBell();
    }
    if (!res.subscribed) root.querySelector('[data-bell]')?.remove();
    ctx.refreshState();
  });

  root.querySelector('[data-like]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const res = await api.toggleLike({
      id: v.id,
      title: v.title,
      channel: chName,
      channelId: v.channelId,
      thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }),
      duration: fmtDuration(v.lengthSeconds),
      durationSec: v.lengthSeconds,
    });
    btn.classList.toggle('on', res.liked);
    btn.innerHTML = `${icon(res.liked ? 'liked' : 'like')}<span>${res.liked ? 'Liked' : 'Like'}</span>`;
    ctx.refreshState();
  });

  const wireBell = () => root.querySelector('[data-bell]')?.addEventListener('click', async (e) => {
    const levels = ['all', 'personalized', 'none'];
    const cur = e.currentTarget.querySelector('.bell-level')?.textContent || 'all';
    const next = levels[(levels.indexOf(cur) + 1) % levels.length];
    await api.setBell(v.channelId, next);
    e.currentTarget.querySelector('.bell-level').textContent = next;
    e.currentTarget.title = 'Notifications: ' + next;
    toast('Notifications: ' + next);
  });
  wireBell();

  root.querySelector('[data-dislike]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const res = await api.toggleDislike({ id: v.id, title: v.title, channel: chName, thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }) });
    btn.classList.toggle('on', res.disliked);
    if (res.disliked) root.querySelector('[data-like]').classList.remove('on');
    ctx.refreshState();
  });
  root.querySelector('[data-queue-self]').addEventListener('click', async () => {
    const r = await api.queueAdd({ id: v.id, title: v.title, channel: chName, thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }) });
    ctx.state.queue = r.queue; paintQueue(); toast('Added to queue');
  });
  root.querySelector('[data-theater-btn]').addEventListener('click', () => toggleTheater());
  root.querySelectorAll('[data-chapter]').forEach((b) => b.addEventListener('click', () => {
    player.seek(Number(b.dataset.chapter));
    if (player.paused) player.toggle();
  }));

  root.querySelector('[data-save]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const res = await api.toggleSaved({
      id: v.id,
      title: v.title,
      channel: chName,
      channelId: v.channelId,
      thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }),
      duration: fmtDuration(v.lengthSeconds),
      durationSec: v.lengthSeconds,
    });
    btn.classList.toggle('on', res.saved);
    btn.innerHTML = `${icon(res.saved ? 'saved' : 'save')}<span>${res.saved ? 'Saved' : 'Save'}</span>`;
    toast(res.saved ? 'Saved to Library' : 'Removed from Library');
    ctx.refreshState();
  });

  root.querySelector('[data-playlist]').addEventListener('click', async () => {
    const lists = ctx.state.playlists || [];
    const items = lists.map((p) => ({ label: p.name, value: p.id, icon: 'playlist', right: `${p.items.length}` }));
    items.push({ label: 'New playlist…', value: '__new', icon: 'plus' });
    const chosen = await sheet({ title: 'Add to playlist', items });
    if (!chosen) return;
    let plId = chosen;
    if (chosen === '__new') {
      const name = await prompt('New playlist', 'Name');
      if (!name) return;
      const pl = await api.createPlaylist(name);
      plId = pl.id;
    }
    await api.addToPlaylist(plId, {
      id: v.id,
      title: v.title,
      channel: chName,
      channelId: v.channelId,
      thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }),
      duration: fmtDuration(v.lengthSeconds),
    });
    toast('Added to playlist');
    ctx.refreshState();
  });

  root.querySelector('[data-share]').addEventListener('click', async () => {
    const base = `${location.origin}${location.pathname}#/watch/${v.id}`;
    const at = Math.floor(player.currentTime);
    const chosen = await sheet({ title: 'Share', items: [
      { label: 'Copy link', value: 'link', icon: 'share' },
      { label: `Copy link at ${fmtDuration(at)}`, value: 'time', icon: 'clock' },
      ...(navigator.share ? [{ label: 'Share via…', value: 'native', icon: 'share' }] : []),
    ] });
    if (!chosen) return;
    const url = chosen === 'time' ? `${base}?t=${at}` : base;
    try {
      if (chosen === 'native') await navigator.share({ title: v.title, url });
      else { await navigator.clipboard.writeText(url); toast(chosen === 'time' ? 'Link copied at ' + fmtDuration(at) : 'Link copied'); }
    } catch { toast(url); }
  });

  root.querySelector('[data-download]').addEventListener('click', async () => {
    const _lad = (data.video.progressive || []).filter((f) => f.url).slice().sort((a, b) => a.height - b.height);
    const best = _lad.filter((f) => f.height <= 720).pop() || _lad[0] || null;
    if (!best) return toast('No downloadable stream for this video.');
    const a = document.createElement('a');
    a.href = mediaUrl(best.url);
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(`Opened ${best.qualityLabel || ''} stream in a new tab — long-press / right-click to save it.`);
  });

  const desc = root.querySelector('[data-desc]');
  const descToggle = root.querySelector('[data-desc-toggle]');
  descToggle.addEventListener('click', () => {
    const clamped = desc.classList.toggle('clamped');
    descToggle.textContent = clamped ? 'Show more' : 'Show less';
  });
  if ((v.description || '').length < 260) descToggle.style.display = 'none';

  const paintQueue = () => {
    const panel = root.querySelector('#queue-panel');
    if (panel) panel.innerHTML = (ctx.state.queue || []).length ? queuePanelHtml(ctx.state.queue) : '';
  };
  root.querySelector('.upnext-col').addEventListener('click', async (e) => {
    const add = e.target.closest('[data-queue-add]');
    if (add) {
      e.preventDefault(); e.stopPropagation();
      const item = data.related.find((r) => r.id === add.dataset.queueAdd);
      if (item) {
        const r = await api.queueAdd({ id: item.id, title: item.title, channel: item.channel?.name || '', thumb: thumbOf(item) });
        ctx.state.queue = r.queue; paintQueue(); toast('Added to queue');
      }
      return;
    }
    const rm = e.target.closest('[data-queue-rm]');
    if (rm) { const r = await api.queueRemove(rm.dataset.queueRm); ctx.state.queue = r.queue; paintQueue(); return; }
    if (e.target.closest('[data-queue-clear]')) { await api.queueClear(); ctx.state.queue = []; paintQueue(); toast('Queue cleared'); }
  });

  // ---- comments (best effort: YouTube sometimes refuses these anonymously) ----
  const commentsEl = root.querySelector('#comments');
  const loadComments = (sort = 'top') => {
    commentsEl.innerHTML = `<div class="skeleton sk-line" style="width:70%"></div>`;
    api
      .comments(v.id, data.comments.token, sort)
      .then((res) => {
        if (ctx.cancelled) return;
        if (!res.comments || !res.comments.length) {
          commentsEl.innerHTML = `<div class="muted tiny" style="padding:8px 0">No comments to show.</div>`;
          return;
        }
        commentsEl.innerHTML = res.comments
          .slice(0, 12)
          .map(
            (c) => `<div class="comment">
              <div class="avatar" style="width:34px;height:34px">${
                c.authorThumb ? `<img loading="lazy" src="${esc(c.authorThumb)}" alt="" onerror="this.remove()">` : esc(initials(c.author))
              }</div>
              <div class="body">
                <div class="who">${esc(c.author)} · ${esc(c.published)}</div>
                <div class="txt">${esc(c.text)}</div>
                ${c.likes ? `<div class="muted tiny" style="margin-top:6px">${esc(c.likes)} likes</div>` : ''}
              </div>
            </div>`
          )
          .join('');
      })
      .catch(() => {
        commentsEl.innerHTML = `<div class="muted tiny" style="padding:8px 0">Comments are not available right now — YouTube asks for a signed-in session.</div>`;
      });
  };
  if (!data.comments || !data.comments.token) {
    commentsEl.innerHTML = `<div class="muted tiny" style="padding:8px 0">Comments are off for this video.</div>`;
  } else loadComments('top');
  root.querySelectorAll('[data-csort]').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('[data-csort]').forEach((x) => x.classList.toggle('active', x === b));
    loadComments(b.dataset.csort);
  }));

  return () => {
    clearInterval(endTimer);
    // Navigating away (not to another video/shorts) keeps a floating mini-player.
    if (ctx._nextRoute !== 'watch' && ctx._nextRoute !== 'shorts' && !player.video.ended && ctx.adoptMini) {
      ctx.adoptMini(player, { id: v.id, title: v.title, channel: chName, thumb: thumbOf({ id: v.id, thumbnails: v.thumbnails }), data });
    } else player.destroy();
  };
}

async function openQualitySheet(player, data, ctx) {
  const ladder = (data.video.progressive || data.video.video || []).filter((f) => f.url && f.height >= 144 && f.height <= 1080).slice().sort((a, b) => b.height - a.height);
  const seen = new Set();
  const items = [{ header: 'Quality' }, { label: 'Auto', value: 'auto', icon: 'sparkle', on: player.quality === 'auto' }];
  for (const f of ladder) {
    if (seen.has(f.height)) continue;
    seen.add(f.height);
    items.push({
      label: `${f.height}p${f.fps > 30 ? f.fps : ''}`,
      value: String(f.height),
      right: f.bitrate ? `${Math.round(f.bitrate / 1000)} kbps` : '',
      on: player.quality !== 'auto' && String(player.activeHeight) === String(f.height),
    });
  }
  items.push({ header: 'Playback speed' });
  for (const r of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2])
    items.push({ label: r === 1 ? 'Normal' : r + '×', value: 'speed:' + r, on: (player.speed || 1) === r });
  items.push({ header: 'Premium' });
  items.push({ label: 'Loop video', value: 'loop', icon: 'refresh', on: !!player.loop });
  items.push({ label: 'Audio only (save data)', value: 'audioonly', icon: 'music', on: !!player.audioOnly });
  items.push({ label: 'Skip sponsor segments', value: 'sponsor', icon: 'sparkle', on: ctx.state.settings.sponsorSkip !== false });
  items.push({ label: 'Ambient glow', value: 'ambient', icon: 'sun', on: ctx.state.settings.ambient !== false });
  items.push({ header: 'Sleep timer' });
  for (const m of [5, 15, 30, 45, 60]) items.push({ label: m + ' minutes', value: 'sleep:' + m, icon: 'clock' });
  items.push({ label: 'Sleep timer off', value: 'sleep:0', icon: 'close' });

  const caps = data.video.captions || [];
  if (caps.length) {
    items.push({ header: 'Captions' });
    items.push({ label: 'Off', value: 'cc:off', icon: 'captions', on: !player.captionsOn });
    for (const c of caps.slice(0, 8)) {
      items.push({
        label: c.name + (c.auto ? ' (auto)' : ''),
        value: `cc:${c.lang}`,
        right: c.lang,
        on: player.captionsOn && player.captionTrack && player.captionTrack.lang === c.lang,
      });
    }
  }

  const chosen = await sheet({ title: 'Playback', items });
  if (!chosen) return;

  if (chosen.startsWith('cc:')) {
    const lang = chosen.slice(3);
    if (lang === 'off') {
      if (player.captionsOn) await player.toggleCaptions();
      return;
    }
    const track = caps.find((c) => c.lang === lang);
    if (!track) return;
    if (player.captionsOn) await player.toggleCaptions();
    await player.setCaptionTrack(track);
    if (!player.captionsOn) await player.toggleCaptions();
    return;
  }

  if (chosen.startsWith('speed:')) { player.setSpeed(Number(chosen.slice(6))); return; }
  if (chosen.startsWith('sleep:')) { player.setSleep(Number(chosen.slice(6))); return; }
  if (chosen === 'loop') { player.setLoop(!player.loop); return; }
  if (chosen === 'audioonly') { player.setAudioOnly(!player.audioOnly); return; }
  if (chosen === 'sponsor') {
    const on = ctx.state.settings.sponsorSkip === false;
    ctx.state.settings.sponsorSkip = on; player.opts.sponsorSkip = on;
    await api.setSettings({ sponsorSkip: on });
    if (on) api.sponsorSegments(data.video.id).then((segs) => player.setSkipSegments(segs));
    toast(on ? 'Sponsor skip on' : 'Sponsor skip off'); return;
  }
  if (chosen === 'ambient') {
    const on = ctx.state.settings.ambient === false;
    ctx.state.settings.ambient = on;
    await api.setSettings({ ambient: on });
    player.poster.style.opacity = on && !player.audioOnly ? '' : (player.audioOnly ? '1' : '0');
    toast(on ? 'Ambient glow on' : 'Ambient glow off'); return;
  }
  player.setQuality(chosen);
  await api.setSettings({ quality: chosen });
  ctx.state.settings.quality = chosen;
}

// =====================================================================================
// Shorts
// =====================================================================================

export async function shorts(root, params, ctx) {
  const startId = params.get('id');
  root.innerHTML = `<div class="shorts-shell"><div class="short"><div class="spinner"></div></div></div>`;
  let list = [];
  try {
    const res = await api.shorts('');
    list = res.items || [];
  } catch (e) {
    root.innerHTML = `<div class="page">${errorBox(e.message, '/shorts')}</div>`;
    return;
  }
  if (startId) {
    const i = list.findIndex((s) => s.id === startId);
    if (i > 0) list.unshift(list.splice(i, 1)[0]);
    else if (i === -1) list.unshift({ id: startId, title: 'Short', thumb: '' });
  }
  if (!list.length) {
    root.innerHTML = `<div class="page">${empty('shorts', 'No Shorts right now', 'YouTube did not return any Shorts for this session.')}</div>`;
    return;
  }

  const shell = root.querySelector('.shorts-shell');
  shell.innerHTML = list
    .map(
      (s, i) => `
    <section class="short" data-i="${i}" data-id="${esc(s.id)}">
      <img class="poster" src="${esc(s.thumb || `https://i.ytimg.com/vi/${s.id}/frame0.jpg`)}" alt="" />
      <div class="short-ui">
        <div class="txt">
          <div class="ch"><span class="avatar" style="width:28px;height:28px;font-size:11px">${esc(initials(s.channel?.name || 'VidZe'))}</span>${esc(s.channel?.name || '')}</div>
          <div class="title">${esc(s.title || '')}</div>
          <div class="tiny" style="opacity:.75;margin-top:4px">${esc(s.views || '')}</div>
        </div>
        <div class="short-actions">
          <button data-like>${icon('like')}<span>Like</span></button>
          <button data-save>${icon('save')}<span>Save</span></button>
          <button data-mute>${icon('volume')}<span>Sound</span></button>
        </div>
      </div>
    </section>`
    )
    .join('');

  const players = new Map();
  let current = -1;

  const stop = (i) => {
    const p = players.get(i);
    if (p) {
      p.video.pause();
      p.destroy();
      players.delete(i);
      const sec = shell.querySelector(`.short[data-i="${i}"]`);
      if (sec) {
        sec.querySelector('video')?.remove();
        sec.querySelector('.poster').style.display = 'block';
      }
    }
  };

  const play = async (i) => {
    if (i === current) return;
    if (list[i]) api.markShortSeen(list[i].id).catch(() => {});
    if (current >= 0) stop(current);
    current = i;
    const sec = shell.querySelector(`.short[data-i="${i}"]`);
    const id = sec.dataset.id;
    const holder = document.createElement('div');
    holder.className = 'short-holder';
    sec.appendChild(holder);
    const p = new VidZePlayer(holder, { quality: ctx.state.settings.quality || 'auto', isActive: () => true, noPoster: true, ambient: false, muted: ctx.shortMuted !== false });
    players.set(i, p);
    try {
      const data = await api.watch(id);
      if (!players.has(i)) return;
      await p.load(data.video, { startAt: 0 });
      p.video.loop = true;
      p.setMuted(ctx.shortMuted !== false);
      p.chrome.querySelector('.pc-bottom').style.display = 'none';
      p.chrome.querySelector('.pc-top').style.display = 'none';
      p.video.addEventListener('playing', () => {
        const poster = sec.querySelector('.poster');
        if (poster) poster.style.display = 'none';
      });
      p.video.play().catch(() => {});
      ctx.trackProgress({ ...data.video, position: 0, thumb: sec.querySelector('.poster').src });
    } catch (e) {
      toast('That Short could not be loaded.');
    }
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (en.isIntersecting) play(Number(en.target.dataset.i));
        else if (Number(en.target.dataset.i) === current) {
          const p = players.get(current);
          if (p) p.video.pause();
        }
      }
    },
    { threshold: 0.62 }
  );
  shell.querySelectorAll('.short').forEach((s) => io.observe(s));

  shell.addEventListener('click', async (e) => {
    const sec = e.target.closest('.short');
    if (!sec) return;
    const i = Number(sec.dataset.i);
    const p = players.get(i);
    if (e.target.closest('[data-mute]')) {
      ctx.shortMuted = !ctx.shortMuted;
      for (const [, pl] of players) pl.setMuted(ctx.shortMuted);
      shell.querySelectorAll('[data-mute] span').forEach((el) => { el.textContent = ctx.shortMuted ? 'Muted' : 'Sound on'; });
      toast(ctx.shortMuted ? 'Muted' : 'Sound on');
      return;
    }
    if (e.target.closest('[data-like]')) {
      const item = list[i];
      const res = await api.toggleLike({ id: item.id, title: item.title, thumb: item.thumb, channel: item.channel?.name || '' });
      toast(res.liked ? 'Liked' : 'Removed like');
      return;
    }
    if (e.target.closest('[data-save]')) {
      const item = list[i];
      const res = await api.toggleSaved({ id: item.id, title: item.title, thumb: item.thumb, channel: item.channel?.name || '' });
      toast(res.saved ? 'Saved' : 'Removed');
      return;
    }
    if (p && !e.target.closest('.short-actions')) {
      if (p.video.paused) p.video.play().catch(() => {});
      else p.video.pause();
    }
  });

  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const next = Math.min(list.length - 1, Math.max(0, current + (e.key === 'ArrowDown' ? 1 : -1)));
    shell.querySelector(`.short[data-i="${next}"]`)?.scrollIntoView({ behavior: 'smooth' });
  };
  document.addEventListener('keydown', onKey);
  // Wheel: one short per gesture (shell snap-scroll alone is unreliable with
  // overlay/holder layers eating the gesture on some browsers).
  let wheelLock = 0;
  const goTo = (i) => {
    const next = Math.min(list.length - 1, Math.max(0, i));
    shell.querySelector(`.short[data-i="${next}"]`)?.scrollIntoView({ behavior: 'smooth' });
  };
  const onWheel = (e) => {
    if (Math.abs(e.deltaY) < 24) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelLock < 650) return;
    wheelLock = now;
    goTo(current + (e.deltaY > 0 ? 1 : -1));
  };
  shell.addEventListener('wheel', onWheel, { passive: false });
  // Touch swipe fallback: native snap-scroll normally handles it; only step
  // manually if the shell did not move during the gesture.
  let touchY = null, touchScroll = 0;
  const onTouchStart = (e) => { touchY = e.touches[0].clientY; touchScroll = shell.scrollTop; };
  const onTouchEnd = (e) => {
    if (touchY === null) return;
    const dy = touchY - e.changedTouches[0].clientY;
    touchY = null;
    if (Math.abs(dy) > 60 && Math.abs(shell.scrollTop - touchScroll) < 8) goTo(current + (dy > 0 ? 1 : -1));
  };
  shell.addEventListener('touchstart', onTouchStart, { passive: true });
  shell.addEventListener('touchend', onTouchEnd, { passive: true });
  setTimeout(() => play(0), 60);

  return () => {
    document.removeEventListener('keydown', onKey);
    shell.removeEventListener('wheel', onWheel);
    shell.removeEventListener('touchstart', onTouchStart);
    shell.removeEventListener('touchend', onTouchEnd);
    io.disconnect();
    for (const [, p] of players) p.destroy();
    players.clear();
  };
}

// =====================================================================================
// Channel
// =====================================================================================

export async function channel(root, params, ctx) {
  const id = params.get('id');
  let tab = params.get('tab') || 'home';
  root.innerHTML = `<div class="page"><div class="skeleton" style="height:132px;border-radius:var(--r-xl)"></div><div class="skeleton sk-line" style="width:40%;height:22px;margin-top:16px"></div>${skeletonCards(8)}</div>`;

  let data;
  try {
    data = await api.channel(id, tab);
  } catch (e) {
    root.innerHTML = `<div class="page">${errorBox(e.message, `/channel/${id}`)}</div>`;
    return;
  }
  if (ctx.cancelled) return;
  const c = data.channel;

  const tabs = [
    ['home', 'Home'],
    ['videos', 'Videos'],
    ['shorts', 'Shorts'],
    ['playlists', 'Playlists'],
    ['about', 'About'],
  ];

  const about = tab === 'about';
  const items = about ? [] : data.items.filter((i) => i.type === 'video');
  const playlists = data.items.filter((i) => i.type === 'playlist');
  const shortsList = data.shorts || [];

  let body = '';
  if (about) {
    body = `<div class="list" style="margin-top:12px">
      <div class="list-item"><div class="ico">${icon('user')}</div><div class="label"><b>${esc(c.subs || '—')}</b><span>Subscribers</span></div></div>
      <div class="list-item"><div class="ico">${icon('play')}</div><div class="label"><b>${esc(c.videos || '—')}</b><span>Videos</span></div></div>
      <div class="list-item"><div class="ico">${icon('history')}</div><div class="label"><b>${esc(c.joined || '—')}</b><span>Joined</span></div></div>
      <div class="list-item"><div class="ico">${icon('explore')}</div><div class="label"><b>${esc(c.country || '—')}</b><span>Country</span></div></div>
    </div>
    <div class="desc-box" style="margin-top:14px;max-height:none">${esc(c.description || 'No description.')}</div>`;
  } else if (tab === 'playlists') {
    body = playlists.length
      ? `<div class="grid" style="margin-top:12px">${playlists.map(playlistCard).join('')}</div>`
      : empty('playlist', 'No playlists', 'This channel has no public playlists.');
  } else if (tab === 'shorts') {
    body = shortsList.length
      ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-top:12px">${shortsList
          .map(
            (s) => `<a class="card" href="#/shorts/${esc(s.id)}" data-nav="/shorts/${esc(s.id)}">
          <div class="thumb-wrap" style="aspect-ratio:9/16;border-radius:var(--r-lg)">
            <img loading="lazy" src="${esc(s.thumb || `https://i.ytimg.com/vi/${s.id}/frame0.jpg`)}" alt="">
          </div>
          <div class="card-text" style="padding-top:8px"><div class="card-title" style="font-size:13px">${esc(s.title)}</div>
          <div class="card-meta">${esc(s.views || '')}</div></div></a>`
          )
          .join('')}</div>`
      : empty('shorts', 'No Shorts', 'This channel has not posted Shorts.');
  } else if (tab === 'videos' || (tab === 'home' && items.length)) {
    body = items.length
      ? `<div class="grid" style="margin-top:12px">${items.map(videoCard).join('')}</div>`
      : empty('play', 'No videos', 'Nothing public here yet.');
  } else if (data.shelves && data.shelves.length) {
    body = data.shelves.map((s) => shelf(s.title, s.items)).join('');
  } else {
    body = empty('play', 'Nothing here', 'This channel has no public videos.');
  }

  root.innerHTML = `<div class="page">
    <div class="ch-banner">${c.banner ? `<img src="${esc(c.banner)}" alt="" onerror="this.remove()">` : ''}</div>
    <div class="ch-head">
      <div class="avatar">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" onerror="this.remove()">` : esc(initials(c.title))}</div>
      <div style="min-width:0;flex:1">
        <h1>${esc(c.title || 'Channel')}</h1>
        <div class="ch-meta">${esc(c.handle || '')}${c.handle && c.subs ? ' · ' : ''}${esc(c.subs || '')}${c.videos ? ` · ${esc(c.videos)}` : ''}</div>
      </div>
    </div>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
      <button class="btn ${data.subscribed ? 'on' : 'btn-primary'}" data-sub>${data.subscribed ? 'Subscribed' : 'Subscribe'}</button>
      <button class="btn" data-share>${icon('share')} Share</button>
    </div>
    <div class="tabs">${tabs
      .map(([k, l]) => `<a class="tablink ${k === tab ? 'active' : ''}" href="#/channel/${esc(id)}?tab=${k}" data-nav="/channel/${esc(id)}?tab=${k}">${l}</a>`)
      .join('')}</div>
    ${body}
    ${data.token && !about ? `<div style="text-align:center;margin:26px 0"><button class="btn" data-more>Load more</button></div>` : ''}
  </div>`;

  root.querySelector('[data-sub]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const res = await api.toggleSubscription({ id, name: c.title, thumb: c.avatar, subs: c.subs });
    btn.classList.toggle('btn-primary', !res.subscribed);
    btn.classList.toggle('on', res.subscribed);
    btn.textContent = res.subscribed ? 'Subscribed' : 'Subscribe';
    toast(res.subscribed ? `Subscribed to ${c.title}` : 'Unsubscribed');
    ctx.refreshState();
  });

  root.querySelector('[data-share]')?.addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#/channel/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Channel link copied');
    } catch {
      toast(url);
    }
  });

  root.querySelector('[data-more]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.textContent = 'Loading…';
    try {
      const more = await api.continuation(data.token);
      const grid = root.querySelector('.grid');
      const vids = more.items.filter((i) => i.type === 'video');
      if (grid && vids.length) grid.insertAdjacentHTML('beforeend', vids.map(videoCard).join(''));
      if (!more.token) btn.remove();
      else {
        data.token = more.token;
        btn.textContent = 'Load more';
      }
    } catch (err) {
      btn.textContent = 'Load more';
      toast('Could not load more.');
    }
  });
}

// =====================================================================================
// Subscriptions
// =====================================================================================

export async function subs(root, params, ctx) {
  const list = ctx.state.subscriptions || [];
  root.innerHTML = `<div class="page">${head('Subscriptions', plural(list.length, 'channel'))}${skeletonCards(6)}</div>`;

  if (!list.length) {
    root.innerHTML = `<div class="page">${head('Subscriptions')}${empty(
      'subs',
      'No subscriptions yet',
      'Subscribe to a channel and its newest uploads show up here.',
      `<a class="btn btn-primary" href="#/explore" data-nav="/explore">Find channels</a>`
    )}</div>`;
    return;
  }

  let feed = { items: [] };
  try {
    feed = await api.subsFeed();
  } catch {}
  if (ctx.cancelled) return;

  root.innerHTML = `<div class="page">
    ${head('Subscriptions', plural(list.length, 'channel'))}
    <div class="rail-scroll" style="gap:12px">
      ${list
        .map(
          (s) => `<a href="#/channel/${esc(s.id)}" data-nav="/channel/${esc(s.id)}" style="flex:0 0 84px;text-align:center;display:block">
        <div class="avatar" style="width:64px;height:64px;margin:0 auto 8px">${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : esc(initials(s.name))}</div>
        <div class="tiny" style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.name)}</div>
      </a>`
        )
        .join('')}
    </div>
    <div class="section-head"><h2>Latest uploads</h2></div>
    ${
      feed.items && feed.items.length
        ? `<div class="grid">${feed.items.map(videoCard).join('')}</div>`
        : empty('clock', 'Nothing new', 'Your channels have not posted anything recently.')
    }
  </div>`;
}

// =====================================================================================
// Library
// =====================================================================================

export async function library(root, params, ctx) {
  const st = ctx.state;
  const hist = (st.history || []).slice(0, 8);
  const playlists = st.playlists || [];
  const saved = (st.saved || []).slice(0, 8);
  const liked = (st.likes || []).slice(0, 8);

  root.innerHTML = `<div class="page">
    ${head('Library')}
    <div class="list">
      <a class="list-item" href="#/history" data-nav="/history"><div class="ico">${icon('history')}</div>
        <div class="label"><b>History</b><span>${hist.length ? `${plural(st.history.length, 'video')} watched` : 'Nothing watched yet'}</span></div>
        <span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/downloads" data-nav="/downloads"><div class="ico">${icon('download')}</div>
        <div class="label"><b>Saved &amp; downloads</b><span>${plural((st.saved || []).length, 'video')}</span></div>
        <span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/liked" data-nav="/liked"><div class="ico">${icon('like')}</div>
        <div class="label"><b>Liked videos</b><span>${plural((st.likes || []).length, 'video')}</span></div>
        <span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/settings" data-nav="/settings"><div class="ico">${icon('settings')}</div>
        <div class="label"><b>Settings</b><span>Theme, quality, playback</span></div>
        <span class="chev">${icon('chevron')}</span></a>
    </div>

    <div class="section-head"><h2>Playlists</h2>
      <button class="more" data-newpl>${icon('plus')} New</button></div>
    ${
      playlists.length
        ? `<div class="grid">${playlists
            .map(
              (p) => `<a class="card" href="#/pl/${esc(p.id)}" data-nav="/pl/${esc(p.id)}">
          <div class="thumb-wrap" style="background:linear-gradient(135deg,var(--coral-tint),var(--surface-container));display:grid;place-items:center">
            ${p.items[0] ? `<img src="${esc(p.items[0].thumb)}" alt="" style="opacity:.9">` : `<span style="color:var(--coral-deep)">${icon('playlist')}</span>`}
            <span class="dur" style="left:8px;right:auto">${p.items.length} videos</span>
          </div>
          <div class="card-body"><div class="card-text"><div class="card-title">${esc(p.name)}</div>
          <div class="card-meta">Playlist</div></div></div></a>`
            )
            .join('')}</div>`
        : empty('playlist', 'No playlists yet', 'Create one to collect videos you want to keep.', `<button class="btn btn-primary" data-newpl>Create playlist</button>`)
    }

    ${hist.length ? `<div class="section-head"><h2>Recently watched</h2><a class="more" href="#/history" data-nav="/history">See all</a></div>
      <div class="rail-scroll">${hist.map((h) => videoCard({ ...h, channel: { id: h.channelId, name: h.channel }, progress: h.durationSec ? h.position / h.durationSec : 0 })).join('')}</div>` : ''}

    ${liked.length ? `<div class="section-head"><h2>Liked</h2><a class="more" href="#/liked" data-nav="/liked">See all</a></div>
      <div class="rail-scroll">${liked.map((h) => videoCard({ ...h, channel: { id: h.channelId, name: h.channel } })).join('')}</div>` : ''}
  </div>`;

  root.querySelectorAll('[data-newpl]').forEach((b) =>
    b.addEventListener('click', async () => {
      const name = await prompt('New playlist', 'Playlist name');
      if (!name) return;
      await api.createPlaylist(name);
      toast('Playlist created');
      ctx.refreshState();
      ctx.rerender();
    })
  );
}

// =====================================================================================
// History
// =====================================================================================

export async function history(root, params, ctx) {
  const list = ctx.state.history || [];
  root.innerHTML = `<div class="page">
    ${head('History', plural(list.length, 'video'))}
    ${
      list.length
        ? `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn btn-sm" data-clear>${icon('trash')} Clear all</button></div>
           <div class="grid">${list
             .map(
               (h) => `<div style="position:relative">
            ${videoCard({ ...h, channel: { id: h.channelId, name: h.channel }, progress: h.durationSec ? h.position / h.durationSec : 0 })}
            <button class="icon-btn" data-del="${esc(h.id)}" style="position:absolute;top:6px;right:6px;background:rgba(0,0,0,.55);color:#fff;width:30px;height:30px" aria-label="Remove">${icon('close')}</button>
          </div>`
             )
             .join('')}</div>`
        : empty('history', 'No history yet', 'Videos you watch are listed here.', `<a class="btn btn-primary" href="#/" data-nav="/">Browse</a>`)
    }
  </div>`;

  root.querySelector('[data-clear]')?.addEventListener('click', async () => {
    await api.clearHistory();
    toast('History cleared');
    ctx.refreshState();
    ctx.rerender();
  });
  root.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await api.removeHistory(b.dataset.del);
      ctx.refreshState();
      ctx.rerender();
    })
  );
}

// =====================================================================================
// Playlist (remote YouTube or local)
// =====================================================================================

export async function playlist(root, params, ctx) {
  const id = params.get('id');
  const local = (ctx.state.playlists || []).find((p) => p.id === id);

  if (local) {
    root.innerHTML = `<div class="page">
      <div class="ch-banner" style="height:110px;display:grid;place-items:center;color:var(--coral-deep)">${icon('playlist')}</div>
      <div class="ch-head"><div><h1>${esc(local.name)}</h1><div class="ch-meta">${local.items.length} videos · your playlist</div></div></div>
      <div style="display:flex;gap:8px;margin:8px 0 14px">
        <a class="btn btn-primary" href="#/watch/${esc(local.items[0]?.id || '')}" data-nav="/watch/${esc(local.items[0]?.id || '')}">${icon('play')} Play all</a>
        <button class="btn" data-delpl>${icon('trash')} Delete</button>
      </div>
      ${
        local.items.length
          ? local.items
              .map(
                (v, i) => `<div style="position:relative">${rowItem({ ...v, channel: { id: v.channelId, name: v.channel } }, { trailing: `<span class="mono tiny muted">${i + 1}</span>` })}
              <button class="icon-btn" data-rm="${esc(v.id)}" style="position:absolute;top:8px;right:8px;width:30px;height:30px" aria-label="Remove">${icon('close')}</button></div>`
              )
              .join('')
          : empty('playlist', 'Empty playlist', 'Add videos from any watch page.')
      }
    </div>`;
    root.querySelector('[data-delpl]')?.addEventListener('click', async () => {
      await api.deletePlaylist(id);
      toast('Playlist deleted');
      ctx.refreshState();
      ctx.navigate('/library');
    });
    root.querySelectorAll('[data-rm]').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await api.removeFromPlaylist(id, b.dataset.rm);
        ctx.refreshState();
        ctx.rerender();
      })
    );
    return;
  }

  root.innerHTML = `<div class="page"><div class="skeleton" style="height:120px;border-radius:var(--r-xl)"></div>${skeletonCards(6)}</div>`;
  let data;
  try {
    data = await api.playlist(id);
  } catch (e) {
    root.innerHTML = `<div class="page">${errorBox(e.message, `/playlist/${id}`)}</div>`;
    return;
  }
  if (ctx.cancelled) return;
  const p = data.playlist;

  root.innerHTML = `<div class="page">
    <div class="ch-banner" style="height:140px">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" onerror="this.remove()">` : ''}</div>
    <div class="ch-head"><div><h1>${esc(p.title)}</h1>
      <div class="ch-meta">${esc(p.author || '')}${p.author ? ' · ' : ''}${esc(p.count || '')}</div></div></div>
    <div style="display:flex;gap:8px;margin:10px 0 16px">
      <a class="btn btn-primary" href="#/watch/${esc(data.items[0]?.id || '')}" data-nav="/watch/${esc(data.items[0]?.id || '')}">${icon('play')} Play all</a>
      <button class="btn" data-saveall>${icon('save')} Save</button>
    </div>
    ${data.items.map((v, i) => rowItem(v, { trailing: `<span class="mono tiny muted">${i + 1}</span>` })).join('')}
    ${data.token ? `<div style="text-align:center;margin:24px 0"><button class="btn" data-more>Load more</button></div>` : ''}
  </div>`;

  root.querySelector('[data-saveall]')?.addEventListener('click', async () => {
    for (const v of data.items.slice(0, 20)) await api.toggleSaved(v).catch(() => {});
    toast('Saved first 20 videos');
    ctx.refreshState();
  });

  root.querySelector('[data-more]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.textContent = 'Loading…';
    try {
      const more = await api.continuation(data.token);
      const vids = more.items.filter((i) => i.type === 'video');
      btn.insertAdjacentHTML('beforebegin', vids.map((v) => rowItem(v)).join(''));
      if (!more.token) btn.remove();
      else {
        data.token = more.token;
        btn.textContent = 'Load more';
      }
    } catch {
      btn.textContent = 'Load more';
      toast('Could not load more.');
    }
  });
}

// =====================================================================================
// Saved & downloads
// =====================================================================================

export async function downloads(root, params, ctx) {
  const saved = ctx.state.saved || [];
  root.innerHTML = `<div class="page">
    ${head('Saved & downloads', 'Saved videos play here; download keeps an MP4 on your device.')}
    ${
      saved.length
        ? saved
            .map(
              (v) => `<div style="position:relative">${rowItem({ ...v, channel: { id: v.channelId, name: v.channel } }, {
                trailing: `<button class="btn btn-sm" data-dl="${esc(v.id)}">${icon('download')}</button>`,
              })}</div>`
            )
            .join('')
        : empty('download', 'Nothing saved', 'Tap Save on a video to keep it here.', `<a class="btn btn-primary" href="#/" data-nav="/">Browse</a>`)
    }
  </div>`;

  root.querySelectorAll('[data-dl]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = b.dataset.dl;
      b.textContent = '…';
      try {
        const data = await api.watch(id);
        const best = (data.video.progressive || [])[0];
        if (!best) throw new Error('no stream');
        const a = document.createElement('a');
        a.href = mediaUrl(best.url);
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('Opened stream in a new tab — long-press / right-click to save it.');
      } catch {
        toast('This video has no downloadable stream.');
      }
      b.innerHTML = icon('download');
    })
  );
}

export async function liked(root, params, ctx) {
  const list = ctx.state.likes || [];
  root.innerHTML = `<div class="page">
    ${head('Liked videos', plural(list.length, 'video'))}
    ${list.length ? `<div class="grid">${list.map((v) => videoCard({ ...v, channel: { id: v.channelId, name: v.channel } })).join('')}</div>` : empty('like', 'No likes yet', 'Videos you like land here.')}
  </div>`;
}

// =====================================================================================
// Settings
// =====================================================================================

export async function settings(root, params, ctx) {
  const s = ctx.state.settings || {};
  const seg = (name, options, current) =>
    `<div class="segmented" data-seg="${name}">${options
      .map((o) => `<button class="${String(o.value) === String(current) ? 'on' : ''}" data-val="${esc(o.value)}">${esc(o.label)}</button>`)
      .join('')}</div>`;

  root.innerHTML = `<div class="page">
    ${head('Settings')}
    <div class="list">
      <div class="list-item" style="display:block">
        <div class="label" style="margin-bottom:2px"><b>Appearance</b><span>Soft white or dimmed</span></div>
        ${seg('theme', [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }], s.theme)}
      </div>
      <div class="list-item" style="display:block">
        <div class="label" style="margin-bottom:2px"><b>Video quality</b><span>Used when a video starts</span></div>
        ${seg(
          'quality',
          [
            { value: 'auto', label: 'Auto' },
            { value: '1080', label: '1080p' },
            { value: '720', label: '720p' },
            { value: '480', label: '480p' },
            { value: '360', label: '360p' },
          ],
          s.quality
        )}
      </div>
      <label class="list-item"><div class="ico">${icon('next')}</div>
        <div class="label"><b>Autoplay next</b><span>Play the first related video when one ends</span></div>
        <span class="switch"><input type="checkbox" data-toggle="autoplay" ${s.autoplay ? 'checked' : ''} /></span></label>
      <label class="list-item"><div class="ico">${icon('sparkle')}</div>
        <div class="label"><b>Ambient glow</b><span>Blur the thumbnail behind the player</span></div>
        <span class="switch"><input type="checkbox" data-toggle="ambient" ${s.ambient ? 'checked' : ''} /></span></label>
      <label class="list-item"><div class="ico">${icon('offline')}</div>
        <div class="label"><b>Data saver</b><span>Prefer smaller streams on mobile data</span></div>
        <span class="switch"><input type="checkbox" data-toggle="dataSaver" ${s.dataSaver ? 'checked' : ''} /></span></label>
      <button class="list-item" data-clearhist><div class="ico">${icon('trash')}</div>
        <div class="label"><b>Clear watch history</b><span>${plural((ctx.state.history || []).length, 'entry').replace('entrys', 'entries')}</span></div>
        <span class="chev">${icon('chevron')}</span></button>
      <button class="list-item" data-health><div class="ico">${icon('refresh')}</div>
        <div class="label"><b>Connection check</b><span>Test the YouTube session</span></div>
        <span class="chev">${icon('chevron')}</span></button>
    </div>
    <div class="muted tiny" style="margin-top:18px;line-height:1.6">
      VidZe web talks to YouTube directly for everything you see — search, shelves, channels, comments and streams.
      Nothing here is a mock: the videos are the real ones.
    </div>
  </div>`;

  root.querySelectorAll('[data-seg]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-val]');
      if (!b) return;
      const key = el.dataset.seg;
      const val = b.dataset.val;
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      await api.setSettings({ [key]: val });
      ctx.state.settings[key] = val;
      if (key === 'theme') ctx.applyTheme(val);
    });
  });

  root.querySelectorAll('[data-toggle]').forEach((el) => {
    el.addEventListener('change', async () => {
      const key = el.dataset.toggle;
      await api.setSettings({ [key]: el.checked });
      ctx.state.settings[key] = el.checked;
      if (key === 'ambient') toast(el.checked ? 'Ambient glow on' : 'Ambient glow off');
    });
  });

  root.querySelector('[data-clearhist]').addEventListener('click', async () => {
    await api.clearHistory();
    toast('History cleared');
    ctx.refreshState();
    ctx.rerender();
  });

  root.querySelector('[data-health]').addEventListener('click', async () => {
    const t = toast('Checking…');
    try {
      const h = await api.health();
      toast(`Search ${h.search ? 'ok' : 'failing'} · visitor id ${h.visitor ? 'ok' : 'missing'}`);
    } catch {
      toast('The server did not answer.');
    }
  });
}

// =====================================================================================
// Notifications & profile
// =====================================================================================

export async function notifications(root, params, ctx) {
  const list = ctx.state.notifications || [];
  root.innerHTML = `<div class="page">
    ${head('Notifications')}
    ${
      list.length
        ? `<div class="list">${list
            .map(
              (n) => `<a class="list-item" href="#${esc(n.link || '/')}" data-nav="${esc(n.link || '/')}">
          <div class="ico">${icon('bell')}</div>
          <div class="label"><b>${esc(n.title)}</b><span>${esc(n.body)} · ${timeAgo(n.at)}</span></div>
          ${!n.read ? '<span class="dot" style="width:8px;height:8px;border-radius:50%;background:var(--coral-red)"></span>' : ''}
        </a>`
            )
            .join('')}</div>`
        : empty('bell', 'All quiet', 'New uploads from your subscriptions will appear here.')
    }
  </div>`;
  await api.readNotifications().catch(() => {});
  ctx.refreshState();
}

export async function you(root, params, ctx) {
  const st = ctx.state;
  root.innerHTML = `<div class="page">
    <div class="ch-head" style="padding-top:10px">
      <div class="avatar" style="width:76px;height:76px;font-size:26px">${esc(initials('VidZe Viewer'))}</div>
      <div><h1>You</h1><div class="ch-meta">Local profile · no account needed</div></div>
    </div>
    <div class="list" style="margin-top:14px">
      <a class="list-item" href="#/history" data-nav="/history"><div class="ico">${icon('history')}</div><div class="label"><b>History</b><span>${plural((st.history || []).length, 'video')}</span></div><span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/library" data-nav="/library"><div class="ico">${icon('library')}</div><div class="label"><b>Library</b><span>${plural((st.playlists || []).length, 'playlist')} · ${(st.saved || []).length} saved</span></div><span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/subs" data-nav="/subs"><div class="ico">${icon('subs')}</div><div class="label"><b>Subscriptions</b><span>${plural((st.subscriptions || []).length, 'channel')}</span></div><span class="chev">${icon('chevron')}</span></a>
      <a class="list-item" href="#/settings" data-nav="/settings"><div class="ico">${icon('settings')}</div><div class="label"><b>Settings</b><span>Theme, quality, playback</span></div><span class="chev">${icon('chevron')}</span></a>
    </div>
    <div class="muted tiny" style="margin-top:20px">VidZe web · running on your own machine, reading real YouTube data.</div>
  </div>`;
}

export const screens = {
  home,
  explore,
  search,
  watch,
  shorts,
  channel,
  subs,
  library,
  history,
  playlist,
  downloads,
  liked,
  settings,
  notifications,
  you,
};
