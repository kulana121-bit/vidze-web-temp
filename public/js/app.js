/* VidZe web — shell, router and app state. */

import { api } from './api.js?v=14';
import { icon, esc, initials, toast } from './ui.js?v=14';
import { screens } from './screens.js?v=14';

const ROUTES = [
  { re: /^\/?$/, name: 'home' },
  { re: /^\/explore$/, name: 'explore' },
  { re: /^\/search$/, name: 'search' },
  { re: /^\/watch\/([\w-]+)$/, name: 'watch', keys: ['id'] },
  { re: /^\/shorts$/, name: 'shorts' },
  { re: /^\/shorts\/([\w-]+)$/, name: 'shorts', keys: ['id'] },
  { re: /^\/channel\/([\w-]+)$/, name: 'channel', keys: ['id'] },
  { re: /^\/subs$/, name: 'subs' },
  { re: /^\/library$/, name: 'library' },
  { re: /^\/history$/, name: 'history' },
  { re: /^\/playlist\/([\w-]+)$/, name: 'playlist', keys: ['id'] },
  { re: /^\/pl\/([\w-]+)$/, name: 'playlist', keys: ['id'] },
  { re: /^\/downloads$/, name: 'downloads' },
  { re: /^\/liked$/, name: 'liked' },
  { re: /^\/settings$/, name: 'settings' },
  { re: /^\/notifications$/, name: 'notifications' },
  { re: /^\/you$/, name: 'you' },
];

const NAV = [
  { path: '/', label: 'Home', icon: 'home' },
  { path: '/explore', label: 'Explore', icon: 'explore' },
  { path: '/shorts', label: 'Shorts', icon: 'shorts' },
  { path: '/subs', label: 'Subs', icon: 'subs' },
  { path: '/library', label: 'Library', icon: 'library' },
];

const RAIL_NAV = [
  { path: '/', label: 'Home', icon: 'home' },
  { path: '/explore', label: 'Explore', icon: 'explore' },
  { path: '/shorts', label: 'Shorts', icon: 'shorts' },
  { path: '/subs', label: 'Subscriptions', icon: 'subs' },
  { path: '/library', label: 'Library', icon: 'library' },
  { path: '/history', label: 'History', icon: 'history' },
  { path: '/downloads', label: 'Saved & downloads', icon: 'download' },
  { path: '/settings', label: 'Settings', icon: 'settings' },
];

const ctx = {
  state: { settings: {}, history: [], subscriptions: [], playlists: [], saved: [], likes: [], notifications: [] },
  cancelled: false,
  shortMuted: true,
  setQuery(p) {
    const q = new URLSearchParams(p).toString();
    history.replaceState(null, '', `#/search${q ? '?' + q : ''}`);
  },
  navigate(path) {
    if (location.hash === '#' + path) return render(true);
    location.hash = path;
  },
  async rerender() {
    await ctx.refreshState();
    render(true);
  },
  applyTheme(mode) {
    const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#141416' : '#fafafa');
    localStorage.setItem('vidze.theme', mode);
  },
  async refreshState() {
    try {
      ctx.state = await api.state();
      paintShell();
    } catch {}
  },
  trackProgress(video) {
    const now = Date.now();
    if (ctx._lastTrack && now - ctx._lastTrack < 6000) return;
    ctx._lastTrack = now;
    api
      .addHistory({
        id: video.id,
        title: video.title,
        channel: video.author || video.channel?.name || video.channel || '',
        channelId: video.channelId || video.channel?.id || '',
        thumb: video.thumb || (video.thumbnails && video.thumbnails[video.thumbnails.length - 1]) || '',
        duration: video.duration || '',
        durationSec: video.durationSec || video.lengthSeconds || 0,
        position: video.position || 0,
      })
      .then(() => {
        ctx.state.history = ctx.state.history || [];
      })
      .catch(() => {});
  },
  setResume(v) {
    ctx._resume = v;
    paintResume();
  },
  // Floating mini-player: the live player element is moved, not recreated,
  // so playback (video + companion audio) never interrupts.
  adoptMini(player, meta) {
    if (ctx._mini && ctx._mini.player !== player) ctx.closeMini();
    ctx._mini = { player, meta, wasPlaying: !player.paused };
    clearTimeout(player._clickTimer);
    player._miniMode = true;
    paintMiniPlayer();
    player.resumeAfterMove(ctx._mini.wasPlaying);
  },
  takeMini(id) {
    if (!ctx._mini) return null;
    if (ctx._mini.meta.id !== id) { ctx.closeMini(); return null; }
    const m = ctx._mini; ctx._mini = null;
    m.wasPlaying = !m.player.paused; // capture BEFORE any element move
    clearTimeout(m.player._clickTimer);
    m.player._miniMode = false;
    const el = document.getElementById('mini');
    el.classList.remove('show', 'playing-mini');
    // Do NOT innerHTML='' here: that detaches the stage/video from the DOM
    // (browser pauses it). Watch screen moves the stage out first, then
    // clears #mini.
    return m;
  },
  closeMini() {
    if (!ctx._mini) return;
    const m = ctx._mini; ctx._mini = null;
    try { m.player.destroy(); } catch {}
    const el = document.getElementById('mini');
    el.classList.remove('show', 'playing-mini'); el.innerHTML = '';
    paintResume();
  },
};

// ---- shell ----------------------------------------------------------------------

function closeSuggestions() {
  const b = document.getElementById('top-sug');
  if (b) { b.style.display = 'none'; b.innerHTML = ''; }
}
function paintShell() {
  const prevQ = document.getElementById('topq')?.value || '';
  const rail = document.getElementById('rail');
  const subs = (ctx.state.subscriptions || []).slice(0, 12);
  rail.innerHTML = `
    <div class="brand"><span class="brand-mark">${icon('play')}</span>VidZe</div>
    <nav>${RAIL_NAV.map(
      (n) => `<a class="rail-link" href="#${n.path}" data-nav="${n.path}">${icon(n.icon)}<span>${n.label}</span></a>`
    ).join('')}</nav>
    ${subs.length ? `<div class="rail-sub">Subscriptions</div><div class="rail-subs">${subs
      .map(
        (s) => `<a class="rail-sub-item" href="#/channel/${esc(s.id)}" data-nav="/channel/${esc(s.id)}">
        <span class="avatar">${s.thumb ? `<img src="${esc(s.thumb)}" alt="" onerror="this.remove()">` : esc(initials(s.name))}</span>
        <span style="overflow:hidden;text-overflow:ellipsis">${esc(s.name)}</span></a>`
      )
      .join('')}</div>` : ''}
  `;

  const unread = (ctx.state.notifications || []).some((n) => !n.read);
  document.getElementById('topbar').innerHTML = `
    <a class="brand" href="#/" data-nav="/" style="display:none"></a>
    <div class="searchbar" id="topsearch" role="search">
      ${icon('search')}
      <input id="topq" type="search" placeholder="Search YouTube" enterkeyhint="search" autocomplete="off" aria-label="Search" />
    </div>
    <div class="topbar-spacer"></div>
    <a class="icon-btn" href="#/notifications" data-nav="/notifications" aria-label="Notifications">${icon('bell')}${unread ? '<span class="dot"></span>' : ''}</a>
    <a class="icon-btn" href="#/you" data-nav="/you" aria-label="You">${icon('user')}</a>
  `;
  const tq = document.getElementById('topq');
  if (tq) {
    if (prevQ) tq.value = prevQ;
    let sugBox = document.getElementById('top-sug');
    if (!sugBox) { sugBox = document.createElement('div'); sugBox.id = 'top-sug'; sugBox.className = 'top-sug'; document.body.appendChild(sugBox); }
    let sugTimer = null;
    tq.addEventListener('input', () => {
      clearTimeout(sugTimer);
      const v = tq.value.trim();
      if (v.length < 2) { sugBox.innerHTML = ''; sugBox.style.display = 'none'; return; }
      sugTimer = setTimeout(async () => {
        try {
          const s = await api.suggest(v);
          if (!s.suggestions.length || tq.value.trim() !== v) return;
          const r = tq.getBoundingClientRect();
          sugBox.style.cssText = `display:block;left:${r.left}px;top:${r.bottom + 6}px;width:${Math.max(r.width, 260)}px`;
          sugBox.innerHTML = `<div class="suggestions" style="margin:0">${s.suggestions.slice(0, 8).map((t) => `<button class="suggestion" data-topsug="${esc(t)}">${icon('search')}<span>${esc(t)}</span></button>`).join('')}</div>`;
          sugBox.querySelectorAll('[data-topsug]').forEach((b) => b.addEventListener('click', () => {
            sugBox.style.display = 'none'; tq.value = b.dataset.topsug;
            ctx.navigate(`/search?q=${encodeURIComponent(b.dataset.topsug)}`);
          }));
        } catch {}
      }, 220);
    });
    tq.addEventListener('blur', () => setTimeout(() => { sugBox.style.display = 'none'; }, 180));
    tq.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeSuggestions(); tq.blur(); return; }
      if (e.key !== 'Enter') return;
      closeSuggestions();
      const v = tq.value.trim();
      if (v) {
        ctx.navigate(`/search?q=${encodeURIComponent(v)}`);
        tq.blur();
      }
    });
  }
  // Mobile keeps the brand in the topbar; desktop hides it in favour of the rail.
  const brand = document.querySelector('.topbar .brand');
  if (brand) {
    brand.style.display = window.innerWidth < 900 ? 'flex' : 'none';
    brand.innerHTML = `<span class="brand-mark">${icon('play')}</span>VidZe`;
  }

  document.getElementById('tabbar').innerHTML = NAV.map(
    (n) => `<a class="tab" href="#${n.path}" data-nav="${n.path}">${icon(n.icon)}<span>${n.label}</span></a>`
  ).join('');
  markActive();
}

function markActive() {
  const path = currentPath();
  const key = path.split('?')[0];
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const target = a.dataset.nav || '';
    const t = target.split('?')[0];
    const active =
      t === key ||
      (t === '/' && key === '/') ||
      (t !== '/' && t !== '' && key.startsWith(t) && t.length > 1);
    a.classList.toggle('active', active && (a.classList.contains('tab') || a.classList.contains('rail-link')));
  });
}

function paintMiniPlayer() {
  const el = document.getElementById('mini');
  const m = ctx._mini;
  if (!m) return;
  el.className = 'mini playing-mini show';
  el.innerHTML = `<div class="mini-stage"></div>
    <div class="mini-meta"><div class="t"><b>${esc(m.meta.title)}</b><span>${esc(m.meta.channel || '')}</span></div>
    <button class="icon-btn" data-mini-play aria-label="Play or pause">${icon(m.player.paused ? 'play' : 'pause')}</button>
    <button class="icon-btn" data-mini-close aria-label="Close miniplayer">${icon('close')}</button></div>`;
  el.querySelector('.mini-stage').appendChild(m.player.stage);
  m.player.opts.onPlayState = (playing) => {
    const b = el.querySelector('[data-mini-play]');
    if (b) b.innerHTML = icon(playing ? 'pause' : 'play');
  };
  el.querySelector('[data-mini-play]').addEventListener('click', (e) => { e.stopPropagation(); m.player.toggle(); });
  el.querySelector('[data-mini-close]').addEventListener('click', (e) => { e.stopPropagation(); ctx.closeMini(); });
  el.querySelector('.mini-stage').addEventListener('click', () => ctx.navigate(`/watch/${m.meta.id}`));
  el.querySelector('.mini-meta .t').addEventListener('click', () => ctx.navigate(`/watch/${m.meta.id}`));
  el.onclick = null;
}

function paintResume() {
  if (ctx._mini) { paintMiniPlayer(); return; }
  const el = document.getElementById('mini');
  el.classList.remove('playing-mini');
  const v = ctx._resume;
  const path = currentPath();
  if (!v || path.startsWith('/watch') || path.startsWith('/shorts')) {
    el.classList.remove('show');
    return;
  }
  const p = ctx.state.history.find((h) => h.id === v.id);
  const prog = p && p.durationSec ? Math.min(100, (p.position / p.durationSec) * 100) : 0;
  el.innerHTML = `
    <img src="${esc(v.thumb)}" alt="" onerror="this.style.display='none'">
    <div class="t"><b>${esc(v.title)}</b><span>${prog > 2 ? 'Continue watching' : 'Resume'} · ${esc(v.channel || '')}</span></div>
    <span class="icon-btn" style="width:34px;height:34px">${icon('play')}</span>
    <span class="mini-bar"><i style="width:${prog}%"></i></span>`;
  el.classList.add('show');
  el.onclick = () => ctx.navigate(`/watch/${v.id}`);
}

// ---- router ---------------------------------------------------------------------

function currentPath() {
  const h = location.hash.replace(/^#/, '');
  return h || '/';
}

let cleanup = null;
let renderToken = 0;

async function render(force = false) {
  const token = ++renderToken;
  const raw = currentPath();
  const [pathname, query] = raw.split('?');
  const params = new URLSearchParams(query || '');
  const view = document.getElementById('view');

  let route = null;
  for (const r of ROUTES) {
    const m = pathname.match(r.re);
    if (m) {
      route = { ...r, m };
      break;
    }
  }
  if (!route) {
    view.innerHTML = `<div class="page"><div class="empty"><h3>Page not found</h3><p>${esc(pathname)}</p>
      <a class="btn btn-primary" href="#/" data-nav="/">Go home</a></div></div>`;
    return;
  }
  if (route.keys) route.keys.forEach((k, i) => params.set(k, m1(route.m, i)));

  closeSuggestions();
  ctx._nextRoute = route.name;
  document.body.classList.toggle('route-watch', route.name === 'watch');
  document.body.classList.toggle('route-shorts', route.name === 'shorts');
  document.body.classList.remove('nav-reveal');
  if (route.name === 'search') { const tq = document.getElementById('topq'); if (tq) tq.value = params.get('q') || ''; }
  ctx.cancelled = false;
  if (cleanup) {
    try {
      cleanup();
    } catch {}
    cleanup = null;
  }
  document.querySelectorAll('.sheet, .sheet-backdrop').forEach((n) => n.remove());

  const fn = screens[route.name];
  if (!fn) return;
  markActive();
  try {
    const out = await fn(view, params, ctx);
    if (token === renderToken) cleanup = typeof out === 'function' ? out : null;
    else if (typeof out === 'function') out();
  } catch (e) {
    console.error(e);
    if (token === renderToken) {
      view.innerHTML = `<div class="page"><div class="error-box"><b>Something broke.</b><br>${esc(e.message)}</div></div>`;
    }
  }
  window.scrollTo({ top: 0 });
  markActive();
  paintResume();
}

function m1(m, i) {
  return m[i + 1] || '';
}

// ---- global events ---------------------------------------------------------------

document.addEventListener('click', async (e) => {
  const hide = e.target.closest('[data-hide]');
  if (hide) {
    e.preventDefault(); e.stopPropagation();
    await api.hideVideo({ id: hide.dataset.hide, title: hide.dataset.hideTitle || '', channel: hide.dataset.hideChannel || '' });
    hide.closest('.card, .row')?.remove();
    toast('Got it — we will show less like this');
    return;
  }
  if (!e.target.closest('#topsearch') && !e.target.closest('#top-sug')) closeSuggestions();
  const nav = e.target.closest('[data-nav]');
  if (nav && nav.dataset.nav) {
    e.preventDefault();
    ctx.navigate(nav.dataset.nav);
    return;
  }
  const retry = e.target.closest('[data-retry]');
  if (retry) {
    e.preventDefault();
    ctx.navigate(retry.dataset.retry || '/');
  }
});

window.addEventListener('hashchange', () => { closeSuggestions(); render(); });
let lastScrollY = 0;
window.addEventListener('scroll', () => {
  document.getElementById('topbar').classList.toggle('scrolled', window.scrollY > 4);
  if (document.body.classList.contains('route-watch')) {
    const y = window.scrollY;
    if (y < 80 || y < lastScrollY - 24) document.body.classList.add('nav-reveal');
    else if (y > lastScrollY + 24 && y > 240) document.body.classList.remove('nav-reveal');
    lastScrollY = y;
  }
}, { passive: true });
document.addEventListener('pointermove', (e) => {
  if (!document.body.classList.contains('route-watch')) return;
  if (e.clientY < 72 || e.clientX < 24) document.body.classList.add('nav-reveal'); // top / left edge
  else if (e.clientX > 300 && e.clientY > 120 && document.body.classList.contains('player-playing'))
    document.body.classList.remove('nav-reveal');
}, { passive: true });

window.addEventListener('resize', () => {
  const brand = document.querySelector('.topbar .brand');
  if (brand) brand.style.display = window.innerWidth < 900 ? 'flex' : 'none';
});

// Keyboard: "/" focuses search
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    const q = document.getElementById('topq');
    if (q) q.focus();
    else ctx.navigate('/search');
  }
});

// Surface a script error instead of failing silently: a blank card is worse than
// a line of text that says what broke.
window.addEventListener('error', (e) => {
  if (e && e.message && !/ResizeObserver/.test(e.message)) toast('Something went wrong: ' + e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = (e.reason && (e.reason.message || e.reason)) || '';
  if (msg) toast('Something went wrong: ' + String(msg).slice(0, 90));
});

// ---- boot ------------------------------------------------------------------------

async function boot() {
  const stored = localStorage.getItem('vidze.theme') || 'system';
  ctx.applyTheme(stored);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if ((ctx.state.settings.theme || stored) === 'system') ctx.applyTheme('system');
  });

  paintShell();
  try {
    ctx.state = await api.state();
  } catch (e) {
    toast('The server is not answering.');
  }
  if (ctx.state.settings && ctx.state.settings.theme) ctx.applyTheme(ctx.state.settings.theme);
  paintShell();
  paintResume();
  await render();

  // A gentle health ping so a broken YouTube session is visible early.
  api
    .health()
    .then((h) => {
      if (!h.search) toast('YouTube search is not answering — some screens may be empty.');
    })
    .catch(() => {});
}

// ---- PWA: installable + offline shell -------------------------------------------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.)/.test(location.hostname))) {
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded || sessionStorage.getItem('vidze-sw-v12')) return;
    swReloaded = true; sessionStorage.setItem('vidze-sw-v12', '1'); location.reload();
  });
}

boot();
