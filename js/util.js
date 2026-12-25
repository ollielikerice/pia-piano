/* util.js — tiny DOM helper, icon set, event bus and formatting helpers. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const SVGNS = 'http://www.w3.org/2000/svg';
  const PROPS = { value: 1, checked: 1, disabled: 1, selected: 1, tabIndex: 1, htmlFor: 1, id: 1, placeholder: 1, autocomplete: 1, min: 1, max: 1, step: 1, type: 1, accept: 1, multiple: 1, readOnly: 1 };

  /* h('div', {class:'x', onclick: fn}, child, [children]) */
  function h(tag, props, ...kids) {
    const svg = tag.indexOf('svg:') === 0;
    const el = svg ? document.createElementNS(SVGNS, tag.slice(4)) : document.createElement(tag);
    for (const k in props || {}) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') svg ? el.setAttribute('class', v) : (el.className = v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (!svg && PROPS[k]) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  /* ---- icons (24×24, stroke) ---- */
  const ICONS = {
    home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
    music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    chat: 'M4 5h16v11H10l-5 4v-4H4z',
    chart: 'M5 20v-9M12 20V4M19 20v-6',
    sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 4v6M7 14v6',
    play: 'M7 4.5v15l12-7.5z',
    pause: 'M7 4h3.5v16H7zM13.5 4H17v16h-3.5z',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    close: 'M6 6l12 12M18 6L6 18',
    check: 'M5 12.5l4.5 4.5L19 7',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    flame: 'M12 3c.6 3.6 5 5.4 5 10a5 5 0 0 1-10 0c0-2 .9-3.4 2-4.4.2 1.8.9 2.7 2 3 .3-3.2-.4-5 1-8.6z',
    loop: 'M17 2l3 3-3 3M3 11V9a4 4 0 0 1 4-4h13M7 22l-3-3 3-3M21 13v2a4 4 0 0 1-4 4H4',
    metronome: 'M8 21h8L14 4h-4zM12 14l5-7M9 17h6',
    mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
    midi: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
    speaker: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
    plus: 'M12 5v14M5 12h14',
    upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
    download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM21 21l-5-5',
    heart: 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z',
    restart: 'M4 4v6h6M4.5 15a8 8 0 1 0 2-8L4 10',
    skip: 'M5 4.5v15l10-7.5zM19 4v16',
    keys: 'M3 5h18v14H3zM8 5v14M13 5v14M18 5v14',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.01',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
    trophy: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 20h8',
    send: 'M4 11.5L20 4l-5.5 16-3.2-6.8zM11.3 13.2L20 4',
    hourglass: 'M7 3h10M7 21h10M8 3v3.5a4 4 0 0 0 1.6 3.2L12 12l2.4-2.3A4 4 0 0 0 16 6.5V3M8 21v-3.5a4 4 0 0 1 1.6-3.2L12 12l2.4 2.3A4 4 0 0 1 16 17.5V21',
    wand: 'M4 20l11-11M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 12l.7 1.3L21 14l-1.3.7L19 16l-.7-1.3L17 14l1.3-.7z',
  };
  const FILLED = { play: 1, pause: 1, skip: 1 };

  function icon(name, size = 22, cls = '') {
    const s = h('svg:svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'ico ' + cls, 'aria-hidden': 'true', focusable: 'false' });
    const p = h('svg:path', { d: ICONS[name] || '' });
    if (FILLED[name]) { p.setAttribute('fill', 'currentColor'); p.setAttribute('stroke-linejoin', 'round'); }
    s.appendChild(p);
    if (name === 'star') s.classList.add('ico-star');
    return s;
  }

  /* ---- event bus ---- */
  const subs = {};
  const bus = {
    on(t, fn) { (subs[t] = subs[t] || []).push(fn); return () => bus.off(t, fn); },
    off(t, fn) { subs[t] = (subs[t] || []).filter((f) => f !== fn); },
    emit(t, d) { (subs[t] || []).slice().forEach((f) => { try { f(d); } catch (e) { console.error(e); } }); },
  };

  /* ---- formatting ---- */
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n).getTime()); };
  const fmtMin = (sec) => { const m = Math.round(sec / 60); return m < 1 && sec > 5 ? '<1' : String(m); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const plural = (n, s, p) => n + ' ' + (n === 1 ? s : p || s + 's');
  const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

  function toast(msg, ms = 2600) {
    const root = document.getElementById('toasts');
    if (!root) return;
    const t = h('div', { class: 'toast', role: 'status' }, msg);
    root.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
  }

  /* ---- what kind of device is this? iPhone and iPad have their own rules for sound and the microphone ---- */
  const nav = G.navigator || {};
  const UA = String(nav.userAgent || '');
  const iosDevice = /iPad|iPhone|iPod/.test(UA) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = !!(nav.standalone || (G.matchMedia && G.matchMedia('(display-mode: standalone)').matches));
  Pia.env = {
    ios: iosDevice,
    iphone: /iPhone|iPod/.test(UA),
    standalone, // opened from the Home Screen icon
    // a page shown inside another app (Messages, Mail, Instagram, ...) is not Safari, and the microphone often does not work there
    inApp: iosDevice && !standalone && (!/Safari\//.test(UA) || /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|Twitter|GSA\/|Pinterest|LinkedIn/.test(UA)),
    secure: G.isSecureContext !== false,
    ua: UA,
  };

  /* ---- a short log of what the audio parts did, shown in the Audio check so a problem can be explained ---- */
  const diagLines = [];
  Pia.Diag = {
    log(tag, msg) {
      const t = ((G.performance && G.performance.now ? G.performance.now() : Date.now()) / 1000).toFixed(1);
      diagLines.push(t + 's ' + tag + ': ' + msg);
      if (diagLines.length > 60) diagLines.shift();
    },
    lines: () => diagLines.slice(),
    clear() { diagLines.length = 0; },
  };

  Pia.h = h;
  Pia.icon = icon;
  Pia.bus = bus;
  Pia.fmt = { dayKey, addDays, fmtMin, clamp, uid, pick, plural, greeting, pad2 };
  Pia.toast = toast;
})(typeof window !== 'undefined' ? window : globalThis);
