/*
 * VidZe web — the player.
 *
 * UpZe builds a DASH manifest and lets Media3 parse it. The browser has no such
 * parser, so this does the same job by hand: YouTube's adaptive formats are
 * fragmented MP4 with an `initRange` and an `indexRange`, which means two byte
 * ranges — an init segment and the media that follows — are enough to feed two
 * SourceBuffers. That is what a DASH player would do with the same file.
 *
 * Consequences worth knowing:
 *  - Bytes come through /api/media, because googlevideo sends no CORS headers
 *    and refuses a request whose UA does not match the client that minted the URL.
 *  - One codec family is kept for the whole ladder (avc1 when offered), so a
 *    quality change never needs a new decoder.
 *  - Seeking outside the buffered range restarts the pump at an estimated byte
 *    offset. VOD fMP4 is near-constant bitrate, so a linear estimate lands close
 *    and the demuxer resyncs on the next moof.
 *  - If MediaSource is missing or refuses the mime, it falls back to YouTube's
 *    progressive MP4 (itag 18, 360p) — lower quality, but it always plays.
 */

import { mediaUrl } from './api.js?v=14';
import { fmtDuration, esc } from './ui.js?v=14';

const CHUNK = 1.6 * 1024 * 1024;
const AHEAD_SECONDS = 36;
const BEHIND_KEEP = 90;

function fmtTime(s) {
  return fmtDuration(s);
}

export class VidZePlayer {
  constructor(stage, opts = {}) {
    this.stage = stage; // .stage-inner
    this.opts = opts;
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.preload = 'metadata';
    // no crossOrigin: googlevideo sends no CORS headers; plain element plays fine
    this.video.setAttribute('playsinline', '');
    stage.appendChild(this.video);

    this.data = null;
    this.ms = null;
    this.sbufs = [];
    this.formats = null;
    this.pumpAbort = null;
    this.pumping = false;
    this.quality = opts.quality || 'auto';
    this.activeHeight = 0;
    this.fallback = false;
    this.destroyed = false;
    this.captionTrack = null;
    this.captionCues = [];
    this.captionIndex = -1;
    this.captionsOn = false;

    this._buildChrome();
    this._wire();
  }

  // ---- chrome -------------------------------------------------------------------

  _buildChrome() {
    const s = this.stage;
    this.poster = document.createElement('img');
    this.poster.className = 'poster';
    this.poster.alt = '';
    if (this.opts.ambient === false) this.poster.style.opacity = '0';
    s.appendChild(this.poster);

    const chrome = document.createElement('div');
    chrome.className = 'player-chrome';
    chrome.innerHTML = `
      <div class="pc-top">
        <button class="pc-btn" data-back aria-label="Back">${BACK}</button>
        <div class="t"></div>
      </div>
      <div class="pc-bottom">
        <div class="pc-row">
          <span class="pc-time" data-cur>0:00</span>
          <div class="scrub" data-scrub>
            <div class="scrub-track">
              <div class="scrub-buffer"></div>
              <div class="scrub-fill"></div>
            </div>
            <div class="scrub-knob"></div>
            <div class="scrub-tip" data-tip></div>
          </div>
          <span class="pc-time" data-dur>0:00</span>
        </div>
        <div class="pc-row">
          <button class="pc-btn big" data-play aria-label="Play">${PLAY}</button>
          <button class="pc-btn" data-prev aria-label="Previous">${PREV}</button>
          <button class="pc-btn" data-next aria-label="Next">${NEXT}</button>
          <button class="pc-btn" data-mute aria-label="Mute">${VOL}</button>
          <div style="flex:1"></div>
          <button class="pc-btn" data-loop aria-label="Loop" title="Loop">${LOOP}</button>
          <button class="pc-btn" data-cc aria-label="Captions">${CC}</button>
          <button class="pc-btn" data-pip aria-label="Picture in picture" title="Miniplayer (PiP)">${PIP}</button>
          <button class="pc-btn" data-theater aria-label="Theater mode" title="Theater (t)">${THEATER}</button>
          <button class="pc-btn" data-mini aria-label="Miniplayer" title="Miniplayer (i)">${MINI}</button>
          <button class="pc-btn" data-settings aria-label="Settings">${GEAR}</button>
          <button class="pc-btn" data-full aria-label="Fullscreen">${FULL}</button>
        </div>
      </div>`;
    s.appendChild(chrome);
    this.chrome = chrome;

    this.center = document.createElement('div');
    this.center.className = 'center-play';
    this.center.innerHTML = `<button aria-label="Play">${PLAY}</button>`;
    s.appendChild(this.center);

    this.captionLayer = document.createElement('div');
    this.captionLayer.className = 'caption-layer';
    s.appendChild(this.captionLayer);

    this.status = document.createElement('div');
    this.status.className = 'center-play';
    this.status.style.display = 'none';
    s.appendChild(this.status);

    this.titleEl = chrome.querySelector('.t');
    this.curEl = chrome.querySelector('[data-cur]');
    this.durEl = chrome.querySelector('[data-dur]');
    this.fill = chrome.querySelector('.scrub-fill');
    this.buf = chrome.querySelector('.scrub-buffer');
    this.knob = chrome.querySelector('.scrub-knob');
    this.scrub = chrome.querySelector('[data-scrub]');
    this.playBtn = chrome.querySelector('[data-play]');
    this.tip = chrome.querySelector('[data-tip]');
    if (!document.pictureInPictureEnabled) chrome.querySelector('[data-pip]').style.display = 'none';
  }

  _wire() {
    const v = this.video;
    const s = this.stage;

    const showChrome = () => {
      s.classList.add('show-chrome');
      s.closest('.stage')?.classList.add('show-chrome');
      clearTimeout(this._hideTimer);
      this._hideTimer = setTimeout(() => {
        if (!v.paused) { s.classList.remove('show-chrome'); s.closest('.stage')?.classList.remove('show-chrome'); }
      }, 2600);
    };
    this._showChrome = showChrome;
    s.addEventListener('pointermove', showChrome);
    s.addEventListener('pointerdown', showChrome);
    s.addEventListener('mouseenter', showChrome);
    s.addEventListener('mouseleave', () => {
      if (!v.paused) { s.classList.remove('show-chrome'); s.closest('.stage')?.classList.remove('show-chrome'); }
    });

    this.center.addEventListener('click', () => this.toggle());
    v.addEventListener('click', () => {
      if (this._miniMode) return; // mini tap = return to watch, never toggle
      clearTimeout(this._clickTimer);
      this._clickTimer = setTimeout(() => this.toggle(), 260);
    });
    v.addEventListener('dblclick', (e) => {
      clearTimeout(this._clickTimer);
      const r = v.getBoundingClientRect();
      const frac = r.width ? (e.clientX - r.left) / r.width : 0.5;
      if (frac < 0.35) { this.seek(this.video.currentTime - 10); this._toast('-10s'); }
      else if (frac > 0.65) { this.seek(this.video.currentTime + 10); this._toast('+10s'); }
      else this.toggleFull();
    });

    this.playBtn.addEventListener('click', () => this.toggle());
    this.chrome.querySelector('[data-back]').addEventListener('click', () => history.back());
    this.chrome.querySelector('[data-next]').addEventListener('click', () => this.opts.onNext && this.opts.onNext());
    this.chrome.querySelector('[data-prev]').addEventListener('click', () => this.opts.onPrev && this.opts.onPrev());
    this.chrome.querySelector('[data-loop]').addEventListener('click', () => this.setLoop(!this.loop));
    this.chrome.querySelector('[data-pip]').addEventListener('click', () => this.togglePip());
    this.chrome.querySelector('[data-theater]').addEventListener('click', () => this.opts.onTheater && this.opts.onTheater());
    this.chrome.querySelector('[data-mini]').addEventListener('click', () => this.opts.onMini && this.opts.onMini());
    this.chrome.querySelector('[data-mute]').addEventListener('click', () => this.toggleMute());
    this.chrome.querySelector('[data-cc]').addEventListener('click', () => this.toggleCaptions());
    this.chrome.querySelector('[data-settings]').addEventListener('click', () => this.opts.onSettings && this.opts.onSettings());
    this.chrome.querySelector('[data-full]').addEventListener('click', () => this.toggleFull());

    // scrubbing
    const seekTo = (clientX) => {
      const r = this.scrub.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      const dur = this.duration();
      if (dur) this.seek(frac * dur);
    };
    let dragging = false;
    const preview = (clientX) => { // paint only; real seek happens once, on release
      const r = this.scrub.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      this.fill.style.width = frac * 100 + '%';
      this.knob.style.left = frac * 100 + '%';
      const dur = this.duration();
      if (dur) this.curEl.textContent = fmtTime(frac * dur);
    };
    this.scrub.addEventListener('pointerdown', (e) => {
      dragging = true;
      this.scrub.setPointerCapture(e.pointerId);
      preview(e.clientX);
    });
    this.scrub.addEventListener('pointermove', (e) => {
      const r = this.scrub.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const dur = this.duration();
      if (dur && this.tip) {
        const t = frac * dur;
        const ch = (this.data?.chapters || []).filter((c) => c.t <= t).pop();
        this.tip.textContent = fmtTime(t) + (ch ? ' · ' + ch.label : '');
        this.tip.style.left = frac * 100 + '%';
        this.tip.style.opacity = '1';
      }
      if (dragging) preview(e.clientX);
    });
    this.scrub.addEventListener('pointerleave', () => { if (this.tip) this.tip.style.opacity = '0'; });
    const endScrub = (e) => {
      if (!dragging) return;
      dragging = false;
      try { this.scrub.releasePointerCapture(e.pointerId); } catch {}
      seekTo(e.clientX);
    };
    this.scrub.addEventListener('pointerup', endScrub);
    this.scrub.addEventListener('pointercancel', endScrub);

    v.addEventListener('playing', () => {
      v.classList.add('ready');
      this.poster.style.opacity = '0';
      this.status.style.display = 'none';
    });
    v.addEventListener('play', () => {
      document.body.classList.add('player-playing');
      this.playBtn.innerHTML = PAUSE;
      this.playBtn.setAttribute('aria-label', 'Pause');
      this.center.style.display = 'none';
      showChrome();
      if (this.opts.onPlayState) this.opts.onPlayState(true);
    });
    v.addEventListener('pause', () => {
      document.body.classList.remove('player-playing');
      document.body.classList.add('nav-reveal'); // paused: nav comes back
      this.playBtn.innerHTML = PLAY;
      this.playBtn.setAttribute('aria-label', 'Play');
      if (!v.ended) this.center.style.display = 'grid';
      if (this.opts.onPlayState) this.opts.onPlayState(false);
      showChrome();
      clearTimeout(this._hideTimer); // stay visible while paused
    });
    v.addEventListener('timeupdate', () => this._onTime());
    v.addEventListener('progress', () => this._paintBuffer());
    v.addEventListener('durationchange', () => {
      this.durEl.textContent = fmtTime(this.duration());
    });
    v.addEventListener('volumechange', () => this._paintMute());
    v.addEventListener('ended', () => {
      if (this.loop) return;
      this.center.style.display = 'grid';
      this.opts.onEnded && this.opts.onEnded();
    });
    v.addEventListener('error', () => {
      if (this.destroyed) return;
      if (this.fallback) { this.center.style.display = 'grid'; return; }
      this._toast('Playback problem — switching to the basic stream.');
      this._useProgressive(this.video.currentTime);
    });

    this._docAbort = new AbortController();
    const sig = { signal: this._docAbort.signal };
    document.addEventListener('visibilitychange', () => {
      // Background play (Premium): never pause companion audio on tab hide;
      // re-assert it in case the browser suspended the muted video.
      if (document.hidden && this._companion && !this.video.paused && this._companion.paused && !this._buffering)
        this._companion.play().catch(() => {});
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = this.video.paused ? 'paused' : 'playing'; } catch {} }
    }, sig);
    document.addEventListener('fullscreenchange', () => {
      this.chrome.querySelector('[data-full]').innerHTML = document.fullscreenElement ? EXITFULL : FULL;
    }, sig);
    document.addEventListener('keydown', (e) => {
      if (this.destroyed) return;
      if (!this._miniMode && (!this.opts.isActive || !this.opts.isActive())) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        this.toggle();
      } else if (e.key === 'ArrowRight') this.seek(this.video.currentTime + 10);
      else if (e.key === 'ArrowLeft') this.seek(this.video.currentTime - 10);
      else if (e.key === 'ArrowUp') this.setVolume(Math.min(1, this.video.volume + 0.1));
      else if (e.key === 'ArrowDown') this.setVolume(Math.max(0, this.video.volume - 0.1));
      else if (e.key === 'm') this.toggleMute();
      else if (e.key === 'f') this.toggleFull();
      else if (e.key === 'j') this.seek(this.currentTime - 10);
      else if (e.key === 'l') this.seek(this.currentTime + 10);
      else if (e.key === 't') this.opts.onTheater && this.opts.onTheater();
      else if (e.key === 'i') this.opts.onMini && this.opts.onMini();
      else if (e.key === 'c') this.toggleCaptions();
      else if (e.key === '>') this.setSpeed(Math.min(2, (this.speed || 1) + 0.25));
      else if (e.key === '<') this.setSpeed(Math.max(0.25, (this.speed || 1) - 0.25));
      else if (e.key === 'N') this.opts.onNext && this.opts.onNext();
      else if (e.key === 'P') this.opts.onPrev && this.opts.onPrev();
    }, sig);
  }

  _toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._t);
    this._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ---- public api ----------------------------------------------------------------

  duration() {
    if (this.data && this.data.lengthSeconds) return this.data.lengthSeconds;
    const d = this.video.duration;
    return Number.isFinite(d) ? d : 0;
  }

  get currentTime() {
    return (this.audioOnly && this._companion ? this._companion.currentTime : this.video.currentTime) || 0;
  }
  get paused() { return this.audioOnly && this._companion ? this._companion.paused : this.video.paused; }

  async load(data, { startAt = 0, quality } = {}) {
    this.data = data;
    this.destroyed = false;
    if (quality) this.quality = quality;
    this.titleEl.textContent = data.title || '';
    const poster = (data.thumbnails && data.thumbnails[data.thumbnails.length - 1]) || '';
    if (poster && !this.opts.noPoster) {
      this.poster.src = poster;
    } else {
      this.poster.style.display = 'none';
    }
    this.stage.style.backgroundImage = 'none';
    this.durEl.textContent = fmtTime(data.lengthSeconds || 0);

    this._pickFormats();
    this.setCaptionTrack(this._pickCaption(data.captions));
    this.setSpeed(this.opts.speed || 1, true);
    this.setLoop(!!this.opts.loop, true);
    this._paintLoop();
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: data.title || 'VidZe',
          artist: data.author || '', artwork: data.thumbnails?.length ? [{ src: data.thumbnails[data.thumbnails.length-1] }] : [] });
        const ms = navigator.mediaSession;
        ms.setActionHandler('play', () => this.toggle());
        ms.setActionHandler('pause', () => this.toggle());
        ms.setActionHandler('seekbackward', () => this.seek(this.currentTime - 10));
        ms.setActionHandler('seekforward', () => this.seek(this.currentTime + 10));
        ms.setActionHandler('nexttrack', () => this.opts.onNext && this.opts.onNext());
        ms.setActionHandler('previoustrack', () => this.opts.onPrev && this.opts.onPrev());
      } catch {}
    }

    // Live streams: adaptive URLs are live segments, not files — playing
    // them progressive gives a black picture. HLS manifest (CORS-open via
    // the source) is the real live path. Also when only HLS exists.
    if (data.hls && (data.live || !(data.progressive || []).length)) {
      this._useHls();
      return;
    }
    if (!this.formats || !this.formats.video || !this._mseSupported()) {
      this._useProgressive(startAt);
      return;
    }
    await this._startMSE(startAt);
  }

  toggle() {
    if (this.audioOnly && this._companion) {
      if (this._companion.paused) this._companion.play().catch(() => {});
      else this._companion.pause();
      this._paintPlayState();
      return;
    }
    if (this.video.paused) this.play();
    else this.video.pause();
  }

  // Explicit user-gesture play: starts picture + companion, revives a dead src.
  play() {
    if (this.audioOnly && this._companion) { this._companion.play().catch(() => {}); this._paintPlayState(); return; }
    if (!this.video.src || this.video.error) { // direct-reload / errored stream
      if (this.data && this.data.hls && (this.data.live || !(this.data.progressive || []).length)) {
        this._useHls();
        return;
      }
      const at = this._pendingStart || this.currentTime || 0;
      this.fallback = false;
      this._useProgressive(at);
      return;
    }
    if (this._companion) {
      if (Math.abs(this._companion.currentTime - this.video.currentTime) > 1) { try { this._companion.currentTime = this.video.currentTime; } catch {} }
      this._companion.play().catch(() => {});
    }
    this.video.play().catch(() => {
      this.center.style.display = 'grid';
      this._toast('Tap play to start — the browser blocked autoplay.');
    });
  }

  // After the stage element is moved (mini -> watch), browsers may pause the
  // media on detach and a synchronous play() can be interrupted. Resume in
  // rAF, again on canplay, and once more shortly after — only if it was
  // playing before the move (user-paused stays paused).
  resumeAfterMove(wasPlaying) {
    clearTimeout(this._clickTimer); // kill any pending single-click toggle
    if (!wasPlaying || this.destroyed) return;
    let tries = 0;
    const attempt = () => {
      if (this.destroyed || tries++ > 3) return;
      if (this.paused) this.play();
      if (this.paused && tries <= 3) setTimeout(attempt, 350);
    };
    requestAnimationFrame(attempt);
    this.video.addEventListener('canplay', attempt, { once: true });
    setTimeout(attempt, 700);
  }

  seek(t) {
    const dur = this.duration();
    const target = Math.max(0, Math.min(dur ? dur - 0.25 : t, t));
    this._seekSuppressUntil = Date.now() + 2500; // no drift correction mid-seek
    if (this.audioOnly && this._companion) { try { this._companion.currentTime = target; } catch {} return; }
    const wasPlaying = !this.video.paused;
    try { this.video.currentTime = target; } catch {}
    if (this._companion) {
      try { this._companion.currentTime = target; } catch {}
      if (wasPlaying) this._companion.play().catch(() => {});
    }
    if (this.fallback) return;
    const buffered = this._buffered();
    const covered = buffered && buffered.start <= target + 0.4 && buffered.end >= target + 0.6;
    if (!covered) {
      // Outside what is buffered: restart the pump near the new position.
      this._restartPump(target);
    }
  }

  setQuality(q) {
    this.quality = q;
    if (this.fallback) {
      // Pages edition: switch rendition src, keep time + companion audio running.
      const ladder = (this.data.progressive || []).slice().sort((a, b) => a.height - b.height);
      if (!ladder.length) return;
      let pick;
      if (q === 'auto') pick = ladder.filter((f) => f.height <= (this.data.activeHeight || 720)).pop() || ladder[0];
      else pick = ladder.filter((f) => f.height <= Number(q)).pop() || ladder[0];
      if (!pick || (pick.height === this.activeHeight && !this.video.error)) { if (pick) this._toast(pick.height + 'p'); return; }
      const at = this.currentTime, wasPlaying = !this.paused;
      const prev = ladder.find((f) => f.height === this.activeHeight && f.url !== pick.url) || null;
      this._switchRendition(pick, at, wasPlaying, prev);
      return;
    }
    const at = this.video.currentTime;
    this._pickFormats();
    if (!this.formats || !this.formats.video) return;
    this._restartPump(at, true);
  }

  // Switch src keeping position; on error/timeout revert to previous rendition.
  _switchRendition(pick, at, wasPlaying, prev) {
    this._seekSuppressUntil = Date.now() + 4000;
    this.status.style.display = 'none';
    let settled = false;
    const cleanup = () => { clearTimeout(timer); this.video.removeEventListener('error', onErr); this.video.removeEventListener('canplay', onOk); };
    const onOk = () => {
      if (settled) return; settled = true; cleanup();
      this.activeHeight = pick.height;
      try { this.video.currentTime = at; } catch {}
      if (this._companion) { try { this._companion.currentTime = at; } catch {} }
      if (wasPlaying && !this.audioOnly) { this.video.play().catch(() => {}); this._companion?.play().catch(() => {}); }
      else this._paintPlayState();
      this._toast('Quality ' + pick.height + 'p');
    };
    const onErr = () => {
      if (settled) return; settled = true; cleanup();
      if (prev && prev.url !== pick.url) {
        this._toast(pick.height + 'p unavailable — back to ' + prev.height + 'p');
        this._switchRendition(prev, at, wasPlaying, null);
      } else {
        this.center.style.display = 'grid';
        this._toast('That quality could not play — tap play to retry.');
      }
    };
    const timer = setTimeout(() => { if (this.video.readyState < 3) onErr(); }, 12000);
    this.video.addEventListener('error', onErr);
    this.video.addEventListener('canplay', onOk);
    this.video.src = mediaUrl(pick.url);
    this.video.load();
  }

  setSpeed(rate, silent = false) {
    this.speed = rate;
    this.video.playbackRate = rate;
    if (this._companion) this._companion.playbackRate = rate;
    if (!silent) this._toast('Speed ' + rate + '×');
    if (this.opts.onSpeed) this.opts.onSpeed(rate);
  }
  setLoop(on, silent = false) {
    this.loop = !!on;
    this.video.loop = this.loop;
    if (this._companion) this._companion.loop = this.loop;
    this._paintLoop();
    if (!silent) this._toast(this.loop ? 'Loop on' : 'Loop off');
    if (this.opts.onLoop) this.opts.onLoop(this.loop);
  }
  _paintLoop() {
    const b = this.chrome?.querySelector('[data-loop]');
    if (b) { b.style.color = this.loop ? 'var(--coral-red)' : ''; b.setAttribute('aria-label', this.loop ? 'Loop on' : 'Loop'); }
  }
  _paintPlayState() {
    const paused = this.paused;
    this.playBtn.innerHTML = paused ? PLAY : PAUSE;
    this.playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    this.center.style.display = paused ? 'grid' : 'none';
    if (this.opts.onPlayState) this.opts.onPlayState(!paused);
  }
  async togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await this.video.requestPictureInPicture();
    } catch { this._toast('Picture-in-picture is not available here.'); }
  }
  setSleep(minutes) {
    clearTimeout(this._sleepTimer);
    if (!minutes) { this._toast('Sleep timer off'); return; }
    this._sleepTimer = setTimeout(() => {
      this.video.pause(); if (this._companion) this._companion.pause();
      this._paintPlayState(); this._toast('Sleep timer — paused');
    }, minutes * 60e3);
    this._toast('Sleep timer ' + minutes + ' min');
  }
  setSkipSegments(list) { this._skipSegments = list || []; this._skipped = new Set(); }
  setAudioOnly(on) {
    if (!this._companion) {
      // No companion (live/HLS/muxed): clear any stuck persisted setting
      // instead of leaving audio-only on with a black picture.
      this.audioOnly = false;
      if (this.opts.onAudioOnly) this.opts.onAudioOnly(false);
      if (on) this._toast('Audio-only is not available for this stream.');
      return;
    }
    this.audioOnly = !!on;
    const a = this._companion;
    if (on) {
      const at = this.video.currentTime, wasPlaying = !this.video.paused;
      this.video.pause();
      this.video.removeAttribute('src'); this.video.load(); // stop picture bytes (data saver)
      this.poster.style.display = ''; this.poster.style.opacity = '1';
      try { a.currentTime = at; } catch {}
      a.playbackRate = this.speed || 1;
      if (wasPlaying) a.play().catch(() => {});
      a.ontimeupdate = () => this._onTime();
      a.onplay = a.onpause = () => this._paintPlayState();
      a.onended = () => { if (!this.loop) this.opts.onEnded && this.opts.onEnded(); };
      this._toast('Audio only — picture off, data saved');
    } else {
      a.ontimeupdate = a.onplay = a.onpause = a.onended = null;
      const at = a.currentTime, wasPlaying = !a.paused;
      const ladder = (this.data.progressive || []);
      const pick = ladder.find((f) => f.height === this.activeHeight) || ladder[0];
      if (pick) {
        this._seekSuppressUntil = Date.now() + 3000;
        this.video.src = mediaUrl(pick.url); this.video.load();
        this.video.addEventListener('loadedmetadata', () => {
          try { this.video.currentTime = at; } catch {}
          if (wasPlaying) this.video.play().catch(() => {});
        }, { once: true });
      }
      this.poster.style.opacity = '0';
      this._toast('Video on');
    }
    this._paintPlayState();
    if (this.opts.onAudioOnly) this.opts.onAudioOnly(this.audioOnly);
  }
  setVolume(v) {
    const vol = Math.min(1, Math.max(0, v));
    if (this._companion) { this._companion.volume = vol; if (vol > 0) this._companion.muted = false; }
    else { this.video.volume = vol; if (vol > 0) this.video.muted = false; }
    this._paintMute();
  }

  _paintMute() {
    const el = this._companion || this.video;
    const btn = this.chrome.querySelector('[data-mute]');
    const muted = el.muted || el.volume === 0;
    btn.innerHTML = muted ? MUTE : VOL;
    btn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }
  toggleMute() {
    const el = this._companion || this.video;
    el.muted = !el.muted;
    if (!el.muted && el.volume === 0) el.volume = 0.8;
    this._paintMute();
    this._showChrome && this._showChrome();
  }
  // Shorts sound button drives the companion audio (picture element stays muted)
  setMuted(m) {
    if (this._companion) this._companion.muted = m;
    else this.video.muted = m;
    this._paintMute();
  }

  async toggleFull() {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {}
      return;
    }
    // Try the video element first, then the stage wrappers; iOS Safari only
    // exposes webkitEnterFullscreen on the video itself. Toast only if all fail.
    const candidates = [this.video, this.stage.closest('.stage'), this.stage].filter(Boolean);
    for (const el of candidates) {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req) continue;
      try { await req.call(el); return; } catch { /* try next candidate */ }
      if (document.fullscreenElement || document.webkitFullscreenElement) return;
    }
    if (this.video.webkitEnterFullscreen) {
      try { this.video.webkitEnterFullscreen(); return; } catch {}
    }
    this._toast('Fullscreen is not available here.');
  }

  async toggleCaptions() {
    if (!this.captionTrack) {
      this._toast('No captions for this video.');
      return;
    }
    this.captionsOn = !this.captionsOn;
    this.chrome.querySelector('[data-cc]').style.color = this.captionsOn ? 'var(--coral-red)' : '';
    if (this.captionsOn && !this.captionCues.length) await this._loadCaptions();
    if (!this.captionsOn) this.captionLayer.innerHTML = '';
  }

  _pickCaption(captions) {
    if (!captions || !captions.length) return null;
    // Prefer a manual English track, then any manual, then auto-generated.
    const manual = captions.filter((c) => !c.auto);
    return (
      manual.find((c) => /^en/.test(c.lang)) ||
      manual[0] ||
      captions.find((c) => /^en/.test(c.lang)) ||
      captions[0] ||
      null
    );
  }

  async setCaptionTrack(track) {
    this.captionTrack = track;
    this.captionCues = [];
    this.captionIndex = -1;
    if (this.captionsOn) {
      if (track) await this._loadCaptions();
      else {
        this.captionsOn = false;
        this.captionLayer.innerHTML = '';
      }
    }
  }

  destroy() {
    this.destroyed = true;
    document.body.classList.remove('player-playing');
    clearTimeout(this._sleepTimer);
    if (this._docAbort) this._docAbort.abort();
    this._abortPump();
    if (this._hls) { try { this._hls.destroy(); } catch {} this._hls = null; }
    if (this._companion) { try { this._companion.pause(); this._companion.remove(); } catch {} this._companion = null; }
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {}
    if (this.ms && this.ms.readyState === 'open') {
      try {
        for (const b of this.sbufs) if (this.ms.sourceBuffers.includes(b)) this.ms.removeSourceBuffer(b);
      } catch {}
    }
    this.sbufs = [];
    this.stage.innerHTML = '';
    this.stage.style.backgroundImage = '';
  }

  // ---- format selection ----------------------------------------------------------

  _mseSupported() {
    return typeof window.MediaSource !== 'undefined' && typeof window.MediaSource.isTypeSupported === 'function';
  }

  _mime(f) {
    return f.codec ? `${f.mime}; codecs="${f.codec}"` : f.mime;
  }

  _pickFormats() {
    const d = this.data;
    if (!d) return;
    const ladder = (d.video || []).filter((f) => this._mseSupported() && MediaSource.isTypeSupported(this._mime(f)));
    const audio = d.audio && this._mseSupported() && MediaSource.isTypeSupported(this._mime(d.audio)) ? d.audio : null;

    if (!ladder.length || !audio) {
      this.formats = null;
      return;
    }

    let want = this.quality;
    if (want === 'auto') {
      const h = Math.min(window.screen.height, window.innerHeight) * (window.devicePixelRatio || 1);
      const conn = navigator.connection || {};
      const save = conn.saveData || /2g/.test(conn.effectiveType || '');
      want = save ? 360 : h > 1400 ? 1080 : h > 900 ? 720 : 480;
    }
    const target = Number(want) || 720;
    // Closest at or below the target, else the smallest available.
    let pick = ladder.filter((f) => f.height <= target).pop() || ladder[0];
    this.formats = { video: pick, audio, ladder };
    this.activeHeight = pick.height;
  }

  // ---- MSE pipeline ---------------------------------------------------------------

  _startMSE(startAt) {
    return new Promise((resolve) => {
      this.fallback = false;
      this.ms = new MediaSource();
      this.video.src = URL.createObjectURL(this.ms);
      const onOpen = async () => {
        this.ms.removeEventListener('sourceopen', onOpen);
        try {
          await this._buildBuffers();
          if (startAt > 1) this.video.currentTime = startAt;
          await this._pumpAt(startAt);
          this.video.play().catch(() => {
            this.center.style.display = 'grid';
          });
        } catch (e) {
          console.warn('[player] MSE failed:', e.message);
          this._useProgressive(startAt);
        }
        resolve();
      };
      this.ms.addEventListener('sourceopen', onOpen);
    });
  }

  async _buildBuffers() {
    const { video, audio } = this.formats;
    for (const b of this.sbufs) {
      try {
        if (this.ms.sourceBuffers.includes(b)) this.ms.removeSourceBuffer(b);
      } catch {}
    }
    this.sbufs = [];
    const vb = this.ms.addSourceBuffer(this._mime(video));
    const ab = this.ms.addSourceBuffer(this._mime(audio));
    for (const b of [vb, ab]) {
      b.mode = 'segments';
      b.addEventListener('error', () => this._useProgressive(this.video.currentTime));
    }
    this.sbufs = [vb, ab];
    this.vbuf = vb;
    this.abuf = ab;
  }

  _buffered() {
    const v = this.video;
    if (!v.buffered || !v.buffered.length) return null;
    const t = v.currentTime;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) - 0.5 <= t && v.buffered.end(i) + 0.1 >= t) {
        return { start: v.buffered.start(i), end: v.buffered.end(i) };
      }
    }
    return { start: v.buffered.start(0), end: v.buffered.end(v.buffered.length - 1) };
  }

  _abortPump() {
    if (this.pumpAbort) {
      this.pumpAbort.abort();
      this.pumpAbort = null;
    }
  }

  async _restartPump(at, reinit = false) {
    if (this.fallback || !this.ms) return;
    this._abortPump();
    if (reinit && this.ms.readyState !== 'open') {
      // The source was closed by endOfStream(); a fresh one is the only way back.
      await this._startMSE(at);
      return;
    }
    try {
      if (reinit) {
        await this._buildBuffers();
      } else {
        // Drop far-ahead data so the new position is not fighting the old buffer.
        for (const b of this.sbufs) {
          try {
            if (b.updating) continue;
            const keep = Math.max(0, at - BEHIND_KEEP);
            const dropEnd = Math.min(b.buffered.length ? b.buffered.end(b.buffered.length - 1) : 0, at - 0.5);
            if (dropEnd > keep && b.buffered.length) b.remove(keep, dropEnd);
          } catch {}
        }
      }
    } catch {}
    this._pumpAt(at).catch(() => {});
  }

  /** Append one byte range to one SourceBuffer, waiting for the update to land. */
  _append(buf, bytes) {
    return new Promise((resolve, reject) => {
      if (!buf || this.destroyed) return reject(new Error('gone'));
      const done = () => {
        buf.removeEventListener('updateend', done);
        buf.removeEventListener('error', fail);
        resolve();
      };
      const fail = () => {
        buf.removeEventListener('updateend', done);
        buf.removeEventListener('error', fail);
        reject(new Error('append failed'));
      };
      buf.addEventListener('updateend', done);
      buf.addEventListener('error', fail);
      try {
        buf.appendBuffer(bytes);
      } catch (e) {
        fail();
      }
    });
  }

  async _fetchBytes(url, start, end, signal) {
    const res = await fetch(mediaUrl(url), {
      headers: { range: `bytes=${start}-${end}` },
      signal,
    });
    if (!res.ok && res.status !== 206) throw new Error(`range ${start}-${end} → ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Feed the init segment, then walk the media range in chunks. */
  async _pumpAt(startAt) {
    const { video, audio } = this.formats;
    const dur = this.duration() || 1;
    this._abortPump();
    const ac = new AbortController();
    this.pumpAbort = ac;

    const init = async (fmt, buf) => {
      const s = (fmt.initRange && fmt.initRange.start) || 0;
      const e = (fmt.initRange && fmt.initRange.end) || 0;
      if (e > s) {
        const bytes = await this._fetchBytes(fmt.url, s, e, ac.signal);
        await this._append(buf, bytes);
      }
    };

    await Promise.all([init(video, this.vbuf), init(audio, this.abuf)]);

    // currentTime cannot be set before anything is buffered — the browser clamps
    // it back to zero. So the resume point is applied after the first chunk of
    // each track has landed.
    this._seekPending = startAt > 1 ? startAt : 0;

    // Where in the file the requested time sits, as a byte offset.
    const mediaStart = (fmt) => ((fmt.indexRange && fmt.indexRange.end) || 0) + 1;
    const offsetAt = (fmt, t) => {
      const from = mediaStart(fmt);
      const total = fmt.contentLength || 0;
      if (!total) return from;
      const span = Math.max(0, total - from);
      const frac = Math.min(0.995, Math.max(0, t / dur));
      return Math.floor(from + span * frac);
    };

    const pumps = [video, audio].map((fmt, i) => {
      const buf = i === 0 ? this.vbuf : this.abuf;
      let pos = offsetAt(fmt, startAt || 0);
      const total = fmt.contentLength || 0;
      return (async () => {
        while (!ac.signal.aborted && !this.destroyed) {
          // Backpressure: keep roughly AHEAD_SECONDS of media in the buffer.
          const b = this._buffered();
          const bufferedAhead = b ? b.end - this.video.currentTime : 0;
          if (bufferedAhead > AHEAD_SECONDS) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          if (total && pos >= total) break;
          const end = total ? Math.min(pos + CHUNK - 1, total - 1) : pos + CHUNK - 1;
          let bytes;
          try {
            bytes = await this._fetchBytes(fmt.url, pos, end, ac.signal);
          } catch (e) {
            if (ac.signal.aborted) return;
            throw e;
          }
          if (ac.signal.aborted) return;
          try {
            await this._append(buf, bytes);
          } catch {
            return;
          }
          if (this._seekPending) {
            const t = this._seekPending;
            this._seekPending = 0;
            try {
              this.video.currentTime = t;
            } catch {}
          }
          pos = end + 1;
        }
      })();
    });

    try {
      await Promise.all(pumps);
      if (!ac.signal.aborted && this.ms && this.ms.readyState === 'open' && this.ms.sourceBuffers.length) {
        try {
          if (!this.ms.sourceBuffers.some((b) => b.updating)) this.ms.endOfStream();
        } catch {}
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        console.warn('[player] pump error:', e.message);
        this._useProgressive(this.video.currentTime);
      }
    }
  }

  // Live playback via HLS. Safari plays it natively; Chrome needs hls.js,
  // loaded on demand from CDN (live needs network anyway) so the shell
  // stays light. HLS is muxed picture+sound — no companion audio element.
  async _useHls() {
    if (this.destroyed) return;
    this.fallback = true;
    this._abortPump();
    const url = this.data.hls;
    this.video.muted = false;
    if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = url;
      this.video.load();
      this.video.play().catch(() => { this.center.style.display = 'grid'; });
      return;
    }
    try {
      const mod = await import('https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.mjs');
      const Hls = mod.default;
      if (this.destroyed) return;
      if (!Hls || !Hls.isSupported()) throw new Error('hls unsupported');
      if (this._hls) { try { this._hls.destroy(); } catch {} }
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      this._hls = hls;
      hls.loadSource(url);
      hls.attachMedia(this.video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        this.video.play().catch(() => { this.center.style.display = 'grid'; });
      });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d || !d.fatal) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else {
          this._toast('Live stream could not play here — tap play to retry.');
          this.center.style.display = 'grid';
        }
      });
    } catch {
      // No HLS path: honest status instead of a silent black picture.
      this.status.style.display = 'grid';
      this.status.innerHTML = `<div style="color:#fff;text-align:center;padding:20px;font-size:13px">This live stream can’t be played in this browser.<br>Try again in a moment.</div>`;
    }
  }

  _useProgressive(startAt = 0) {
    if (this.destroyed || (this.fallback && this.video.src)) return;
    this.fallback = true;
    this._abortPump();
    const ladder = (this.data.progressive || []).filter((f) => f.url && f.height <= 1080).slice().sort((a, b) => a.height - b.height);
    const want = this.quality === 'auto' ? (this.data.activeHeight || 720) : Number(this.quality) || 720;
    const p = ladder.filter((f) => f.height <= want).pop() || ladder[0];
    this._pendingStart = startAt;
    if (!p) {
      this.status.style.display = 'grid';
      this.status.innerHTML = `<div style="color:#fff;text-align:center;padding:20px;font-size:13px">This video can’t be played here.<br>Try again in a moment.</div>`;
      return;
    }
    this.activeHeight = p.height;
    this.video.preload = 'auto';
    this.video.src = mediaUrl(p.url);
    this.video.load();
    this._startCompanionAudio(startAt);
    if (startAt > 1) {
      this.video.addEventListener(
        'loadedmetadata',
        () => {
          this.video.currentTime = startAt;
        },
        { once: true }
      );
    }
    this.video.play().catch(() => {
      this.center.style.display = 'grid';
    });
  }

  // Pages edition: adaptive video is video-only, so a companion audio element
  // rides synced to the muted picture (same trick as UpZe Web 2 Song|Video).
  _startCompanionAudio(startAt = 0) {
    const url = this.data && this.data.audio && this.data.audio.url;
    if (!url || this._companion) return;
    const a = document.createElement('audio');
    a.src = mediaUrl(url); a.preload = 'auto';
    a.volume = this.video.volume; a.muted = this.opts.muted != null ? this.opts.muted : this.video.muted;
    a.loop = !!this.loop; a.playbackRate = this.speed || 1;
    document.body.appendChild(a);
    this._companion = a;
    this.video.muted = true;
    let lastFix = 0;
    const sync = () => {
      if (this.destroyed) return;
      if (this.audioOnly) return;
      if (this.video.paused || this._buffering) { if (!a.paused) a.pause(); return; }
      if (a.paused) a.play().catch(() => {});
      if (this.video.seeking || Date.now() < (this._seekSuppressUntil || 0)) return;
      const drift = a.currentTime - this.video.currentTime;
      if (Math.abs(drift) > 1.0) {
        if (Date.now() - lastFix < 2000) return; // max one hard correction / 2s
        lastFix = Date.now();
        try { a.currentTime = this.video.currentTime; } catch {}
        a.playbackRate = this.speed || 1;
      } else if (Math.abs(drift) > 0.25) {
        a.playbackRate = (this.speed || 1) * (drift > 0 ? 0.95 : 1.05); // gentle nudge, no seek
      } else if (a.playbackRate !== (this.speed || 1)) a.playbackRate = this.speed || 1;
    };
    const onWaiting = () => { this._buffering = true; if (!a.paused) a.pause(); };
    const onReady = () => {
      this._buffering = false;
      if (this.video.paused) return;
      if (Math.abs(a.currentTime - this.video.currentTime) > 1) { try { a.currentTime = this.video.currentTime; } catch {} }
      a.playbackRate = this.speed || 1;
      a.play().catch(() => {});
    };
    a.addEventListener('loadedmetadata', () => { try { a.currentTime = startAt || this.video.currentTime; } catch {} sync(); }, { once: true });
    this.video.addEventListener('play', sync);
    this.video.addEventListener('pause', sync);
    this.video.addEventListener('seeked', () => { this._seekSuppressUntil = 0; onReady(); });
    this.video.addEventListener('timeupdate', sync);
    this.video.addEventListener('waiting', onWaiting);
    this.video.addEventListener('stalled', onWaiting);
    this.video.addEventListener('canplay', onReady);
    this.video.addEventListener('playing', onReady);
    this._companionSync = sync;
  }

  // ---- captions ------------------------------------------------------------------

  async _loadCaptions() {
    if (!this.captionTrack) return;
    try {
      const res = await fetch(this.captionTrack.url);
      if (!res.ok) throw new Error('captions unavailable');
      const cues = await res.json();
      this.captionCues = cues;
      this.captionIndex = -1;
    } catch {
      this._toast('Captions could not be loaded.');
      this.captionsOn = false;
      this.captionLayer.innerHTML = '';
    }
  }

  // ---- painting ------------------------------------------------------------------

  _onTime() {
    const dur = this.duration();
    const cur = this.currentTime;
    if (this._skipSegments && this.opts.sponsorSkip !== false) {
      const seg = this._skipSegments.find((x) => cur >= x.start && cur < x.end - 0.3);
      if (seg && !this._skipped.has(seg.start)) {
        this._skipped.add(seg.start);
        this.seek(seg.end);
        this._toast('Skipped ' + seg.category + ' segment');
        return;
      }
    }
    this.curEl.textContent = fmtTime(cur);
    const pct = dur ? (cur / dur) * 100 : 0;
    this.fill.style.width = pct + '%';
    this.knob.style.left = pct + '%';
    this._paintBuffer();
    if (this.captionsOn) this._paintCaptions(cur);
    this.opts.onTime && this.opts.onTime(cur, dur);
  }

  _paintBuffer() {
    const b = this._buffered();
    const dur = this.duration();
    if (b && dur) this.buf.style.width = Math.min(100, (b.end / dur) * 100) + '%';
  }

  _paintCaptions(t) {
    let text = '';
    for (let i = 0; i < this.captionCues.length; i++) {
      const c = this.captionCues[i];
      if (t >= c.start && t < c.end) {
        text = c.text;
        break;
      }
    }
    if (text !== this._lastCaption) {
      this._lastCaption = text;
      this.captionLayer.innerHTML = text ? `<span>${esc(text)}</span>` : '';
    }
  }
}

// ---- inline icons (kept local so the player renders before ui.js settles) --------

const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.1v13.8L19 12z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.4" y="5" width="4.2" height="14" rx="1.3"/><rect x="13.4" y="5" width="4.2" height="14" rx="1.3"/></svg>';
const NEXT = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5.2v13.6L16 12z"/><rect x="16.4" y="5" width="2.6" height="14" rx="1.2"/></svg>';
const VOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 5.2 6.6 9H3.4v6h3.2l4.6 3.8z"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6"/><path d="M18.2 6.4a8 8 0 0 1 0 11.2"/></svg>';
const MUTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 5.2 6.6 9H3.4v6h3.2l4.6 3.8z"/><path d="m16 9.6 4.4 4.8"/><path d="m20.4 9.6-4.4 4.8"/></svg>';
const FULL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.4 3.6H4.2a.6.6 0 0 0-.6.6v4.2"/><path d="M15.6 3.6h4.2a.6.6 0 0 1 .6.6v4.2"/><path d="M15.6 20.4h4.2a.6.6 0 0 0 .6-.6v-4.2"/><path d="M8.4 20.4H4.2a.6.6 0 0 1-.6-.6v-4.2"/></svg>';
const EXITFULL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 8.4h4.2a.6.6 0 0 0 .6-.6V3.6"/><path d="M19.8 8.4h-4.2a.6.6 0 0 1-.6-.6V3.6"/><path d="M19.8 15.6h-4.2a.6.6 0 0 0-.6.6v4.2"/><path d="M4.2 15.6h4.2a.6.6 0 0 1 .6.6v4.2"/></svg>';
const CC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3.4"/><path d="M9.6 10.4a2.4 2.4 0 1 0 0 3.2"/><path d="M16.4 10.4a2.4 2.4 0 1 0 0 3.2"/></svg>';
const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 3.2v2.2M12 18.6v2.2M4.8 12H2.6M21.4 12h-2.2M6.9 6.9 5.3 5.3M18.7 18.7l-1.6-1.6M17.1 6.9l1.6-1.6M5.3 18.7l1.6-1.6"/></svg>';
const PREV = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18 5.2v13.6L8 12z"/><rect x="5" y="5" width="2.6" height="14" rx="1.2"/></svg>';
const LOOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2.8 3.4 3.4L17 9.6"/><path d="M3.6 11.4a8.4 8.4 0 0 1 13.8-4.2l3 3"/><path d="m7 21.2-3.4-3.4L7 14.4"/><path d="M20.4 12.6a8.4 8.4 0 0 1-13.8 4.2l-3-3"/></svg>';
const PIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><rect x="12.4" y="12.4" width="6" height="4.2" rx="1" fill="currentColor" stroke="none"/></svg>';
const THEATER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.4" y="7" width="19.2" height="10" rx="2.4"/></svg>';
const MINI = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.6" width="18" height="13" rx="3"/><path d="m15.4 21 3-3.4M18.4 21v-3.4h-3"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.4 12H4.6"/><path d="m10.6 5.4-6.6 6.6 6.6 6.6"/></svg>';
