/* stage.js — the falling-notes canvas. It shares the keyboard's layout so every bar lands
   exactly on its key. A strip of red felt marks the line where notes meet the keys. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const M = Pia.Music;
  const FELT = 7;

  function css(name, fallback) {
    const v = G.getComputedStyle(G.document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function shade(hex, amt) { // amt −1..1 : darken / lighten
    const n = parseInt(hex.replace('#', ''), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const f = (c) => Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt);
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  class Stage {
    constructor(canvas) {
      this.canvas = canvas;
      this.c = canvas.getContext('2d');
      this.w = 300; this.h = 300; this.dpr = 1;
      this.parts = [];
      this.lastDraw = 0;
      this.colors();
    }
    colors() {
      this.col = {
        R: css('--rh', '#35d3c4'), L: css('--lh', '#ffb54a'), ok: css('--ok', '#6fe39b'), bad: css('--bad', '#ff6b7d'),
        felt: css('--felt', '#8c2237'),
      };
    }
    resize(w, h) {
      this.dpr = Math.min(G.devicePixelRatio || 1, 2.5);
      this.w = Math.max(10, Math.round(w));
      this.h = Math.max(10, Math.round(h));
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      this.c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ppb = Math.max(46, Math.min(78, this.h / 7));
      this.hitY = this.h - FELT;
    }
    burst(m, hand, kb) {
      const k = kb.lay.byMidi[m];
      if (!k) return;
      const x = k.x + k.w / 2 - kb.pan;
      const col = this.col[hand] || '#fff';
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
        const s = 60 + Math.random() * 130;
        this.parts.push({ x, y: this.hitY, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.3, max: 0.8, col });
      }
      if (this.parts.length > 160) this.parts.splice(0, this.parts.length - 160);
    }

    rr(c, x, y, w, h, r) {
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }

    draw(eng, kb, o, now) {
      const c = this.c, W = this.w, H = this.h, hitY = this.hitY, ppb = this.ppb;
      const b = eng.beat;
      const dt = this.lastDraw ? Math.min(0.05, (now - this.lastDraw) / 1000) : 0.016;
      this.lastDraw = now;
      c.clearRect(0, 0, W, H);
      const lay = kb.lay;
      c.save();
      c.translate(-kb.pan, 0);

      // lanes: faint stripes per white key, brighter line at every C, shaded lanes under black keys
      for (const k of lay.keys) {
        if (k.black) continue;
        const idx = Math.round(k.x / lay.keyW);
        if (idx % 2 === 0) { c.fillStyle = 'rgba(255,255,255,0.022)'; c.fillRect(k.x, 0, k.w, hitY); }
        if (M.pc(k.m) === 0) { c.fillStyle = 'rgba(255,255,255,0.09)'; c.fillRect(k.x, 0, 1, hitY); }
      }
      c.fillStyle = 'rgba(0,0,0,0.16)';
      for (const k of lay.keys) if (k.black) c.fillRect(k.x + k.w * 0.2, 0, k.w * 0.6, hitY);

      // beat and bar lines
      const topBeat = b + hitY / ppb;
      const per = Math.max(1, Math.round(eng.mb / eng.pulse));
      const k0 = Math.ceil((b - 0.3 - eng.pickup) / eng.pulse);
      const k1 = Math.floor((topBeat - eng.pickup) / eng.pulse);
      c.lineWidth = 1;
      c.font = '600 11px Lexend, system-ui, sans-serif';
      c.textBaseline = 'top';
      for (let k = k0; k <= k1; k++) {
        const tb = eng.pickup + k * eng.pulse;
        const y = Math.round(hitY - (tb - b) * ppb) + 0.5;
        const bar = ((k % per) + per) % per === 0;
        c.strokeStyle = bar ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.06)';
        c.beginPath(); c.moveTo(kb.pan, y); c.lineTo(kb.pan + W, y); c.stroke();
        if (bar && tb >= eng.pickup - 1e-6 && tb < eng.end) {
          const n = Math.round((tb - eng.pickup) / eng.mb) + 1;
          c.fillStyle = 'rgba(244,239,227,0.5)';
          c.fillText(String(n), kb.pan + 8, y + 3);
        }
      }

      // notes
      c.save();
      c.beginPath(); c.rect(kb.pan, 0, W, hitY); c.clip();
      const notes = eng.visible(b - 0.2, topBeat + 0.2);
      const ghostIds = o.ghost ? new Set(eng.ghost.map((n) => n.id)) : null;
      for (const n of notes) {
        const k = lay.byMidi[n.m];
        if (!k) continue;
        const ghost = ghostIds && ghostIds.has(n.id);
        if (!ghost && eng.playHands.indexOf(n.h) < 0) continue;
        if (!o.ghost && eng.playHands.indexOf(n.h) < 0) continue;
        const pad = k.black ? 1.5 : 2;
        const x = k.x + pad, w = k.w - pad * 2;
        const yb = hitY - (n.t - b) * ppb - 2;
        const yt = hitY - (n.t + n.d - b) * ppb;
        const hgt = Math.max(12, yb - yt);
        const y = yb - hgt;
        let fill = this.col[n.h];
        if (k.black) fill = shade(fill.charAt(0) === '#' ? fill : '#888888', -0.22);
        let alpha = ghost ? 0.3 : 1;
        if (n.state === 'miss') { fill = this.col.bad; alpha = 0.45; }
        else if (n.state === 'hit') { fill = shade(this.col[n.h], 0.45); alpha = ghost ? 0.3 : 0.9; }
        c.globalAlpha = alpha;
        const g = c.createLinearGradient(0, y, 0, y + hgt);
        g.addColorStop(0, shade(fill.charAt(0) === '#' ? fill : this.col.bad, 0.18));
        g.addColorStop(1, fill);
        c.fillStyle = g;
        this.rr(c, x, y, w, hgt, Math.min(7, w * 0.3));
        c.fill();
        if (n.state === 'pending' && !ghost) {
          c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1;
          this.rr(c, x + 0.5, y + 0.5, w - 1, hgt - 1, Math.min(7, w * 0.3)); c.stroke();
        }
        if (n.state !== 'miss' && !ghost && hgt >= 22 && w >= 15 && o.names) {
          c.globalAlpha = 1;
          c.fillStyle = 'rgba(20,14,28,0.78)';
          c.font = '700 ' + Math.min(14, Math.max(10, w * 0.46)) + 'px Lexend, system-ui, sans-serif';
          c.textAlign = 'center'; c.textBaseline = 'bottom';
          c.fillText(M.noteName(n.m, false), x + w / 2, yb - 4);
        }
        // glow while the note is sounding
        if (!ghost && n.t <= b && n.t + n.d > b && n.state !== 'miss') {
          c.globalAlpha = 0.55;
          const gg = c.createLinearGradient(0, hitY - 60, 0, hitY);
          gg.addColorStop(0, 'rgba(255,255,255,0)');
          gg.addColorStop(1, this.col[n.h]);
          c.fillStyle = gg;
          c.fillRect(k.x, hitY - 60, k.w, 60);
        }
      }
      c.restore();
      c.globalAlpha = 1;
      c.textAlign = 'start';

      // particles
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i];
        p.life -= dt;
        if (p.life <= 0) { this.parts.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt;
        c.globalAlpha = Math.max(0, p.life / p.max);
        c.fillStyle = p.col;
        c.beginPath(); c.arc(p.x + kb.pan, p.y, 2.2, 0, 6.3); c.fill();
      }
      c.globalAlpha = 1;

      // the felt strip
      c.fillStyle = this.col.felt;
      c.fillRect(kb.pan, hitY, W, FELT);
      c.fillStyle = 'rgba(255,255,255,0.18)';
      c.fillRect(kb.pan, hitY, W, 1);
      c.restore();
    }
  }

  Pia.Stage = Stage;
})(typeof window !== 'undefined' ? window : globalThis);
