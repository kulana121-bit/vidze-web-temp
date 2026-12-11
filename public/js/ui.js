/* VidZe web — small view toolkit: icons, formatters, cards, sheets, toasts. */

const P = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

const F = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" ${extra}>${d}</svg>`;

const ICONS = {
  home: P('<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9.6V20a.9.9 0 0 0 .9.9h4.1v-5.3h3v5.3h4.1a.9.9 0 0 0 .9-.9V9.6"/>'),
  explore: P('<circle cx="12" cy="12" r="8.6"/><path d="m15.4 8.6-2 4.8-4.8 2 2-4.8z"/>'),
  search: P('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>'),
  shorts: P('<rect x="6.2" y="3.4" width="11.6" height="17.2" rx="4.4"/><path d="m10.6 9.4 4.2 2.6-4.2 2.6z" fill="currentColor" stroke="none"/>'),
  subs: P('<rect x="3.2" y="6.4" width="17.6" height="13.2" rx="3.4"/><path d="M7.4 3.4h9.2"/><path d="m10.8 11.2 4 2.3-4 2.3z" fill="currentColor" stroke="none"/>'),
  library: P('<path d="M4 5.6v12.8"/><path d="M8.4 4.4v15.2"/><rect x="12.4" y="5.6" width="7.2" height="12.8" rx="2.2"/>'),
  history: P('<path d="M3.6 12a8.4 8.4 0 1 0 2.6-6.1"/><path d="M3.2 4.4v4.4h4.4"/><path d="M12 8.2V12l2.8 1.8"/>'),
  playlist: P('<path d="M3.4 6.6h11"/><path d="M3.4 11.6h11"/><path d="M3.4 16.6h7"/><path d="m16.4 11.4 4.4 2.6-4.4 2.6z" fill="currentColor" stroke="none"/>'),
  download: P('<path d="M12 3.6v11"/><path d="m7.8 10.6 4.2 4.2 4.2-4.2"/><path d="M4.4 19.4h15.2"/>'),
  settings: P('<circle cx="12" cy="12" r="3.1"/><path d="M19.4 14.2a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H4a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V4a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1z"/>'),
  bell: P('<path d="M18 8.6a6 6 0 1 0-12 0c0 6.2-2.4 7.4-2.4 7.4h16.8S18 14.8 18 8.6"/><path d="M13.7 20a2 2 0 0 1-3.4 0"/>'),
  user: P('<circle cx="12" cy="8.2" r="4"/><path d="M4.6 20.4a7.6 7.6 0 0 1 14.8 0"/>'),
  play: F('<path d="M8 5.1v13.8L19 12z"/>'),
  pause: F('<rect x="6.4" y="5" width="4.2" height="14" rx="1.3"/><rect x="13.4" y="5" width="4.2" height="14" rx="1.3"/>'),
  next: F('<path d="M6 5.2v13.6L16 12z"/><rect x="16.4" y="5" width="2.6" height="14" rx="1.2"/>'),
  prev: F('<path d="M18 5.2v13.6L8 12z"/><rect x="5" y="5" width="2.6" height="14" rx="1.2"/>'),
  volume: P('<path d="M11.2 5.2 6.6 9H3.4v6h3.2l4.6 3.8z"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6"/><path d="M18.2 6.4a8 8 0 0 1 0 11.2"/>'),
  mute: P('<path d="M11.2 5.2 6.6 9H3.4v6h3.2l4.6 3.8z"/><path d="m16 9.6 4.4 4.8"/><path d="m20.4 9.6-4.4 4.8"/>'),
  full: P('<path d="M8.4 3.6H4.2a.6.6 0 0 0-.6.6v4.2"/><path d="M15.6 3.6h4.2a.6.6 0 0 1 .6.6v4.2"/><path d="M15.6 20.4h4.2a.6.6 0 0 0 .6-.6v-4.2"/><path d="M8.4 20.4H4.2a.6.6 0 0 1-.6-.6v-4.2"/>'),
  exitfull: P('<path d="M4.2 8.4h4.2a.6.6 0 0 0 .6-.6V3.6"/><path d="M19.8 8.4h-4.2a.6.6 0 0 1-.6-.6V3.6"/><path d="M19.8 15.6h-4.2a.6.6 0 0 0-.6.6v4.2"/><path d="M4.2 15.6h4.2a.6.6 0 0 1 .6.6v4.2"/>'),
  captions: P('<rect x="3" y="5" width="18" height="14" rx="3.4"/><path d="M9.6 10.4a2.4 2.4 0 1 0 0 3.2"/><path d="M16.4 10.4a2.4 2.4 0 1 0 0 3.2"/>'),
  gear: P('<circle cx="12" cy="12" r="3"/><path d="M12 3.2v2.2M12 18.6v2.2M4.8 12H2.6M21.4 12h-2.2M6.9 6.9 5.3 5.3M18.7 18.7l-1.6-1.6M17.1 6.9l1.6-1.6M5.3 18.7l1.6-1.6"/>'),
  share: P('<circle cx="17.6" cy="5.8" r="2.6"/><circle cx="6.4" cy="12" r="2.6"/><circle cx="17.6" cy="18.2" r="2.6"/><path d="m8.7 10.7 6.6-3.5"/><path d="m8.7 13.3 6.6 3.5"/>'),
  like: P('<path d="M7.4 20.4V10l4.2-6.4a2.2 2.2 0 0 1 3.4 2.6l-1.3 3.4h4.9a2.2 2.2 0 0 1 2.1 2.8l-1.7 6.4a2.2 2.2 0 0 1-2.1 1.6z"/><path d="M7.4 10H4.2v10.4h3.2"/>'),
  liked: F('<path d="M7.4 20.4V10l4.2-6.4a2.2 2.2 0 0 1 3.4 2.6l-1.3 3.4h4.9a2.2 2.2 0 0 1 2.1 2.8l-1.7 6.4a2.2 2.2 0 0 1-2.1 1.6z"/><path d="M7.4 10H4.2v10.4h3.2z"/>'),
  save: P('<path d="M6.4 4.6h11.2a1 1 0 0 1 1 1v14.2l-6.6-4.2-6.6 4.2V5.6a1 1 0 0 1 1-1z"/>'),
  saved: F('<path d="M6.4 4.6h11.2a1 1 0 0 1 1 1v14.2l-6.6-4.2-6.6 4.2V5.6a1 1 0 0 1 1-1z"/>'),
  more: F('<circle cx="12" cy="5.4" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="18.6" r="1.8"/>'),
  chevron: P('<path d="m9 5.4 6.6 6.6L9 18.6"/>'),
  back: P('<path d="M19.4 12H4.6"/><path d="m10.6 5.4-6.6 6.6 6.6 6.6"/>'),
  close: P('<path d="m6 6 12 12M18 6 6 18"/>'),
  check: P('<path d="m4.6 12.6 5 5 9.8-11.2"/>'),
  plus: P('<path d="M12 4.6v14.8M4.6 12h14.8"/>'),
  trash: P('<path d="M4.4 6.8h15.2"/><path d="M9 6.8V4.6h6v2.2"/><path d="M6.6 6.8 7.6 20a.9.9 0 0 0 .9.8h7a.9.9 0 0 0 .9-.8l1-13.2"/>'),
  clock: P('<circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3.2 2"/>'),
  fire: P('<path d="M12 3.4c3.2 3.4 1.4 5.2 2.6 7.2 1-1 1.4-2.2 1.4-2.2 2.2 2 3.4 4 3.4 6.2A7.4 7.4 0 0 1 5.6 14c0-3 2-5.4 4-7.2.2 1.4.8 2.2 1.4 2.6.6-2 .6-4 1-6z"/>'),
  sun: P('<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4 7 7M17 17l1.6 1.6M17 7l1.6-1.6M5.4 18.6 7 17"/>'),
  moon: P('<path d="M20.4 14.6A8.6 8.6 0 1 1 9.4 3.6a6.8 6.8 0 0 0 11 11z"/>'),
  refresh: P('<path d="M20.2 12a8.2 8.2 0 1 1-2.5-5.9"/><path d="M20.4 4.4v4.4H16"/>'),
  offline: P('<path d="m3 3 18 18"/><path d="M8.6 15.4a5 5 0 0 1 3.4-1.3"/><path d="M5 12.2a10 10 0 0 1 3.4-2.1"/><path d="M15.6 9.9a10 10 0 0 1 3.4 2.3"/><circle cx="12" cy="19" r="1"/>'),
  music: P('<circle cx="7" cy="17.4" r="2.6"/><circle cx="17.4" cy="15.4" r="2.6"/><path d="M9.6 17.4V7.4l10.4-2.6v10.6"/>'),
  sparkle: P('<path d="M12 3.4l1.8 4.8 4.8 1.8-4.8 1.8L12 16.6l-1.8-4.8L5.4 10l4.8-1.8z"/><path d="M18.4 15.6l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z"/>'),
  queue: P('<path d="M3.6 6.6h13"/><path d="M3.6 12h13"/><path d="M3.6 17.4h7.6"/><path d="M17.4 15.6v5.2"/><path d="M17.4 15.6l3.4-1.2"/>'),
};

export function icon(name, cls = '') {
  return ICONS[name] || ICONS.play;
}

// ---- formatters -----------------------------------------------------------------

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtCount(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 === 0 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return String(n);
}

export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function timeAgo(ms) {
  const d = Math.max(0, Date.now() - ms) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 2592000) return `${Math.floor(d / 86400)}d ago`;
  if (d < 31536000) return `${Math.floor(d / 2592000)}mo ago`;
  return `${Math.floor(d / 31536000)}y ago`;
}

export function ytDate(text) {
  if (!text) return '';
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return text;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function initials(name) {
  return (
    String(name || '?')
      .replace(/[^\p{L}\p{N} ]/gu, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || '?'
  );
}

export function thumbOf(item, quality = 'hq') {
  if (!item) return '';
  if (item.thumb) return item.thumb;
  if (item.thumbnails && item.thumbnails.length) return item.thumbnails[item.thumbnails.length - 1];
  if (item.id) return `https://i.ytimg.com/vi/${item.id}/${quality === 'max' ? 'maxresdefault' : 'hqdefault'}.jpg`;
  return '';
}

export function avatarOf(channel) {
  if (!channel) return '';
  if (typeof channel === 'string') return channel;
  return channel.thumb || channel.avatar || '';
}

// ---- components -----------------------------------------------------------------

export function videoCard(item, opts = {}) {
  const progress = item.progress || 0;
  const dur = item.duration || (item.durationSec ? fmtDuration(item.durationSec) : '');
  const ch = item.channel || {};
  const av = avatarOf(ch);
  const metaBits = [];
  if (ch.name) metaBits.push(esc(ch.name));
  if (item.views) metaBits.push(esc(item.views));
  else if (item.viewsNum) metaBits.push(fmtCount(item.viewsNum) + ' views');
  if (item.published) metaBits.push(esc(item.published));

  return `
    <a class="card" href="#/watch/${esc(item.id)}" data-nav="/watch/${esc(item.id)}" data-video-id="${esc(item.id)}">
      <div class="thumb-wrap ${progress ? 'has-progress' : ''}">
        ${item.thumb || item.id ? `<img loading="lazy" src="${esc(thumbOf(item))}" alt="" onerror="this.style.opacity=0">` : ''}
        ${item.live ? '<span class="badge-live">Live</span>' : ''}
        ${dur && !item.live ? `<span class="dur">${esc(dur)}</span>` : ''}
        ${progress ? `<span class="progress"><i style="width:${Math.round(progress * 100)}%"></i></span>` : ''}
        <button class="card-hide" data-hide="${esc(item.id)}" data-hide-title="${esc(item.title || '')}" data-hide-channel="${esc(ch.name || '')}" aria-label="Not interested" title="Not interested">${icon('close')}</button>
      </div>
      <div class="card-body">
        <div class="card-avatar">${av ? `<img loading="lazy" src="${esc(av)}" alt="" onerror="this.remove()">` : esc(initials(ch.name))}</div>
        <div class="card-text">
          <div class="card-title">${esc(item.title || 'Untitled')}</div>
          <div class="card-meta">${metaBits.map((m, i) => (i ? `<span class="sep"></span>${m}` : m)).join('')}</div>
        </div>
      </div>
    </a>`;
}

export function rowItem(item, opts = {}) {
  const dur = item.duration || (item.durationSec ? fmtDuration(item.durationSec) : '');
  const ch = item.channel || {};
  return `
    <a class="row ${opts.active ? 'active' : ''}" href="#/watch/${esc(item.id)}" data-nav="/watch/${esc(item.id)}" data-video-id="${esc(item.id)}">
      <div class="row-thumb">
        <img loading="lazy" src="${esc(thumbOf(item))}" alt="" onerror="this.style.opacity=0">
        ${dur ? `<span class="dur">${esc(dur)}</span>` : ''}
      </div>
      <div class="row-text">
        <div class="row-title">${esc(item.title || 'Untitled')}</div>
        <div class="row-meta">${esc(ch.name || '')}${item.views ? ` · ${esc(item.views)}` : ''}${item.published ? ` · ${esc(item.published)}` : ''}</div>
      </div>
      ${opts.trailing || ''}
    </a>`;
}

export function channelCard(ch) {
  const av = avatarOf(ch);
  return `
    <a class="channel-card" href="#/channel/${esc(ch.id)}" data-nav="/channel/${esc(ch.id)}">
      <div class="avatar">${av ? `<img loading="lazy" src="${esc(av)}" alt="" onerror="this.remove()">` : esc(initials(ch.name || ch.title))}</div>
      <div style="min-width:0">
        <div class="card-title" style="margin:0">${esc(ch.title || ch.name || '')}</div>
        <div class="card-meta">${esc(ch.subs || '')}${ch.videos ? ` · ${esc(ch.videos)}` : ''}</div>
        ${ch.description ? `<div class="card-meta" style="margin-top:4px;-webkit-line-clamp:1;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden">${esc(ch.description)}</div>` : ''}
      </div>
    </a>`;
}

export function playlistCard(pl) {
  return `
    <a class="card" href="#/playlist/${esc(pl.id)}" data-nav="/playlist/${esc(pl.id)}">
      <div class="thumb-wrap" style="border-radius:var(--r-xl)">
        <img loading="lazy" src="${esc(thumbOf(pl))}" alt="" onerror="this.style.opacity=0">
        <span class="dur" style="left:8px;right:auto">${esc(pl.count || 'Playlist')}</span>
      </div>
      <div class="card-body" style="padding-top:10px">
        <div class="card-text">
          <div class="card-title">${esc(pl.title || 'Playlist')}</div>
          <div class="card-meta">${esc(pl.channel?.name || pl.author || '')}</div>
        </div>
      </div>
    </a>`;
}

export function shortCard(s) {
  return `
    <a class="card" href="#/shorts/${esc(s.id)}" data-nav="/shorts/${esc(s.id)}" style="flex:0 0 152px">
      <div class="thumb-wrap" style="aspect-ratio:9/16;border-radius:var(--r-lg)">
        <img loading="lazy" src="${esc(s.thumb || `https://i.ytimg.com/vi/${s.id}/frame0.jpg`)}" alt="" onerror="this.style.opacity=0">
      </div>
      <div class="card-text" style="padding-top:8px">
        <div class="card-title" style="font-size:13px">${esc(s.title || 'Short')}</div>
        <div class="card-meta">${esc(s.views || '')}</div>
      </div>
    </a>`;
}

export function cardFor(item) {
  if (!item) return '';
  if (item.type === 'channel') return channelCard(item);
  if (item.type === 'playlist') return playlistCard(item);
  if (item.type === 'short') return shortCard(item);
  return videoCard(item);
}

export function shelf(title, items, opts = {}) {
  if (!items || !items.length) return '';
  const body = opts.grid
    ? `<div class="grid">${items.map((i) => cardFor(i)).join('')}</div>`
    : `<div class="rail-scroll">${items.map((i) => cardFor(i)).join('')}</div>`;
  return `
    <section class="shelf-block">
      <div class="section-head">
        <h2>${esc(title)}</h2>
        ${opts.more ? `<a class="more" href="#${opts.more}" data-nav="${opts.more}">See all</a>` : ''}
      </div>
      ${body}
    </section>`;
}

export function skeletonCards(n = 8) {
  return `<div class="grid">${Array.from({ length: n })
    .map(
      () => `<div><div class="skeleton sk-thumb"></div><div class="skeleton sk-line" style="width:82%"></div><div class="skeleton sk-line" style="width:52%"></div></div>`
    )
    .join('')}</div>`;
}

export function skeletonRail(n = 4) {
  return `<div class="rail-scroll">${Array.from({ length: n })
    .map(() => `<div style="flex:0 0 244px"><div class="skeleton sk-thumb"></div><div class="skeleton sk-line" style="width:80%"></div></div>`)
    .join('')}</div>`;
}

export function empty(ico, title, text, action = '') {
  return `
    <div class="empty">
      <div class="ico">${icon(ico)}</div>
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
      ${action}
    </div>`;
}

export function errorBox(msg, retry) {
  return `<div class="error-box"><b>Couldn’t load that.</b><br>${esc(msg)}${
    retry ? `<div style="margin-top:10px"><button class="btn btn-sm" data-retry="${esc(retry)}">Try again</button></div>` : ''
  }</div>`;
}

// ---- toast & sheets -------------------------------------------------------------

let toastTimer = null;
export function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/**
 * A bottom sheet on mobile, a centred card on desktop. Returns a promise that
 * resolves with the chosen item's value (or null when dismissed).
 */
export function sheet({ title, items }) {
  return new Promise((resolve) => {
    const root = document.getElementById('sheet-root');
    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    const panel = document.createElement('div');
    panel.className = 'sheet';
    panel.innerHTML = `
      <div class="sheet-grab"></div>
      ${title ? `<h3>${esc(title)}</h3>` : ''}
      ${items
        .map((it, i) =>
          it.header
            ? `<div class="sheet-head">${esc(it.header)}</div>`
            : `
        <button class="sheet-item ${it.on ? 'on' : ''}" data-i="${i}">
          ${it.icon ? icon(it.icon) : ''}
          <span>${esc(it.label)}</span>
          ${it.right ? `<span class="right">${esc(it.right)}</span>` : it.on ? icon('check') : ''}
        </button>`
        )
        .join('')}
    `;
    const close = (val) => {
      backdrop.remove();
      panel.remove();
      document.removeEventListener('keydown', onKey);
      resolve(val === undefined ? null : val);
    };
    const onKey = (e) => e.key === 'Escape' && close(null);
    document.addEventListener('keydown', onKey);
    backdrop.addEventListener('click', () => close(null));
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const it = items[Number(b.dataset.i)];
      if (it.keepOpen) return;
      close(it.value);
    });
    root.append(backdrop, panel);
  });
}

export function prompt(title, placeholder = '', value = '') {
  return new Promise((resolve) => {
    const root = document.getElementById('sheet-root');
    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    const panel = document.createElement('div');
    panel.className = 'sheet';
    panel.innerHTML = `
      <div class="sheet-grab"></div>
      <h3>${esc(title)}</h3>
      <div style="padding:0 20px 8px">
        <div class="searchbar" style="box-shadow:none">
          <input id="prompt-input" placeholder="${esc(placeholder)}" value="${esc(value)}" maxlength="80" />
        </div>
      </div>
      <div style="display:flex;gap:10px;padding:12px 20px 0">
        <button class="btn btn-block" data-cancel>Cancel</button>
        <button class="btn btn-primary btn-block" data-ok>Save</button>
      </div>`;
    const close = (v) => {
      backdrop.remove();
      panel.remove();
      resolve(v);
    };
    backdrop.addEventListener('click', () => close(null));
    panel.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    panel.querySelector('[data-ok]').addEventListener('click', () =>
      close(panel.querySelector('#prompt-input').value.trim() || null)
    );
    panel.querySelector('#input, #prompt-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') close(e.target.value.trim() || null);
    });
    root.append(backdrop, panel);
    setTimeout(() => panel.querySelector('#prompt-input').focus(), 60);
  });
}
