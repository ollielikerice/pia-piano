/* keyboard.js — the on-screen piano. Multi-touch via pointer events, finger/target badges,
   and a pannable window for songs that are wider than the screen allows. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const M = Pia.Music;
  const h = Pia.h;

  class Keyboard {
    constructor(root, opts) {
      this.root = root;
      this.o = Object.assign({ slide: false, onDown() {}, onUp() {}, minKeyW: 26, maxKeyW: 64, names: true, fingers: true }, opts);
      this.inner = h('div', { class: 'kb-inner' });
      root.classList.add('kb');
      root.appendChild(this.inner);
      this.range = [48, 72];
      this.pan = 0;
      this.panTarget = 0;
      this.panLocked = false;
      this.els = {};
      this.down = new Map(); // pointerId → midi
      this.counts = {};      // midi → number of things holding it down
      this.targets = new Map();
      this.heard = new Map(); // keys the microphone hears
      this.timers = {};
      this.lay = M.layout(48, 72, 30);
      this._bind();
    }

    /* choose the visible keys: at least the song's range, grown by whole octaves on wide screens */
    setRange(lo, hi) {
      this.range = [lo, hi];
      this._layout(true);
    }

    _layout(rebuild) {
      const width = this.root.clientWidth || 360;
      let lo = Math.floor(this.range[0] / 12) * 12;
      let hi = Math.floor(this.range[1] / 12) * 12 + 11;
      const whites = (a, b) => M.whiteIndex(b) - M.whiteIndex(a) + 1;
      let grow = 0;
      while (width / whites(lo, hi) > this.o.maxKeyW && (lo > 24 || hi < 107) && grow < 8) {
        if (grow % 2 === 0 && lo > 24) lo -= 12;
        else if (hi < 107) hi += 12;
        else if (lo > 24) lo -= 12;
        grow++;
      }
      const wc = whites(lo, hi);
      const keyW = Math.max(this.o.minKeyW, width / wc);
      const lay = M.layout(lo, hi, keyW);
      const changed = !this.lay || this.lay.lo !== lay.lo || this.lay.hi !== lay.hi || rebuild;
      this.lay = lay;
      this.panMax = Math.max(0, lay.width - width);
      this.pan = Math.min(this.pan, this.panMax);
      this.panTarget = Math.min(this.panTarget, this.panMax);
      if (changed) this._build();
      else this._place();
      this._applyPan();
    }

    _build() {
      this.inner.textContent = '';
      this.els = {};
      const frag = document.createDocumentFragment();
      const make = (k) => {
        const el = h('div', { class: 'key ' + (k.black ? 'black' : 'white'), 'data-m': k.m });
        const label = h('span', { class: 'kl' });
        const badge = h('span', { class: 'kf' });
        el.append(badge, label);
        this.els[k.m] = { el, label, badge };
        return el;
      };
      this.lay.keys.filter((k) => !k.black).forEach((k) => frag.appendChild(make(k)));
      this.lay.keys.filter((k) => k.black).forEach((k) => frag.appendChild(make(k)));
      this.inner.appendChild(frag);
      this._place();
      this._labels();
      this.targets = new Map();
      this.heard = new Map();
    }

    _place() {
      this.inner.style.width = this.lay.width + 'px';
      for (const k of this.lay.keys) {
        const e = this.els[k.m];
        if (!e) continue;
        e.el.style.left = k.x + 'px';
        e.el.style.width = k.w + 'px';
      }
    }

    _labels() {
      for (const k of this.lay.keys) {
        const e = this.els[k.m];
        if (!e) continue;
        const showAll = this.o.names && !k.black;
        const isC = M.pc(k.m) === 0;
        e.label.textContent = showAll ? M.noteName(k.m, isC) : isC && !k.black ? M.noteName(k.m, true) : '';
        e.label.classList.toggle('c', isC);
      }
    }

    setLabels(names, fingers) {
      this.o.names = names;
      this.o.fingers = fingers;
      this._labels();
      const t = this.targets;
      this.targets = new Map();
      this.setTargets(Array.from(t.values()));
    }

    resize() { this._layout(false); }

    /* ---- panning (only when the range is wider than the screen) ---- */
    /* Follow a note only when it is close to the edge of what is on screen, so the keys do not slide around. */
    panToward(midi) {
      if (this.panLocked || !this.panMax) return;
      const k = this.lay.byMidi[midi];
      if (!k) return;
      const width = this.root.clientWidth;
      const margin = Math.min(width * 0.16, this.lay.keyW * 2.5);
      if (k.x >= this.panTarget + margin && k.x + k.w <= this.panTarget + width - margin) return;
      this.panTarget = Math.max(0, Math.min(this.panMax, k.x + k.w / 2 - width / 2));
    }
    /* Show the span lo..hi centred if it fits on screen, otherwise start at lo. */
    focus(lo, hi, snap) {
      const a = this.lay.byMidi[lo], b = this.lay.byMidi[hi];
      if (!a || !b || !this.panMax) return;
      const width = this.root.clientWidth, span = b.x + b.w - a.x;
      const t = span + 2 * this.lay.keyW <= width ? a.x + span / 2 - width / 2 : a.x - this.lay.keyW;
      this.panTarget = Math.max(0, Math.min(this.panMax, t));
      if (snap) { this.pan = this.panTarget; this._applyPan(); }
    }
    tick(dt) {
      if (Math.abs(this.panTarget - this.pan) < 0.5) { if (this.pan !== this.panTarget) { this.pan = this.panTarget; this._applyPan(); } return; }
      this.pan += (this.panTarget - this.pan) * (1 - Math.exp(-dt * 5));
      this._applyPan();
    }
    panBy(px) { this.panTarget = Math.max(0, Math.min(this.panMax, this.panTarget + px)); }
    _applyPan() { this.inner.style.transform = 'translate3d(' + -this.pan + 'px,0,0)'; }

    /* ---- visual state ---- */
    setDown(m, on) {
      this.counts[m] = Math.max(0, (this.counts[m] || 0) + (on ? 1 : -1));
      const e = this.els[m];
      if (e) e.el.classList.toggle('down', this.counts[m] > 0);
    }
    press(m) { this.setDown(m, true); }
    release(m) { this.setDown(m, false); }

    flash(m, kind) {
      const e = this.els[m];
      if (!e) return;
      const cls = 'flash-' + kind;
      e.el.classList.remove('flash-ok', 'flash-bad');
      void e.el.offsetWidth;
      e.el.classList.add(cls);
      clearTimeout(this.timers[m]);
      this.timers[m] = setTimeout(() => e.el.classList.remove(cls), 260);
    }

    /* list of {m, h:'R'|'L', f} — keys the player should press */
    setTargets(list) {
      const next = new Map();
      for (const t of list) next.set(t.m, t);
      this.targets.forEach((t, m) => {
        if (!next.has(m)) {
          const e = this.els[m];
          if (e) { e.el.classList.remove('t-R', 't-L', 'has-f'); e.badge.textContent = ''; }
        }
      });
      next.forEach((t, m) => {
        const e = this.els[m];
        if (!e) return;
        const old = this.targets.get(m);
        if (!old || old.h !== t.h) { e.el.classList.remove('t-R', 't-L'); e.el.classList.add('t-' + t.h); }
        const f = this.o.fingers && t.f ? String(t.f) : '';
        if (e.badge.textContent !== f) e.badge.textContent = f;
        e.el.classList.toggle('has-f', !!f);
      });
      this.targets = next;
    }

    /* Keys the microphone hears right now: [{m, level 0..1, tag}]. A small light under the key; green once the
       app has counted the note, red when it was not a note it was waiting for. */
    setHeard(list) {
      const next = new Map();
      for (const t of list) next.set(t.m, t);
      this.heard.forEach((t, m) => {
        if (next.has(m)) return;
        const e = this.els[m];
        if (e) e.el.classList.remove('hr', 'hr-ok', 'hr-bad');
      });
      next.forEach((t, m) => {
        const e = this.els[m];
        if (!e) return;
        const old = this.heard.get(m);
        if (!old) e.el.classList.add('hr');
        if (!old || old.tag !== t.tag) {
          e.el.classList.remove('hr-ok', 'hr-bad');
          if (t.tag === 'ok') e.el.classList.add('hr-ok');
          else if (t.tag === 'bad') e.el.classList.add('hr-bad');
        }
        if (!old || Math.abs(old.level - t.level) > 0.04) e.el.style.setProperty('--hl', t.level.toFixed(2));
      });
      this.heard = next;
    }

    /* ---- pointer input ---- */
    _hit(e) {
      const r = this.root.getBoundingClientRect();
      return M.keyAt(this.lay, e.clientX - r.left + this.pan, (e.clientY - r.top) / r.height);
    }
    _bind() {
      const r = this.root;
      r.addEventListener('pointerdown', (e) => {
        if (e.button > 0) return;
        e.preventDefault();
        try { r.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
        const m = this._hit(e);
        this.down.set(e.pointerId, null);
        if (m != null) this._press(e.pointerId, m, e.timeStamp);
      });
      r.addEventListener('pointermove', (e) => {
        if (!this.down.has(e.pointerId) || !this.o.slide) return;
        const m = this._hit(e);
        if (m === this.down.get(e.pointerId)) return;
        this._lift(e.pointerId);
        if (m != null) this._press(e.pointerId, m, e.timeStamp);
      });
      const end = (e) => { if (this.down.has(e.pointerId)) { this._lift(e.pointerId); this.down.delete(e.pointerId); } };
      r.addEventListener('pointerup', end);
      r.addEventListener('pointercancel', end);
      r.addEventListener('lostpointercapture', end);
      r.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    _press(pid, m, ts) {
      this.down.set(pid, m);
      this.setDown(m, true);
      this.o.onDown(m, 'p' + pid, ts);
    }
    _lift(pid) {
      const m = this.down.get(pid);
      this.down.set(pid, null);
      if (m == null) return;
      this.setDown(m, false);
      this.o.onUp(m, 'p' + pid);
    }
    destroy() { Object.values(this.timers).forEach(clearTimeout); this.root.textContent = ''; }
  }

  Pia.Keyboard = Keyboard;
})(typeof window !== 'undefined' ? window : globalThis);
