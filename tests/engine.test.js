// Node tests for the practice engine with a fake clock.  Run:  node tests/engine.test.js
const path = require('path');
const root = path.join(__dirname, '..', 'js');
['music.js', 'fingering.js', 'songs.js', 'engine.js'].forEach((f) => require(path.join(root, f)));
const Pia = globalThis.Pia;
const { Songs: S, PracticeEngine: Engine } = Pia;

let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.log('  FAIL: ' + msg); } };
const approx = (a, b, tol) => Math.abs(a - b) <= tol;

function stubAudio() {
  const a = { plays: [], clicks: [], t: 0, time() { return this.t; }, play(m, d, when) { this.plays.push({ m, d, when }); }, click(acc, when) { this.clicks.push({ acc, when }); }, cancelScheduled() {} };
  return a;
}
function make(id, levels, opts) {
  const song = S.get(id);
  const arr = S.arrangement(song, levels || { R: 'easy', L: 'easy' });
  const audio = stubAudio();
  const events = [];
  const eng = new Engine(Object.assign({ song, arr, audio, onEvent: (t, d) => events.push([t, d]) }, opts));
  return { eng, audio, events, song, arr };
}

/* play every right-hand note at its time (+offset seconds), at 60fps */
function run(eng, { jitter = () => 0, skip = () => false, wrongAt = [], until = 120 } = {}) {
  let now = 1000;
  eng.start(now);
  const bd = () => eng.beatDur();
  const presses = [];
  const queue = eng.play.map((n, i) => ({ at: null, n, i }));
  let guard = 0;
  while (eng.status !== 'done' && guard++ < until * 60) {
    now += 1000 / 60;
    eng.update(now);
    if (eng.status === 'running' || eng.status === 'waiting') {
      // timed presses
      for (const q of queue) {
        if (q.done || skip(q.i)) continue;
        const dueBeat = q.n.t + jitter(q.i) / bd();
        if (eng.o.wait) {
          // in wait mode press as soon as it is waiting for this step
          if (eng.status === 'waiting' && eng.steps[eng.stepIdx] && eng.steps[eng.stepIdx].notes.includes(q.n)) { q.done = true; presses.push(eng.noteOn(q.n.m, now)); }
        } else if (eng.beat >= dueBeat) { q.done = true; presses.push(eng.noteOn(q.n.m, now)); }
      }
      for (const w of wrongAt) if (!w.done && eng.beat >= w.beat) { w.done = true; presses.push(eng.noteOn(w.midi, now)); }
    }
  }
  return { presses, now, guard };
}

console.log('1. Perfect run, rhythm mode, Twinkle right hand');
{
  const { eng, events } = make('twinkle', null, { hands: 'right', countIn: true, backing: true });
  const r = run(eng);
  ok(eng.status === 'done', 'finished (status ' + eng.status + ')');
  const s = eng.result;
  console.log('  total', s.total, 'hits', s.hits, 'perfect', s.perfect, 'acc', s.accuracy.toFixed(1), 'rhythm', s.rhythm.toFixed(1), 'overall', s.overall.toFixed(1), 'stars', s.stars);
  ok(s.total === 42 && s.hits === 42, 'all notes hit');
  ok(s.accuracy > 99 && s.stars === 3, 'perfect score');
  ok(events.some((e) => e[0] === 'done'), 'done event');
}

console.log('2. Backing hand and metronome are scheduled');
{
  const { eng, audio } = make('twinkle', { R: 'easy', L: 'medium' }, { hands: 'right', metronome: true });
  run(eng);
  const lh = eng.back.length;
  ok(audio.plays.length === lh, `backing notes played ${audio.plays.length} of ${lh}`);
  ok(audio.clicks.length > 12 * 4, 'metronome clicks ' + audio.clicks.length);
  ok(audio.clicks.filter((c) => c.acc).length >= 12, 'accented downbeats');
}

console.log('3. Sloppy timing lowers the rhythm score, misses are counted');
{
  const { eng } = make('mary', null, { hands: 'right', backing: false });
  let k = 0;
  run(eng, { jitter: (i) => (i % 2 ? 0.12 : -0.1), skip: (i) => Pia.measureOf(eng.play[i].t, 0, 4) === 3 });
  const s = eng.result;
  console.log('  hits', s.hits + '/' + s.total, 'good', s.good, 'ok', s.ok, 'perfect', s.perfect, 'miss', s.miss, 'rhythm', s.rhythm.toFixed(0), 'overall', s.overall.toFixed(0), 'stars', s.stars);
  ok(s.miss > 0 && s.hits < s.total, 'some misses');
  ok(s.rhythm < 90, 'rhythm reflects timing');
  ok(s.overall < s.accuracy + 0.01, 'overall never exceeds accuracy');
  ok(s.weak.length === 1 && s.weak[0] === 3, 'bar 3 flagged weak: ' + s.weak);
}

console.log('4. Wrong notes reduce accuracy');
{
  const { eng } = make('mary', null, { hands: 'right', backing: false });
  run(eng, { wrongAt: [{ beat: 3, midi: 61 }, { beat: 6, midi: 61 }, { beat: 9, midi: 70 }] });
  const s = eng.result;
  ok(s.wrong === 3, 'wrong count ' + s.wrong);
  ok(s.accuracy < 100 && s.accuracy > 85, 'accuracy ' + s.accuracy.toFixed(1));
}

console.log('5. Wait mode halts the clock until the right key');
{
  const { eng, events } = make('twinkle', null, { hands: 'right', wait: true, countIn: false, backing: false });
  let now = 5000;
  eng.start(now);
  // run 3 seconds without pressing anything: should be stuck at the first step (beat 0) — wait, first step is at beat 0
  for (let i = 0; i < 180; i++) { now += 1000 / 60; eng.update(now); }
  ok(eng.status === 'waiting', 'waiting at first note (status ' + eng.status + ')');
  ok(approx(eng.beat, 0, 1e-6), 'beat frozen at 0, is ' + eng.beat);
  // wrong key
  let r = eng.noteOn(61, now);
  ok(r.kind === 'wrong', 'wrong key flagged');
  r = eng.noteOn(60, now);
  ok(r.kind === 'hit' && r.first === false, 'hit but not first try');
  ok(eng.status === 'running', 'running again');
  // next note (C4 at beat 1): clock should run ~ 1 beat then wait
  for (let i = 0; i < 400; i++) { now += 1000 / 60; eng.update(now); }
  ok(eng.status === 'waiting' && approx(eng.beat, 1, 1e-6), 'waiting at beat 1: ' + eng.status + ' ' + eng.beat);
  r = eng.noteOn(60, now);
  ok(r.kind === 'hit' && r.first === true, 'second note first try');
  // early press within lead window is accepted without pausing
  for (let i = 0; i < 30; i++) { now += 1000 / 60; eng.update(now); }   // 0.5 s ≈ 0.77 beat at 92bpm
  const next = eng.steps[eng.stepIdx];
  r = eng.noteOn(next.notes[0].m, now);
  ok(['hit', 'early'].includes(r.kind), 'early press handled: ' + r.kind);
}

console.log('6. Wait mode full run + stats');
{
  const { eng } = make('twinkle', null, { hands: 'right', wait: true, backing: false });
  const r = run(eng);
  const s = eng.result;
  ok(eng.status === 'done', 'finished in wait mode');
  ok(s.accuracy > 99 && s.rhythm === null, 'wait stats: acc ' + s.accuracy + ' rhythm ' + s.rhythm);
}

console.log('7. Both hands in wait mode: chords need all notes');
{
  const { eng } = make('twinkle', { R: 'easy', L: 'hard' }, { hands: 'both', wait: true, countIn: false });
  let now = 100;
  eng.start(now);
  for (let i = 0; i < 5; i++) { now += 16; eng.update(now); }
  const step = eng.steps[eng.stepIdx];
  ok(step.notes.length === 2, 'first step has both hands (' + step.notes.length + ')');
  let r = eng.noteOn(step.notes[0].m, now);
  ok(r.kind === 'hit' && eng.status === 'waiting', 'one of two notes keeps waiting');
  r = eng.noteOn(step.notes[1].m, now);
  ok(eng.status === 'running', 'both notes released the clock');
}

console.log('8. Looping a range repeats and records passes');
{
  const { eng, events } = make('mary', null, { hands: 'right', backing: false, loop: true, range: { from: 4, to: 8 }, countIn: false });
  let now = 0;
  eng.start(now);
  let loops = 0;
  for (let i = 0; i < 60 * 10 && loops < 3; i++) {
    now += 1000 / 60;
    eng.update(now);
    for (const n of eng.play) if (n.state === 'pending' && eng.beat >= n.t && eng.status === 'running') eng.noteOn(n.m, now);
    loops = events.filter((e) => e[0] === 'loop').length;
  }
  ok(loops >= 3, 'looped ' + loops + ' times');
  ok(eng.play.every((n) => n.t >= 4 && n.t < 8), 'only notes of the loop are in play');
  ok(eng.passes.length >= 3 && eng.passes.every((p) => p.hits === p.total), 'every pass fully hit');
}

console.log('9. Speed change keeps position; pause/resume');
{
  const { eng } = make('twinkle', null, { hands: 'right', backing: false, countIn: false });
  let now = 0;
  eng.start(now);
  for (let i = 0; i < 120; i++) { now += 1000 / 60; eng.update(now); }
  const b1 = eng.beat;
  eng.setSpeed(0.5, now);
  for (let i = 0; i < 60; i++) { now += 1000 / 60; eng.update(now); }
  const gained = eng.beat - b1;
  ok(approx(gained, 1 * 92 * 0.5 / 60, 0.05), 'half speed advances ' + gained.toFixed(2) + ' beats in 1 s');
  eng.pause(now);
  const bp = eng.beat;
  for (let i = 0; i < 60; i++) { now += 1000 / 60; eng.update(now); }
  ok(eng.beat === bp, 'paused clock is frozen');
  eng.resume(now);
  for (let i = 0; i < 30; i++) { now += 1000 / 60; eng.update(now); }
  ok(eng.beat > bp, 'resumed');
}

console.log('10. Octave-forgiving matching (microphone mode)');
{
  const { eng } = make('mary', null, { hands: 'right', backing: false, wait: true, forgiving: true, countIn: false });
  let now = 0;
  eng.start(now);
  now += 20; eng.update(now);
  const m = eng.steps[0].notes[0].m;
  const r = eng.noteOn(m + 12, now);
  ok(r.kind === 'hit', 'an octave higher counts');
}

console.log('11. Pickup songs count in correctly');
{
  const { eng, audio } = make('birthday', null, { hands: 'right', countIn: true, backing: false });
  const bd = eng.beatDur();
  let now = 0;
  eng.start(now);
  ok(approx(eng.beat, -3, 1e-9), 'count-in starts one bar (3 beats) before the pickup: ' + eng.beat);
  for (let i = 0; i < 60 * 4; i++) { now += 1000 / 60; eng.update(now); }
  ok(audio.clicks.length >= 3, 'count-in clicks: ' + audio.clicks.length);
}

console.log('12. expecting(): which exact notes the microphone should be listening for');
{
  // nothing is expected before the song starts or after it ends
  const { eng } = make('twinkle', null, { hands: 'right', countIn: false, backing: false, wait: true });
  ok(eng.expecting().size === 0, 'idle: nothing expected');
  let now = 1000;
  eng.start(now); now += 20; eng.update(now);
  // Wait Mode: exactly the pending notes of the current step
  const ex = eng.expecting();
  ok(ex.size === 1 && ex.has(eng.steps[0].notes[0].m), 'wait mode: the first note only (' + [...ex] + ')');
  eng.noteOn(eng.steps[0].notes[0].m, now); now += 20; eng.update(now);
  const ex2 = eng.expecting();
  ok(ex2.size === 1 && ex2.has(eng.steps[1].notes[0].m), 'wait mode: moves to the next note (' + [...ex2] + ')');
  // a chord step: every pending note, and only until each is hit
  const c = make('twinkle', null, { hands: 'both', countIn: false, backing: false, wait: true });
  c.eng.start(1000); c.eng.update(1020);
  const step = c.eng.steps[0];
  const want = step.notes.map((n) => n.m).sort((a, b) => a - b);
  const got = [...c.eng.expecting()].sort((a, b) => a - b);
  ok(JSON.stringify(got) === JSON.stringify(want) && want.length >= 2, 'wait mode, both hands: all notes of the step (' + got + ' vs ' + want + ')');
  c.eng.noteOn(want[0], 1040);
  ok(!c.eng.expecting().has(want[0]) && c.eng.expecting().size === want.length - 1, 'a note that was hit is no longer expected');
}
{
  // timed mode: notes whose window is open now
  const { eng } = make('twinkle', null, { hands: 'right', countIn: false, backing: false, wait: false });
  let now = 0;
  eng.start(now);
  const bd = eng.beatDur();
  const at = (beat) => { now = beat * bd * 1000; eng.update(now); return eng.expecting(); };
  const first = eng.play[0], second = eng.play[1];
  ok(at(0).has(first.m), 'timed: the first note is expected on its beat');
  const early = at(second.t - 0.45 / bd);        // 0.45 s before the second note, inside the early window (0.28 s + 0.2 s)
  ok(early.has(second.m), 'timed: a note is expected shortly before its beat');
  const far = at(second.t - 2);
  ok(!far.has(second.m) || second.m === first.m, 'timed: not expected two beats early');
  let guard = 0;
  while (eng.status !== 'done' && guard++ < 4000) { now += 1000 / 60; eng.update(now); }
  ok(eng.expecting().size === 0, 'finished: nothing expected');
}

console.log(fails ? `\n${fails} FAILURES` : '\nAll engine tests passed');
process.exit(fails ? 1 : 0);
