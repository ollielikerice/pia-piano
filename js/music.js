/* music.js — pitch maths, keyboard geometry, tune/chord parsing and the
   three-level arrangement generator. Pure logic: no DOM, runs in Node too. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});

  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const WHITE_IDX = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
  const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  const pc = (m) => ((m % 12) + 12) % 12;
  const isBlack = (m) => BLACK[pc(m)] === 1;
  const octave = (m) => Math.floor(m / 12) - 1;
  const noteName = (m, withOct = true) => NAMES[pc(m)] + (withOct ? octave(m) : '');
  const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const whiteIndex = (m) => Math.floor(m / 12) * 7 + WHITE_IDX[pc(m)];

  /* ---------- keyboard geometry (shared by the on-screen keys and the falling notes) ---------- */
  const BLACK_OFF = { 1: -0.1, 3: 0.1, 6: -0.12, 8: 0, 10: 0.12 };
  const BLACK_W = 0.6;

  function layout(lo, hi, keyW) {
    while (isBlack(lo)) lo--;
    while (isBlack(hi)) hi++;
    const base = whiteIndex(lo);
    const whiteCount = whiteIndex(hi) - base + 1;
    const keys = [];
    const byMidi = {};
    for (let m = lo; m <= hi; m++) {
      const black = isBlack(m);
      let x, w;
      if (!black) {
        x = (whiteIndex(m) - base) * keyW;
        w = keyW;
      } else {
        w = keyW * BLACK_W;
        x = (whiteIndex(m) - base + 1 + BLACK_OFF[pc(m)]) * keyW - w / 2;
      }
      const k = { m, black, x, w };
      keys.push(k);
      byMidi[m] = k;
    }
    return { lo, hi, whiteCount, keyW, width: whiteCount * keyW, keys, byMidi };
  }

  // Which key is at (x, yFrac)? Black keys cover the top 62% of the keyboard.
  function keyAt(lay, x, yFrac) {
    if (x < 0 || x >= lay.width) return null;
    if (yFrac < 0.62) {
      for (const k of lay.keys) if (k.black && x >= k.x && x < k.x + k.w) return k.m;
    }
    const idx = Math.floor(x / lay.keyW);
    for (const k of lay.keys) if (!k.black && Math.abs(k.x - idx * lay.keyW) < 0.01) return k.m;
    return null;
  }

  /* ---------- tune notation ----------
     "E4:1 D4 C4:2 | r:1 G4"  — token = PITCH[:beats]; duration is sticky; "r" is a rest; "|" marks a bar line.
     A trailing "~" marks an ornament that the Easy level leaves out. */
  function parsePitch(s) {
    const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s);
    if (!m) return null;
    let v = LETTER_PC[m[1].toUpperCase()];
    if (m[2] === '#') v++;
    else if (m[2] === 'b') v--;
    return 12 * (parseInt(m[3], 10) + 1) + v;
  }

  function parseTune(str) {
    let dur = 1;
    let t = 0;
    const notes = [];
    const bars = [];
    for (let tok of str.trim().split(/\s+/)) {
      if (!tok) continue;
      if (tok === '|') {
        bars.push(Math.round(t * 1e6) / 1e6);
        continue;
      }
      let skip = false;
      if (tok.endsWith('~')) {
        skip = true;
        tok = tok.slice(0, -1);
      }
      const [p, d] = tok.split(':');
      if (d !== undefined && d !== '') dur = parseFloat(d);
      if (/^r$/i.test(p)) {
        t += dur;
        continue;
      }
      const m = parsePitch(p);
      if (m == null) throw new Error('Bad note "' + tok + '"');
      const n = { t: Math.round(t * 1e6) / 1e6, d: dur, m };
      if (skip) n.skip = true;
      notes.push(n);
      t += dur;
    }
    return { notes, bars, end: Math.round(t * 1e6) / 1e6 };
  }

  /* ---------- chords ---------- */
  const CHORD_Q = {
    '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
    dim: [0, 3, 6], sus4: [0, 5, 7], sus2: [0, 2, 7],
  };
  function parseChord(sym) {
    const m = /^([A-G])([#b]?)(.*)$/.exec(sym);
    if (!m) throw new Error('Bad chord "' + sym + '"');
    const root = pc(LETTER_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0));
    const tones = CHORD_Q[m[3]];
    if (!tones) throw new Error('Unknown chord quality in "' + sym + '"');
    return { sym, root, q: m[3], tones };
  }

  /* One entry per chord: { t0, t1, chord }. Measures are separated by "|"; several chords in
     one measure share it equally; "%" repeats the previous measure. */
  function chordTimeline(chordStr, pickup, mb) {
    const out = [];
    let prev = null;
    chordStr.split('|').forEach((ms, i) => {
      let syms = ms.trim().split(/\s+/).filter(Boolean);
      if (syms.length === 1 && syms[0] === '%' && prev) syms = prev;
      if (!syms.length) return;
      prev = syms;
      const span = mb / syms.length;
      syms.forEach((s, j) => {
        const t0 = pickup + i * mb + j * span;
        out.push({ t0, t1: t0 + span, chord: parseChord(s) });
      });
    });
    return out;
  }

  /* ---------- the three difficulty levels ---------- */
  const lhRoot = (p) => (p <= 6 ? 48 + p : 36 + p); // keeps bass roots between G2 and F#3

  function lhEvents(chord, span, level, ts) {
    const R = lhRoot(chord.root);
    const third = chord.tones[1];
    const fifth = chord.tones[2];
    const mb = ts[0] * (4 / ts[1]);
    const compound = ts[1] === 8 && ts[0] % 3 === 0;
    const ev = [];
    const add = (off, d, ...ms) => ev.push({ off, d, ms });

    if (level === 'easy') {
      add(0, span, R);
    } else if (compound) {
      if (level === 'medium') {
        if (span >= 3) { add(0, 1.5, R); add(1.5, span - 1.5, R + fifth); }
        else { add(0, span / 2, R); add(span / 2, span / 2, R + fifth); }
      } else {
        const seq = [0, fifth, third, fifth, third, fifth];
        for (let i = 0; i < Math.round(span / 0.5); i++) add(i * 0.5, 0.5, R + seq[i % 6]);
      }
    } else if (mb === 3 && span === 3) {
      if (level === 'medium') { add(0, 1, R); add(1, 1, R + fifth); add(2, 1, R + fifth); }
      else { add(0, 1, R); add(1, 1, R + third, R + fifth); add(2, 1, R + third, R + fifth); }
    } else if (level === 'medium') {
      if (span >= 2) { add(0, span / 2, R); add(span / 2, span / 2, R + fifth); }
      else add(0, span, R);
    } else {
      const seq = [0, fifth, third, fifth];
      for (let i = 0; i < Math.round(span / 0.5); i++) add(i * 0.5, 0.5, R + seq[i % 4]);
    }
    return ev;
  }

  // Chord tones to add under a melody note (never below G3, always 3rd–6th below the melody).
  function fillBelow(m, chord, count) {
    const pcs = chord.tones.map((t) => pc(chord.root + t));
    if (pcs.indexOf(pc(m)) < 0) return [];
    const out = [];
    let top = m;
    for (let c = 0; c < count; c++) {
      let found = null;
      for (let k = 3; k <= 9; k++) {
        const cand = top - k;
        if (cand >= 55 && pcs.indexOf(pc(cand)) >= 0) { found = cand; break; }
      }
      if (found == null) break;
      out.push(found);
      top = found;
    }
    return out;
  }

  function measureOf(t, pickup, mb) {
    return t < pickup - 1e-9 ? 0 : Math.floor((t - pickup) / mb + 1e-9) + 1;
  }

  function songMeta(def) {
    const ts = def.ts || [4, 4];
    const mb = ts[0] * (4 / ts[1]);
    const compound = ts[1] === 8 && ts[0] % 3 === 0;
    return { ts, mb, pulse: compound ? 1.5 : 1, pickup: def.pickup || 0 };
  }

  /* Build { R:[notes], L:[notes] } for a built-in song at the chosen levels. */
  function arrange(def, levels) {
    levels = Object.assign({ R: 'easy', L: 'easy' }, levels || {});
    const meta = songMeta(def);
    const tune = parseTune(def.tune);
    const tl = def.chords ? chordTimeline(def.chords, meta.pickup, meta.mb) : [];
    const chordAt = (t) => {
      for (const c of tl) if (t >= c.t0 - 1e-9 && t < c.t1 - 1e-9) return c.chord;
      return null;
    };
    const R = [];
    let mel = tune.notes.map((n) => Object.assign({}, n));
    if (levels.R === 'easy' && mel.some((n) => n.skip)) {
      // leave the ornaments out and let the note before each one ring on through the gap
      const kept = mel.filter((n) => !n.skip);
      for (let i = 0; i < kept.length; i++) {
        const next = i + 1 < kept.length ? kept[i + 1].t : tune.end;
        if (next - kept[i].t > kept[i].d + 1e-6 && next - (kept[i].t + kept[i].d) < 1) kept[i].d = next - kept[i].t;
      }
      mel = kept;
    }
    for (const n of mel) {
      R.push({ t: n.t, d: n.d, m: n.m, h: 'R' });
      const ch = chordAt(n.t);
      if (!ch) continue;
      let cnt = 0;
      if (levels.R === 'medium' && n.d >= 2) cnt = 1;
      else if (levels.R === 'hard') {
        const onDownbeat = Math.abs((n.t - meta.pickup) % meta.mb) < 1e-6;
        cnt = n.d >= 2 ? 2 : n.d >= 1 && onDownbeat ? 1 : 0;
      }
      if (cnt) for (const f of fillBelow(n.m, ch, cnt)) R.push({ t: n.t, d: n.d, m: f, h: 'R' });
    }
    const L = [];
    for (const c of tl) {
      for (const e of lhEvents(c.chord, c.t1 - c.t0, levels.L, meta.ts)) {
        for (const m of e.ms) L.push({ t: c.t0 + e.off, d: e.d, m, h: 'L' });
      }
    }
    // the bass stops when the tune stops
    const endT = tune.end;
    const Lc = L.filter((n) => n.t < endT - 1e-6).map((n) => (n.t + n.d > endT + 1e-6 ? Object.assign(n, { d: endT - n.t }) : n));
    const sort = (a, b) => a.t - b.t || a.m - b.m;
    R.sort(sort);
    Lc.sort(sort);
    if (Pia.assignFingers) {
      Pia.assignFingers(R, 'R');
      Pia.assignFingers(Lc, 'L');
    }
    return { R, L: Lc };
  }

  Pia.Music = {
    NAMES, pc, isBlack, octave, noteName, freq, whiteIndex, layout, keyAt, parsePitch, parseTune,
    parseChord, chordTimeline, arrange, measureOf, songMeta, lhRoot,
  };
})(typeof window !== 'undefined' ? window : globalThis);
