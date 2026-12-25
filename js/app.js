/* app.js — the shell: navigation, hash router, theme, install prompt and service worker. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const h = Pia.h, icon = Pia.icon, Store = Pia.Store;
  const doc = G.document;

  const NAV = [
    ['home', 'Home', 'home', '#/'],
    ['songs', 'Songs', 'music', '#/songs'],
    ['coach', 'Ask ' + Pia.config.coach, 'chat', '#/coach'],
    ['progress', 'Progress', 'chart', '#/progress'],
    ['settings', 'Settings', 'sliders', '#/settings'],
  ];
  const ROUTES = { '': 'home', home: 'home', songs: 'songs', song: 'song', play: 'practice', learn: 'learn', results: 'results', coach: 'coach', progress: 'progress', settings: 'settings', free: 'free', welcome: 'onboarding' };
  const SECTION = { home: 'home', free: 'home', songs: 'songs', song: 'songs', practice: 'songs', learn: 'songs', results: 'songs', coach: 'coach', progress: 'progress', settings: 'settings', onboarding: '' };
  const TITLES = { songs: 'Songs', song: 'Song', practice: 'Practice', learn: 'Lesson', results: 'Results', coach: 'Ask ' + Pia.config.coach, progress: 'Progress', settings: 'Settings', free: 'Free play', onboarding: 'Welcome' };

  /* ---------- theme ---------- */
  Pia.applyTheme = function () {
    const t = Store.get().settings.theme;
    const light = t === 'light' || (t === 'auto' && G.matchMedia && G.matchMedia('(prefers-color-scheme: light)').matches);
    doc.documentElement.dataset.theme = light ? 'light' : 'dark';
    const meta = doc.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', light ? '#f3f0f7' : '#1b1525');
  };

  /* ---------- shell ---------- */
  Pia.Songs.setImported(Store.get().imported);
  Pia.audio.setVolume(Store.get().settings.volume);
  Pia.applyTheme();
  if (G.matchMedia) { const mq = G.matchMedia('(prefers-color-scheme: light)'); (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(() => { if (Store.get().settings.theme === 'auto') Pia.applyTheme(); }); }

  const root = doc.getElementById('app');
  const view = h('main', { id: 'view', class: 'view', tabindex: -1 });
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' },
    h('a', { class: 'brand', href: '#/' }, Pia.ui.mark(30), h('span', null, Pia.config.name)),
    h('ul', null, NAV.map(([id, label, ic, href]) => h('li', null, h('a', { href, 'data-nav': id, class: 'nav-i' }, icon(ic, 22), h('span', null, label))))));
  const skip = h('button', { class: 'skip', type: 'button', onclick: () => view.focus() }, 'Skip to content');
  root.textContent = '';
  root.append(skip, nav, view);

  function setActive(section) {
    nav.querySelectorAll('.nav-i').forEach((a) => {
      const on = a.dataset.nav === section;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  /* ---------- router ---------- */
  function parse() {
    const raw = G.location.hash.replace(/^#\/?/, '');
    const [path, qs] = raw.split('?');
    const query = {};
    (qs || '').split('&').filter(Boolean).forEach((p) => { const [k, v] = p.split('='); query[decodeURIComponent(k)] = decodeURIComponent(v || ''); });
    return { parts: path.split('/').filter(Boolean), query };
  }

  function errorView(e) {
    return h('div', { class: 'page' },
      h('h1', { tabindex: -1 }, 'Something went wrong'),
      h('p', { class: 'lede' }, 'This screen could not be shown. ' + (e && e.message ? e.message : '')),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/' }, 'Go home'), h('button', { class: 'btn secondary', type: 'button', onclick: () => G.location.reload() }, 'Reload')));
  }

  let current = null;
  function route() {
    const { parts, query } = parse();
    const name = ROUTES[parts[0] || ''] || 'home';
    if (!Store.get().profile.onboarded && name !== 'onboarding') { G.location.replace('#/welcome'); return; }
    if (current && current.destroy) { try { current.destroy(); } catch (e) { console.error(e); } }
    view.textContent = '';
    let scr;
    try { scr = Pia.screens[name]({ args: parts.slice(1).map(decodeURIComponent), query, name }); }
    catch (e) { console.error(e); scr = { el: errorView(e) }; }
    current = scr;
    view.appendChild(scr.el);
    doc.body.classList.toggle('full', !!scr.fullscreen);
    setActive(SECTION[name]);
    doc.title = (TITLES[name] ? TITLES[name] + ' - ' : '') + Pia.config.name;
    G.scrollTo(0, 0);
    const t = view.querySelector('h1');
    if (t && !scr.fullscreen) t.focus({ preventScroll: true });
  }
  G.addEventListener('hashchange', route);

  /* ---------- taps: sound and speech need them, especially on iOS ----------
     An iPhone counts only a FINISHED tap (touchend or click). The first touch (touchstart, pointerdown) does not count, so these
     run on every finished tap until the phone has let the page speak. They are cheap once everything is running. */
  const prime = () => { Pia.audio.unlock(); Pia.Coach.Speech.unlock(); };
  ['touchend', 'click', 'keydown'].forEach((t) => G.addEventListener(t, prime, { capture: true, passive: true }));
  Pia.bus.on('voice-blocked', () => Pia.toast('This phone cuts off the microphone while Pia talks, so Pia stays quiet while the microphone is on. Her words still show on screen.', 8000));

  /* ---------- storage, install, offline ---------- */
  let warned = false;
  Pia.bus.on('storage-error', () => { if (!warned) { warned = true; Pia.toast('This browser is not letting the app save. Progress will be lost when you close it.', 7000); } });
  if (Store.isMemoryOnly()) Pia.bus.emit('storage-error');
  G.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); Pia.installEvent = e; Pia.bus.emit('installable'); });
  G.addEventListener('appinstalled', () => { Pia.installEvent = null; Pia.bus.emit('installable'); });
  if (Store.get().settings.midiAuto && Pia.Input.midi.supported) Pia.Input.connectMidi();

  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(G.location.hostname);
  if ('serviceWorker' in G.navigator && /^https?:$/.test(G.location.protocol) && (!local || /[?&]sw=1/.test(G.location.search))) {
    const hadController = !!G.navigator.serviceWorker.controller;
    // a new version has been saved on this device; the page that is open still runs the old files until it is reopened
    G.navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) Pia.toast('Pia was updated. Close the app and open it again to use the new version.', 9000); });
    G.addEventListener('load', () => { G.navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is a bonus */ }); });
  }

  route();
  Pia.router = { route };
})(typeof window !== 'undefined' ? window : globalThis);
