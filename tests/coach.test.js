/* Lesson planner + Q&A tests. Run: node tests/coach.test.js */
const path = require('path');
['music.js', 'fingering.js', 'songs.js', 'util.js'].forEach((f) => { try { require(path.join(__dirname, '..', 'js', f)); } catch (e) { /* util needs DOM */ } });
globalThis.Pia.fmt = globalThis.Pia.fmt || { pick: (a) => a[0] };
require('../js/coach.js');
const Pia = globalThis.Pia;
const { Lesson, recap, localAnswer } = Pia.Coach;
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };
const stat = (overall, extra) => Object.assign({ overall, accuracy: overall, rhythm: overall, wait: false, weak: [], wrong: 0, stars: overall >= 90 ? 3 : 2, meanErr: 0 }, extra);
const arrOf = (id, lv) => Pia.Songs.arrangement(Pia.Songs.get(id), lv || { R: 'easy', L: 'easy' });

// 1. the plan for Twinkle (12 bars): three 4-bar chunks, both hands, easy left hand
{
  const L = new Lesson(arrOf('twinkle'), { hands: 'both', levels: { R: 'easy', L: 'easy' } });
  const t = L.steps.map((s) => s.kind[0] + s.hands[0] + s.from + '-' + s.to);
  ok(L.steps[0].title.startsWith('Right hand, bars 1–4') && L.steps[0].kind === 'wait', 'starts with the right hand in Wait Mode: ' + L.steps[0].title);
  ok(t.slice(0, 3).join() === 'wr1-4,wb1-4,rb1-4', 'chunk 1 = RH wait, both wait, both in time (easy left hand has no solo step): ' + t.slice(0, 3));
  ok(L.steps[L.steps.length - 1].final && L.steps[L.steps.length - 1].speed === 1, 'ends with a full-speed run');
  const r = L.range(L.steps[0]);
  ok(r.from === 0 && r.to === 16, 'bars 1–4 of 4/4 = beats 0–16');
  const r2 = L.range(L.steps.find((s) => s.from === 5));
  ok(r2.from === 16 && r2.to === 32, 'bars 5–8 = beats 16–32');
  const eo = L.engineOpts(L.steps[0]);
  ok(eo.wait && eo.hands === 'right' && eo.backing && !eo.countIn, 'Wait step: right hand, app plays the left, no count-in');
  const eo2 = L.engineOpts(L.steps[2]);
  ok(!eo2.wait && eo2.countIn && eo2.hands === 'both', 'rhythm step has a count-in');
}

// 2. a medium left hand gets its own step; a pickup song starts the first range at beat 0
{
  const L = new Lesson(arrOf('ode', { R: 'medium', L: 'medium' }), { hands: 'both', levels: { R: 'medium', L: 'medium' } });
  ok(L.steps[1].hands === 'left', 'medium left hand: a left-hand-only step follows');
  const B = new Lesson(arrOf('birthday'), { hands: 'both', levels: { R: 'easy', L: 'easy' } });
  ok(B.range(B.steps[0]).from === 0, 'pickup bar is inside bars 1…');
  ok(B.bars === 8, 'Birthday has 8 full bars after the pickup (got ' + B.bars + ')');
}

// 3. perfect player: skips the redundant "both slowly" step, finishes, no stalls
{
  const L = new Lesson(arrOf('twinkle'), { hands: 'both', levels: { R: 'easy', L: 'easy' } });
  const before = L.steps.length;
  let n = 0, last;
  while (L.current() && n++ < 100) last = L.report(stat(98));
  ok(last.done && n < before, 'perfect run ends early: ' + n + ' passes of ' + before + ' planned');
}

// 4. a struggling player: every pass fails. The lesson must still end, and name weak bars
{
  const L = new Lesson(arrOf('ode'), { hands: 'both', levels: { R: 'easy', L: 'easy' } });
  let n = 0, msgs = new Set(), sawSplit = false, sawSlow = false, sawLater = false;
  while (L.current() && n++ < 400) {
    const r = L.report(stat(30, { weak: [2, 3, 6] }));
    msgs.add(r.message);
    sawSplit = sawSplit || r.tone === 'split'; sawSlow = sawSlow || r.tone === 'slow'; sawLater = sawLater || r.tone === 'later';
  }
  ok(n < 400, 'always-failing lesson terminates (' + n + ' attempts)');
  ok(sawSlow && sawSplit && sawLater, 'it slowed down, split the chunk and parked the bars');
}

// 5. first try fails, then it goes well: it retries slower, then moves on
{
  const L = new Lesson(arrOf('twinkle'), { hands: 'right', levels: { R: 'easy', L: 'easy' } });
  const s0 = L.current();
  const sp0 = s0.speed;
  let r = L.report(stat(40));
  ok(L.current().id === s0.id && L.current().speed < sp0, 'fail #1: same step again, slower (' + sp0 + ' → ' + L.current().speed + ')');
  r = L.report(stat(90));
  ok(L.current().id !== s0.id && r.pass, 'then a pass moves on');
}

// 6. second miss on a four-bar chunk splits it into two halves; on a 2-bar both-hands chunk, splits hands
{
  const L = new Lesson(arrOf('twinkle'), { hands: 'both', levels: { R: 'easy', L: 'easy' } });
  L.report(stat(40)); const r = L.report(stat(40));
  const c = L.current();
  ok(r.tone === 'split' && c.to - c.from + 1 === 2 && c.from === 1, 'second miss: 4 bars → the first 2 bars (' + c.title + ')');
}

// 7. mastered: one full run; if it fails, only the weak chunks come back
{
  const L = new Lesson(arrOf('ode'), { hands: 'both', levels: { R: 'easy', L: 'easy' }, mastered: true });
  ok(L.steps.length === 1 && L.steps[0].final, 'mastered song starts with just a full run');
  const r = L.report(stat(55, { weak: [6, 7] }));
  const kinds = L.steps.map((s) => s.from + '-' + s.to + (s.final ? 'F' : ''));
  ok(r.tone === 'split' && kinds.some((k) => k.startsWith('5-')) && kinds[kinds.length - 1].endsWith('F') && !kinds.some((k) => k.startsWith('9-')), 'weak chunk 5–8 + final run, other chunks skipped (' + kinds.join(' ') + ')');
}

// 8. recap wording
{
  const r = recap(stat(95, { meanErr: 0.06 }));
  ok(/late/.test(r.lines.join(' ')) && /excellent|Beautifully|Clean/.test(r.headline), 'recap mentions late timing for a positive mean error');
  const w = recap(stat(60, { weak: [4, 9] }));
  ok(/Bars 4, 9/.test(w.lines.join(' ')), 'recap names weak bars');
}

// 9. questions
{
  ok(/two big beats/.test(localAnswer('How do I count 6/8?')), '6/8 question answered');
  ok(/thumb/.test(localAnswer('What fingering for a C major scale?')), 'scale fingering answered');
  ok(/bench|straight/.test(localAnswer('how should I sit at the piano')), 'posture answered');
  ok(/Chrome and Edge|USB/.test(localAnswer('how do I connect my midi keyboard')), 'MIDI answered');
  ok(/loop|Loop/.test(localAnswer('how to practice a hard bar with a loop')), 'hard bar / loop answered');
  ok(/Microphone check/.test(localAnswer('how do I use the microphone to play my piano')), 'microphone question points to the Microphone check');
  ok(/Pace and Expressivity/.test(localAnswer('can I change your voice')), 'voice question answered');
  ok(/Pace and Expressivity/.test(localAnswer('how do I change the pace like siri')), 'pace question answered');
  ok(/on by default/.test(localAnswer('what is wait mode')), 'Wait Mode is described as on by default');
  ok(/don't have a ready answer/.test(localAnswer('quantum chromodynamics')), 'unknown topic → honest fallback');
}

console.log(fails ? '\n' + fails + ' coach test(s) failed' : '\nAll coach tests passed');
process.exit(fails ? 1 : 0);
