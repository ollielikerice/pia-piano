/* fingering.js — suggests finger numbers (1 = thumb … 5 = little finger) for each hand.
   Position model: every finger choice implies where the thumb sits ("hand position").
   Staying in one position is free, moving the hand costs, and chords want all their notes
   to agree on one position. A small dynamic-programming search finds the cheapest path. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const isBlack = (m) => [1, 3, 6, 8, 10].indexOf(((m % 12) + 12) % 12) >= 0;

  // semitones from the thumb to each finger in a five-finger position (index = finger − 1)
  const OFF = { R: [0, 2, 4, 5, 7], L: [0, 2, 3, 5, 7] };
  const SHIFT = 0.45; // cost per semitone of hand movement
  const SPREAD = 0.7; // cost per semitone of disagreement inside one chord
  // extra cost of tucking the thumb under (or crossing over it) from/to each finger
  const CROSS = { 1: 9, 2: 1.5, 3: 0.5, 4: 0.9, 5: 1.4 };
  const HOME = { R: 60, L: -55 }; // thumb position a hand rests in (middle C / the G below it, mirrored)
  const HOME_W = 0.05; // tiny pull towards home: breaks ties in favour of natural hand placement

  function colour(m, f) {
    if (!isBlack(m)) return 0;
    if (f === 1) return 0.8;
    if (f === 5) return 1.0;
    return f === 3 || f === 4 ? -0.2 : 0;
  }

  function subsets(k) {
    const out = [];
    (function rec(start, cur) {
      if (cur.length === k) return out.push(cur.slice());
      for (let f = start; f <= 5; f++) { cur.push(f); rec(f + 1, cur); cur.pop(); }
    })(1, []);
    return out;
  }

  function assignFingers(notes, hand) {
    if (!notes.length) return notes;
    const off = OFF[hand];
    const sign = hand === 'R' ? 1 : -1; // the left hand is the right hand seen in a mirror
    const sorted = notes.slice().sort((a, b) => a.t - b.t || a.m - b.m);
    const groups = [];
    for (const n of sorted) {
      const g = groups[groups.length - 1];
      if (g && Math.abs(g.t - n.t) < 0.02) {
        g.notes.push(n);
        g.end = Math.max(g.end, n.t + n.d);
      } else groups.push({ t: n.t, end: n.t + n.d, notes: [n] });
    }
    for (const g of groups) {
      const k = g.notes.length;
      if (k > 5) { g.states = [null]; continue; }
      // right hand: fingers rise with pitch; left hand: they fall
      g.states = subsets(k).map((s) => {
        const fingers = hand === 'R' ? s : s.slice().reverse();
        const pos = fingers.map((f, i) => sign * g.notes[i].m - off[f - 1]);
        let lo = Infinity, hi = -Infinity, sum = 0;
        for (const p of pos) { lo = Math.min(lo, p); hi = Math.max(hi, p); sum += p; }
        let cost = SPREAD * (hi - lo) + HOME_W * Math.abs(sum / pos.length - HOME[hand]);
        fingers.forEach((f, i) => { cost += colour(g.notes[i].m, f) + (f >= 4 ? 0.05 : 0); });
        return { fingers, pos: sum / pos.length, cost };
      });
    }

    let prev = groups[0].states.map((st) => ({ st, cost: st ? st.cost : 0, back: -1 }));
    const table = [prev];
    for (let i = 1; i < groups.length; i++) {
      const g = groups[i];
      const gap = g.t - groups[i - 1].end;
      const relax = gap >= 2 ? 0.25 : gap >= 1 ? 0.5 : 1; // a rest gives time to move the hand
      const pg = groups[i - 1];
      const pa = hand === 'R' ? pg.notes.length - 1 : 0; // anchor note: melody on top (R) / bass (L)
      const na = hand === 'R' ? g.notes.length - 1 : 0;
      const cur = [];
      for (const st of g.states) {
        let best = Infinity;
        let bi = 0;
        for (let j = 0; j < prev.length; j++) {
          const ps = prev[j].st;
          let c = prev[j].cost;
          if (ps && st) {
            c += SHIFT * Math.abs(st.pos - ps.pos) * relax;
            const s = sign * (g.notes[na].m - pg.notes[pa].m); // > 0: moving away from the thumb side
            const f1 = ps.fingers[pa];
            const f2 = st.fingers[na];
            const d = f2 - f1;
            if (s === 0 && d !== 0) c += 1.5 * relax; // same key again: keep the same finger
            if (s !== 0) {
              if (d === 0 && Math.abs(s) <= 4) c += 2.0 * relax; // sliding one finger along the keys
              else if (s > 0 && d < 0) c += (f2 === 1 ? CROSS[f1] : 3.5) * relax; // thumb under
              else if (s < 0 && d > 0) c += (f1 === 1 ? CROSS[f2] : 3.5) * relax; // finger over thumb
            }
          }
          if (c < best) { best = c; bi = j; }
        }
        cur.push({ st, cost: best + (st ? st.cost : 0), back: bi });
      }
      table.push(cur);
      prev = cur;
    }
    let bi = 0;
    for (let j = 1; j < prev.length; j++) if (prev[j].cost < prev[bi].cost) bi = j;
    for (let i = groups.length - 1; i >= 0; i--) {
      const e = table[i][bi];
      if (e.st) groups[i].notes.forEach((n, idx) => { n.f = e.st.fingers[idx]; });
      bi = e.back;
    }
    return notes;
  }

  Pia.assignFingers = assignFingers;
})(typeof window !== 'undefined' ? window : globalThis);
