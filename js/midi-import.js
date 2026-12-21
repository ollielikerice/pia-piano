/* midi-import.js — read a Standard MIDI File and turn it into a song with a right-hand and a
   left-hand part. Pure logic (no DOM), so it runs in Node tests too. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});

  function parse(input) {
    const d = input instanceof Uint8Array ? input : new Uint8Array(input);
    let p = 0;
    const cut = () => new Error('This MIDI file looks cut off or damaged.');
    const u8 = () => { if (p >= d.length) throw cut(); return d[p++]; };
    const u16 = () => (u8() << 8) | u8();
    const u32 = () => ((u8() << 24) | (u8() << 16) | (u8() << 8) | u8()) >>> 0;
    const vlq = () => { let v = 0, b, n = 0; do { b = u8(); v = (v << 7) | (b & 0x7f); if (++n > 4) throw cut(); } while (b & 0x80); return v; };
    const tag = () => String.fromCharCode(u8(), u8(), u8(), u8());

    // some files are wrapped in a RIFF header: look for the real start
    let at = -1;
    for (let i = 0; i < Math.min(d.length - 4, 512); i++) if (d[i] === 0x4d && d[i + 1] === 0x54 && d[i + 2] === 0x68 && d[i + 3] === 0x64) { at = i; break; }
    if (at < 0) throw new Error('This does not look like a MIDI file (.mid).');
    p = at + 4;
    const hlen = u32();
    const format = u16(), ntrk = u16(), division = u16();
    p = at + 8 + hlen;
    if (division & 0x8000) throw new Error('This MIDI file uses SMPTE timing, which is not supported.');
    const ppq = division || 480;

    const tracks = [], tempos = [], sigs = [];
    let endTick = 0;
    for (let ti = 0; ti < ntrk && p + 8 <= d.length; ti++) {
      const id = tag();
      const len = u32();
      const end = Math.min(d.length, p + len);
      if (id !== 'MTrk') { p = end; ti--; if (p >= d.length) break; continue; }
      const tr = { name: '', notes: [], channels: new Set() };
      const open = {};
      let tick = 0, running = 0;
      while (p < end) {
        tick += vlq();
        let st = d[p];
        if (st & 0x80) { p++; if (st < 0xf0) running = st; } else { if (!running) throw cut(); st = running; }
        if (st === 0xff) {
          const type = u8(), n = vlq();
          const data = d.subarray(p, p + n);
          p += n;
          running = 0;
          if (type === 0x03 && !tr.name) tr.name = String.fromCharCode.apply(null, Array.from(data)).replace(/[^\x20-\x7e]/g, '').trim();
          else if (type === 0x51 && n === 3) tempos.push({ tick, us: (data[0] << 16) | (data[1] << 8) | data[2] });
          else if (type === 0x58 && n >= 2) sigs.push({ tick, num: data[0], den: Math.pow(2, data[1]) });
          else if (type === 0x2f) break;
        } else if (st === 0xf0 || st === 0xf7) {
          p += vlq();
          running = 0;
        } else {
          const hi = st & 0xf0, ch = st & 15;
          const a = u8();
          const b = hi === 0xc0 || hi === 0xd0 ? 0 : u8();
          const key = ch * 128 + a;
          if (hi === 0x90 && b > 0) {
            (open[key] = open[key] || []).push({ tick, vel: b });
            tr.channels.add(ch);
          } else if (hi === 0x80 || (hi === 0x90 && b === 0)) {
            const o = open[key] && open[key].shift();
            if (o) tr.notes.push({ tick: o.tick, dur: Math.max(1, tick - o.tick), m: a, ch, vel: o.vel });
          }
        }
      }
      for (const key in open) for (const o of open[key]) tr.notes.push({ tick: o.tick, dur: Math.max(1, tick - o.tick), m: key % 128, ch: Math.floor(key / 128), vel: o.vel });
      endTick = Math.max(endTick, tick);
      tr.notes.sort((x, y) => x.tick - y.tick || x.m - y.m);
      p = end;
      tracks.push(tr);
    }
    tempos.sort((a, b) => a.tick - b.tick);
    sigs.sort((a, b) => a.tick - b.tick);
    return { format, ppq, tracks, tempos, sigs, endTick };
  }

  /* one line per track for the "which hand?" dialog */
  function describe(parsed) {
    return parsed.tracks.map((t, i) => {
      const chs = Array.from(t.channels);
      const drums = chs.length > 0 && chs.every((c) => c === 9);
      let lo = 127, hi = 0, sum = 0;
      for (const n of t.notes) { lo = Math.min(lo, n.m); hi = Math.max(hi, n.m); sum += n.m; }
      return { index: i, name: t.name || 'Track ' + (i + 1), count: t.notes.length, lo, hi, avg: t.notes.length ? sum / t.notes.length : 0, drums };
    }).filter((t) => t.count > 0);
  }

  /* a sensible first guess for the dialog: { trackIndex: 'R' | 'L' | 'split' | 'skip' } */
  function autoPlan(info) {
    const plan = {};
    const usable = info.filter((t) => !t.drums).sort((a, b) => b.avg - a.avg);
    info.forEach((t) => { plan[t.index] = 'skip'; });
    if (usable.length === 1) plan[usable[0].index] = 'split';
    else if (usable.length >= 2) {
      plan[usable[0].index] = 'R';
      plan[usable[usable.length - 1].index] = 'L';
    }
    return plan;
  }

  const r4 = (x) => Math.round(x * 10000) / 10000;

  /* → a song object ready for Pia.Store.addImported() */
  function build(parsed, plan, o) {
    o = o || {};
    const ppq = parsed.ppq;
    const raw = { R: [], L: [] };
    const pivot = o.pivot == null ? 60 : o.pivot;
    parsed.tracks.forEach((t, i) => {
      const how = plan[i] || 'skip';
      if (how === 'skip') return;
      const onlyDrums = t.channels.size > 0 && Array.from(t.channels).every((c) => c === 9);
      for (const n of t.notes) {
        if (n.ch === 9 && !onlyDrums) continue;
        const hand = how === 'split' ? (n.m >= pivot ? 'R' : 'L') : how;
        raw[hand].push({ t: n.tick / ppq, d: n.dur / ppq, m: n.m });
      }
    });
    const total = raw.R.length + raw.L.length;
    if (!total) throw new Error('No notes were found in the tracks you picked.');
    if (total > 9000) throw new Error('This piece has ' + total + ' notes. Please choose a shorter or simpler file (under 9,000 notes).');

    // quantise: sixteenths, or twelfths when the file is full of triplets
    const all = raw.R.concat(raw.L);
    let tri = 0;
    for (const n of all) {
      const e4 = Math.abs(n.t - Math.round(n.t * 4) / 4), e12 = Math.abs(n.t - Math.round(n.t * 12) / 12);
      if (e12 + 1e-6 < e4) tri++;
    }
    const grid = tri / all.length > 0.2 ? 1 / 12 : 1 / 4;
    const sig = parsed.sigs.length ? parsed.sigs[0] : { num: 4, den: 4 };
    const num = Math.max(1, Math.min(16, sig.num || 4)), den = [2, 4, 8, 16].indexOf(sig.den) >= 0 ? sig.den : 4;
    const mb = num * (4 / den);
    let minT = Infinity;
    for (const n of all) minT = Math.min(minT, Math.round(n.t / grid) * grid);
    const shift = Math.floor(minT / mb + 1e-6) * mb;

    const out = { R: [], L: [] };
    for (const h of ['R', 'L']) {
      const byPitch = {};
      for (const n of raw[h]) {
        const t = Math.max(0, Math.round((n.t - shift) / grid) * grid);
        const d = Math.max(grid, Math.round(n.d / grid) * grid);
        (byPitch[n.m] = byPitch[n.m] || []).push({ t, d, m: n.m });
      }
      for (const m in byPitch) {
        const a = byPitch[m].sort((x, y) => x.t - y.t);
        for (let i = 0; i < a.length; i++) {
          const nx = a[i + 1];
          if (nx && nx.t - a[i].t < 1e-6) { a.splice(i + 1, 1); i--; continue; } // the same note twice at once
          if (nx && a[i].t + a[i].d > nx.t) a[i].d = Math.max(grid, nx.t - a[i].t);
        }
        a.forEach((n) => out[h].push({ t: r4(n.t), d: r4(n.d), m: n.m }));
      }
      out[h].sort((x, y) => x.t - y.t || x.m - y.m);
    }
    if (Pia.assignFingers) { Pia.assignFingers(out.R, 'R'); Pia.assignFingers(out.L, 'L'); }

    const bpm = parsed.tempos.length ? Math.round(60e6 / parsed.tempos[0].us) : 120;
    let end = 0;
    for (const n of out.R.concat(out.L)) end = Math.max(end, n.t + n.d);
    const density = (out.R.length + out.L.length) / Math.max(1, end);
    const uid = Pia.fmt ? Pia.fmt.uid() : Math.random().toString(36).slice(2, 8);
    return {
      id: 'imp-' + uid,
      title: (o.title || 'Imported song').slice(0, 60),
      composer: 'Imported MIDI file',
      bpm: Math.max(30, Math.min(300, bpm)),
      ts: [num, den],
      pickup: 0,
      notes: out,
      imported: true,
      cat: 'mine',
      diff: density < 1.2 ? 1 : density < 2.4 ? 2 : 3,
      note: 'Imported from a MIDI file. Fingerings are suggestions.',
      added: Date.now(),
    };
  }

  function titleFromFile(name) {
    const t = String(name || 'Imported song').replace(/\.[a-z0-9]+$/i, '').replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Imported song';
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  Pia.MidiImport = { parse, describe, autoPlan, build, titleFromFile };
})(typeof window !== 'undefined' ? window : globalThis);
