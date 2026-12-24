/* ui.js — shared interface pieces: brand mark, song thumbnails, the week of piano keys,
   progress ring, stars, segmented controls, switches and modal sheets. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const h = Pia.h, icon = Pia.icon;

  /* the mascot: an ivory key wearing a black key as a hat */
  function mark(size) {
    size = size || 28;
    const s = h('svg:svg', { viewBox: '0 0 32 32', width: size, height: size, class: 'mark', 'aria-hidden': 'true', focusable: 'false' });
    const add = (tag, attrs) => { const e = h('svg:' + tag, attrs); s.appendChild(e); return e; };
    add('rect', { x: 6, y: 5, width: 20, height: 25, rx: 4.5, fill: '#f4efe3' });
    add('rect', { x: 9.5, y: 1.5, width: 13, height: 12, rx: 2.5, fill: '#0b0710', stroke: 'rgba(244,239,227,.45)', 'stroke-width': 1 });
    add('circle', { cx: 12.6, cy: 20, r: 1.7, fill: '#1b1525' });
    add('circle', { cx: 19.4, cy: 20, r: 1.7, fill: '#1b1525' });
    add('path', { d: 'M13 24.4q3 2.4 6 0', fill: 'none', stroke: '#1b1525', 'stroke-width': 1.5, 'stroke-linecap': 'round' });
    return s;
  }

  /* a small piano-roll picture of a song: teal = right hand, marigold = left hand */
  const artCache = {};
  function songArt(song, o) {
    o = o || {};
    const w = o.w || 120, hh = o.h || 64;
    const levels = o.levels || { R: 'easy', L: 'easy' };
    const key = [song.id, levels.R, levels.L, w, hh].join('|');
    if (artCache[key]) return artCache[key].cloneNode(true);
    const arr = Pia.Songs.arrangement(song, levels);
    const s = h('svg:svg', { viewBox: '0 0 ' + w + ' ' + hh, width: w, height: hh, class: 'art', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    const end = Math.max(1, arr.end), span = Math.max(8, arr.hi - arr.lo + 1);
    const pad = 4;
    const lane = (hh - pad * 2) / span;
    const nh = Math.max(2.2, Math.min(5, lane * 0.9));
    const draw = (list, cls) => {
      for (const n of list) {
        const x = (n.t / end) * (w - 4) + 2;
        const ww = Math.max(1.6, (n.d / end) * (w - 4) - 0.7);
        const y = pad + (arr.hi - n.m) * lane;
        s.appendChild(h('svg:rect', { x: x.toFixed(1), y: y.toFixed(1), width: ww.toFixed(1), height: nh.toFixed(1), rx: 1.1, class: cls }));
      }
    };
    draw(arr.L, 'art-l');
    draw(arr.R, 'art-r');
    artCache[key] = s;
    return s.cloneNode(true);
  }

  const stars = (n, max) => {
    max = max || 3;
    const el = h('span', { class: 'stars', role: 'img', 'aria-label': n + ' of ' + max + ' stars' });
    for (let i = 0; i < max; i++) el.appendChild(h('span', { class: 'st' + (i < n ? ' on' : '') }, icon('star', 16)));
    return el;
  };

  /* seven white piano keys: a key that has been pressed down is a day you practiced */
  function weekKeys(week) {
    const el = h('div', { class: 'week', role: 'list' });
    week.forEach((d) => {
      const cls = 'wk' + (d.done ? ' goal' : d.played ? ' on' : '') + (d.today ? ' today' : '') + (d.future ? ' future' : '');
      const lbl = d.letter + (d.done ? ', goal reached' : d.played ? ', practiced' : d.future ? '' : ', no practice') + (d.today ? ', today' : '');
      el.appendChild(h('div', { class: cls, role: 'listitem', 'aria-label': lbl }, h('span', { class: 'wk-dot' }), h('span', { class: 'wk-l' }, d.letter)));
    });
    return el;
  }

  function ring(pct, size, center, sub) {
    size = size || 120;
    const r = size / 2 - 9, c = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(1, pct));
    const s = h('svg:svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, class: 'ring', role: 'img', 'aria-label': Math.round(p * 100) + ' percent of today\u2019s goal' });
    s.appendChild(h('svg:circle', { cx: size / 2, cy: size / 2, r, class: 'ring-bg', fill: 'none', 'stroke-width': 9 }));
    s.appendChild(h('svg:circle', { cx: size / 2, cy: size / 2, r, class: 'ring-fg', fill: 'none', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-dasharray': (c * p).toFixed(1) + ' ' + c.toFixed(1), 'stroke-opacity': p > 0 ? 1 : 0, transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')' }));
    return h('div', { class: 'ring-wrap', style: { width: size + 'px', height: size + 'px' } }, s, h('div', { class: 'ring-c' }, h('b', null, center), sub ? h('small', null, sub) : null));
  }

  /* segmented control: options [{v, label}] */
  function seg(options, value, onChange, label) {
    const el = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label || '' });
    const set = (v) => {
      el.querySelectorAll('button').forEach((b) => { const on = b.dataset.v === String(v); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
    };
    options.forEach((o) => {
      el.appendChild(h('button', { type: 'button', role: 'radio', 'data-v': String(o.v), class: 'seg-b', onclick: () => { set(o.v); onChange(o.v); }, disabled: o.disabled }, o.label));
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const bs = Array.from(el.querySelectorAll('button:not([disabled])'));
      const i = bs.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      const n = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length];
      n.click(); n.focus(); e.preventDefault();
    });
    set(value);
    el.set = set;
    return el;
  }

  function toggle(on, onChange, label) {
    const b = h('button', { type: 'button', role: 'switch', class: 'sw', 'aria-checked': on ? 'true' : 'false', 'aria-label': label || '' }, h('span', { class: 'sw-k' }));
    b.addEventListener('click', () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', v ? 'true' : 'false'); onChange(v); });
    b.set = (v) => b.setAttribute('aria-checked', v ? 'true' : 'false');
    return b;
  }

  /* a modal sheet (bottom sheet on phones, centred dialog on larger screens) */
  function modal(content, o) {
    o = o || {};
    const prev = G.document.activeElement;
    const back = h('div', { class: 'modal-back' });
    const box = h('div', { class: 'modal ' + (o.cls || ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title || 'Dialog' },
      h('div', { class: 'modal-head' }, h('h2', null, o.title || ''), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => api.close() }, icon('close', 20))),
      h('div', { class: 'modal-body' }, content));
    back.appendChild(box);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) api.close(); });
    const onKey = (e) => { if (e.key === 'Escape') api.close(); };
    G.addEventListener('keydown', onKey);
    const api = {
      el: box,
      close(v) {
        if (api.closed) return;
        api.closed = true;
        G.removeEventListener('keydown', onKey);
        back.classList.add('out');
        setTimeout(() => back.remove(), 180);
        if (prev && prev.focus) try { prev.focus(); } catch (e) { /* gone */ }
        if (o.onClose) o.onClose(v);
      },
    };
    (G.document.getElementById('modals') || G.document.body).appendChild(back);
    const first = box.querySelector('input,select,button.primary,button:not(.icon-btn)');
    setTimeout(() => (first || box).focus && (first || box).focus(), 30);
    return api;
  }

  function confirmBox(message, okLabel, danger) {
    return new Promise((resolve) => {
      let answer = false;
      const body = h('div', { class: 'confirm' },
        h('p', null, message),
        h('div', { class: 'row-end' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => m.close() }, 'Cancel'),
          h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', onclick: () => { answer = true; m.close(); } }, okLabel || 'OK')));
      const m = modal(body, { title: 'Are you sure?', cls: 'small', onClose: () => resolve(answer) });
    });
  }

  const level = (n) => { const el = h('span', { class: 'lv', role: 'img', 'aria-label': ['', 'Easy', 'Medium', 'Hard'][n] || '' }); for (let i = 1; i <= 3; i++) el.appendChild(h('i', { class: i <= n ? 'on' : '' })); return el; };

  Pia.ui = { mark, songArt, stars, weekKeys, ring, seg, toggle, modal, confirmBox, level };
})(typeof window !== 'undefined' ? window : globalThis);
