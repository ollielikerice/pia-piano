/* MIDI import tests. Run: node tests/midi.test.js */
const path = require('path');
['music.js', 'fingering.js', 'songs.js', 'midi-import.js'].forEach((f) => require(path.join(__dirname, '..', 'js', f)));
const Pia = globalThis.Pia;
const MI = Pia.MidiImport;
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };

/* ---- a tiny SMF writer (format 1) ---- */
function vlq(n) { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; }
function track(events) { // events: [{tick, bytes}]
  events.sort((a, b) => a.tick - b.tick);
  const out = [];
  let last = 0;
  for (const e of events) { out.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
  out.push(0, 0xff, 0x2f, 0);
  return [0x4d, 0x54, 0x72, 0x6b, (out.length >>> 24) & 255, (out.length >>> 16) & 255, (out.length >>> 8) & 255, out.length & 255, ...out];
}
function smf(tracks, ppq) {
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, tracks.length > 1 ? 1 : 0, 0, tracks.length, (ppq >> 8) & 255, ppq & 255];
  return new Uint8Array([...head, ...tracks.flat()]);
}
const note = (tick, dur, m, ch = 0, vel = 90) => [{ tick, bytes: [0x90 | ch, m, vel] }, { tick: tick + dur, bytes: [0x80 | ch, m, 0] }];
const tempo = (bpm) => { const us = Math.round(60e6 / bpm); return { tick: 0, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] }; };
const sig = (n, d) => ({ tick: 0, bytes: [0xff, 0x58, 4, n, Math.log2(d), 24, 8] });
const name = (s) => ({ tick: 0, bytes: [0xff, 0x03, s.length, ...Buffer.from(s)] });

// two hands on two tracks, 3/4, 90 bpm, ppq 480, starts after one empty bar
{
  const P = 480;
  const empty = 3 * P; // one empty 3/4 bar
  const rh = [name('Right'), tempo(90), sig(3, 4), ...[72, 74, 76].flatMap((m, i) => note(empty + i * P, P, m))];
  const lh = [name('Left'), ...note(empty, 3 * P, 48), ...note(empty + 3 * P, 3 * P, 55)];
  const data = smf([track(rh), track(lh)], P);
  const parsed = MI.parse(data);
  ok(parsed.tracks.length === 2 && parsed.ppq === 480, 'parses two tracks, ppq 480');
  ok(parsed.tracks[0].notes.length === 3 && parsed.tracks[1].notes.length === 2, 'note counts per track');
  const info = MI.describe(parsed);
  ok(info[0].name === 'Right' && info[0].lo === 72 && info[1].hi === 55, 'describe: names and ranges');
  const plan = MI.autoPlan(info);
  ok(plan[0] === 'R' && plan[1] === 'L', 'autoPlan puts the higher track in the right hand');
  const song = MI.build(parsed, plan, { title: 'Test piece' });
  ok(song.bpm === 90 && song.ts[0] === 3 && song.ts[1] === 4, 'tempo and time signature carried over');
  ok(song.notes.R.length === 3 && song.notes.R[0].t === 0 && song.notes.R[1].t === 1, 'empty first bar removed, beats in quarter notes');
  ok(song.notes.L[1].t === 3 && song.notes.L[1].d === 3, 'left hand durations in beats');
  ok(song.notes.R[0].f >= 1 && song.notes.R[0].f <= 5, 'fingering suggested');
  // it plays like any other song
  Pia.Songs.setImported([song]);
  const s = Pia.Songs.get(song.id);
  const arr = Pia.Songs.arrangement(s, { R: 'easy', L: 'easy' });
  ok(s.mb === 3 && arr.bars === 2 && arr.R.length === 3 && arr.R[0].h === 'R', 'registered as a song: 2 bars of 3/4');
}

// single track, both hands mixed: split at middle C; running status and a drum track are handled
{
  const P = 96;
  const ev = [tempo(120), { tick: 0, bytes: [0x90, 60, 80] }, { tick: 48, bytes: [60, 0] /* running status note-off via vel 0 */ }];
  // build with running status by hand: 90 3C 50 | delta 30 3C 00 | delta 00 40 50 ...
  const bytes = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0x90, 60, 80, 48, 60, 0, 0, 43, 80, 48, 43, 0, 0, 0xff, 0x2f, 0];
  const trk = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, bytes.length, ...bytes];
  const drums = track([...note(0, 24, 36, 9), ...note(48, 24, 38, 9)]);
  const parsed = MI.parse(smf([trk, drums], P));
  const info = MI.describe(parsed);
  ok(info.length === 2 && info[1].drums === true, 'drum track recognised');
  const plan = MI.autoPlan(info);
  ok(plan[0] === 'split' && plan[1] === 'skip', 'single melodic track → split by pitch, drums skipped');
  const song = MI.build(parsed, plan, { title: 'Split' });
  ok(song.notes.R.length === 1 && song.notes.R[0].m === 60 && song.notes.L.length === 1 && song.notes.L[0].m === 43, 'running status parsed; split at middle C');
  ok(song.notes.R[0].d === 0.5, 'duration 48 ticks at ppq 96 = half a beat');
}

// quantising: slightly loose playing lands on the sixteenth grid; same note overlapping is trimmed
{
  const P = 480;
  const jit = [0, 7, -9, 11].map((j, i) => note(i * P + j + 2 * P * 0, P - 20, 60 + i));
  const over = [...note(0, 2 * P, 70), ...note(P, P, 70)]; // same pitch re-struck before the first ended
  const data = smf([track([tempo(100), ...jit.flat(), ...over])], P);
  const song = MI.build(MI.parse(data), { 0: 'R' }, { title: 'Loose' });
  const ts = song.notes.R.filter((n) => n.m !== 70).map((n) => n.t);
  ok(ts.join() === '0,1,2,3', 'onsets snapped to the grid (' + ts.join() + ')');
  const a = song.notes.R.filter((n) => n.m === 70);
  ok(a.length === 2 && a[0].d === 1, 'overlapping same-pitch note trimmed to the next onset');
}

// bad files give readable errors
{
  let msg = '';
  try { MI.parse(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])); } catch (e) { msg = e.message; }
  ok(/does not look like a MIDI/.test(msg), 'non-MIDI file → friendly error');
  msg = '';
  try { MI.parse(smf([track([...note(0, 10, 60)])], 480).subarray(0, 24)); } catch (e) { msg = e.message; }
  ok(/cut off|damaged/.test(msg) || msg === '', 'truncated file does not hang');
  msg = '';
  try { MI.build(MI.parse(smf([track([...note(0, 10, 60)])], 480)), { 0: 'skip' }); } catch (e) { msg = e.message; }
  ok(/No notes/.test(msg), 'nothing selected → friendly error');
}

console.log(fails ? '\n' + fails + ' midi test(s) failed' : '\nAll midi tests passed');
process.exit(fails ? 1 : 0);
