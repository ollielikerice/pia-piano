// Node tests for the pure music modules.  Run:  node tests/music.test.js
const path = require('path');
const root = path.join(__dirname, '..', 'js');
require(path.join(root, 'music.js'));
require(path.join(root, 'fingering.js'));
require(path.join(root, 'songs.js'));
const { Music: M, Songs: S } = globalThis.Pia;

let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.log('  FAIL: ' + msg); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;

console.log('Bar lengths');
for (const s of S.all()) {
  const meta = M.songMeta(s);
  const tune = M.parseTune(s.tune);
  const bars = tune.bars.slice();
  // bars[] holds the end time of each | group
  let prev = 0;
  const lens = bars.map((b) => { const l = b - prev; prev = b; return l; });
  if (tune.end - prev > 1e-6) lens.push(tune.end - prev);
  let first = true;
  lens.forEach((l, i) => {
    if (i === 0 && meta.pickup) { ok(near(l, meta.pickup), `${s.id}: pickup ${l} != ${meta.pickup}`); return; }
    ok(near(l, meta.mb), `${s.id}: bar ${i + (meta.pickup ? 0 : 1)} has ${l} beats, expected ${meta.mb}`);
  });
  const chordBars = s.chords.split('|').length;
  const melBars = lens.length - (meta.pickup ? 1 : 0);
  ok(chordBars === melBars, `${s.id}: ${chordBars} chord bars vs ${melBars} melody bars`);
  const tl = M.chordTimeline(s.chords, meta.pickup, meta.mb);
  ok(tl.length > 0, `${s.id}: chord timeline empty`);
  console.log(`  ${s.id.padEnd(9)} ${melBars} bars, ${tune.notes.length} notes`);
}

console.log('Arrangements at every level');
for (const s of S.all()) {
  for (const r of ['easy', 'medium', 'hard']) for (const l of ['easy', 'medium', 'hard']) {
    const a = S.arrangement(s, { R: r, L: l });
    ok(a.R.length > 0 && a.L.length > 0, `${s.id} ${r}/${l}: empty hand`);
    ok(a.lo >= 36 && a.hi <= 96, `${s.id} ${r}/${l}: range ${a.lo}-${a.hi}`);
    for (const n of a.R.concat(a.L)) ok(n.d > 0 && n.t >= 0 && Number.isFinite(n.m), `${s.id}: bad note ${JSON.stringify(n)}`);
    // the bass should end with (or before) the melody
    const lend = Math.max(...a.L.map((n) => n.t + n.d));
    const rend = Math.max(...a.R.map((n) => n.t + n.d));
    ok(lend <= rend + 1e-6, `${s.id} ${r}/${l}: bass runs past the melody`);
  }
}
const t = S.arrangement(S.get('twinkle'), { R: 'easy', L: 'hard' });
console.log('  twinkle hard LH first bar:', t.L.filter((n) => n.t < 4).map((n) => M.noteName(n.m) + '@' + n.t).join(' '));
const c = S.arrangement(S.get('canon'), { R: 'hard', L: 'medium' });
console.log('  canon hard RH first chord:', c.R.filter((n) => n.t === 0).map((n) => M.noteName(n.m)).join(' '));
const b = S.arrangement(S.get('rowboat'), { R: 'easy', L: 'hard' });
console.log('  rowboat hard LH bar 1:', b.L.filter((n) => n.t < 3).map((n) => M.noteName(n.m)).join(' '));

console.log('Fingering');
const scale = (hand, ms) => { const ns = ms.map((m, i) => ({ t: i, d: 1, m })); Pia.assignFingers(ns, hand); return ns.map((n) => n.f).join(''); };
const cMaj = [60, 62, 64, 65, 67, 69, 71, 72];
const rs = scale('R', cMaj);
const ls = scale('L', cMaj.map((m) => m - 12));
console.log('  RH C major up :', rs, '(expect 12312345)');
console.log('  LH C major up :', ls, '(expect 54321321)');
ok(rs === '12312345', 'RH scale fingering ' + rs);
ok(ls === '54321321', 'LH scale fingering ' + ls);
const rsd = scale('R', cMaj.slice().reverse());
console.log('  RH C major down:', rsd, '(expect 54321321)');
ok(rsd === '54321321', 'RH descending ' + rsd);
const five = scale('R', [60, 62, 64, 65, 67]);
ok(five === '12345', 'five-finger position ' + five);
const tw = S.arrangement(S.get('twinkle'), { R: 'easy', L: 'easy' });
console.log('  twinkle RH:', tw.R.map((n) => n.f).join(''));
const mary = S.arrangement(S.get('mary'), { R: 'easy', L: 'easy' });
console.log('  mary RH   :', mary.R.map((n) => n.f).join(''), ' LH:', mary.L.map((n) => n.f).join(''));
const od = S.arrangement(S.get('ode'), { R: 'easy', L: 'medium' });
console.log('  ode RH    :', od.R.map((n) => n.f).join(''));

console.log(fails ? `\n${fails} FAILURES` : '\nAll music tests passed');
process.exit(fails ? 1 : 0);
