/* Speech planner tests (pace, expressivity, voice choice). Run: node tests/speech.test.js */
const path = require('path');
['music.js', 'fingering.js', 'songs.js', 'util.js'].forEach((f) => { try { require(path.join(__dirname, '..', 'js', f)); } catch (e) { /* util needs DOM */ } });
globalThis.Pia.fmt = globalThis.Pia.fmt || { pick: (a) => a[0] };
require('../js/coach.js');
const Pia = globalThis.Pia;
const Sp = Pia.Coach.Speech;
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };
const spread = (ch) => Math.max(...ch.map((c) => c.pitch)) - Math.min(...ch.map((c) => c.pitch));
const TEXT = 'Nice work. Bar 2 needs the most work, so try it on its own in Wait Mode, hands apart. Ready for another go?';

// 1. level 1 is flat: one piece per sentence, no clause splitting, constant pitch for statements
{
  const c = Sp.plan(TEXT, 1, 1);
  ok(c.length === 3, 'flat: one piece per sentence (' + c.length + ')');
  ok(c.every((x) => x.pitch === 1), 'flat: pitch stays at 1: ' + c.map((x) => x.pitch));
  ok(c.every((x) => x.gap === 0), 'flat: no added pauses');
}

// 2. more expressivity means more movement in pitch and longer pauses
{
  const sp = [1, 2, 3, 4, 5].map((e) => spread(Sp.plan(TEXT, e, 1)));
  ok(sp.every((v, i) => i === 0 || v >= sp[i - 1] - 1e-9), 'pitch movement never shrinks as expressivity rises: ' + sp.map((v) => v.toFixed(3)));
  ok(sp[4] > 0.12 && sp[4] < 0.3, 'level 5 moves the pitch audibly but not wildly: ' + sp[4].toFixed(3));
  const gaps = [1, 2, 3, 4, 5].map((e) => Sp.plan(TEXT, e, 1).filter((x) => x.gap > 0).reduce((a, x) => a + x.gap, 0));
  ok(gaps.every((v, i) => i === 0 || v >= gaps[i - 1]), 'total pause time rises with expressivity: ' + gaps);
  const LONG = 'First, play the right hand, then the left hand, and finally both together, very slowly.';
  const n = [1, 2, 3, 4, 5].map((e) => Sp.plan(LONG, e, 1).length);
  ok(n[0] === 1 && n[1] === 1 && n[2] === 2 && n[3] === 3 && n[4] === 3, 'a long sentence is left whole when flat or calm, broken once at natural, at every comma when expressive: ' + n);
}

// 3. questions rise, statements settle
{
  const c = Sp.plan('Did you hear that? Yes, I did.', 5, 1);
  const q = c.find((x) => /hear/.test(x.text)), a = c.find((x) => /did\./.test(x.text));
  ok(q.pitch > a.pitch, 'a question is higher than a statement: ' + q.pitch + ' vs ' + a.pitch);
  const x = Sp.plan('Great job!', 5, 1)[0];
  ok(x.pitch > 1, 'an exclamation lifts the pitch');
}

// 4. pace maps to rate and survives clause splitting
{
  const slow = Sp.plan(TEXT, 3, Sp.RATES[0]), fast = Sp.plan(TEXT, 3, Sp.RATES[4]);
  ok(slow.every((x) => x.rate < 0.9) && fast.every((x) => x.rate > 1.1), 'pace sets the rate: ' + slow[0].rate + ' / ' + fast[0].rate);
  ok(Sp.RATES.length === 5 && Sp.PACE.length === 5 && Sp.EXPR.length === 5, 'five steps each, like Siri');
  ok(Sp.RATES.every((v, i) => i === 0 || v > Sp.RATES[i - 1]), 'rates increase');
}

// 5. text clean-up for speech
{
  const t = Sp.plan('Right hand, bars 1\u20134. Score: 92% (up from 7.5).', 3, 1).map((x) => x.text).join(' ');
  ok(/bars 1 to 4/.test(t), 'a bar range is read as "1 to 4": ' + t);
  ok(Sp.plan('Version 7.5 is out. Next.', 3, 1).length === 2, 'a decimal point is not a sentence end');
  ok(Sp.plan('One paragraph.\n\nAnother paragraph.', 3, 1)[0].gap > Sp.plan('One paragraph. Another paragraph.', 3, 1)[0].gap, 'a paragraph break pauses longer than a sentence break');
  ok(Sp.plan('', 3, 1).length === 0 && Sp.plan('   ', 3, 1).length === 0, 'empty text gives nothing to say');
  ok(!/[*_#`]/.test(Sp.plan('**Bold** and `code` # head', 3, 1).map((x) => x.text).join('')), 'markdown marks are not read out');
}

// 6. voice list: English only, no novelty voices, best first
{
  const voices = [
    { name: 'Albert', lang: 'en-US', voiceURI: 'albert', localService: true },
    { name: 'Samantha', lang: 'en-US', voiceURI: 'sam', localService: true },
    { name: 'Daniel (Enhanced)', lang: 'en-GB', voiceURI: 'dan', localService: true },
    { name: 'Thomas', lang: 'fr-FR', voiceURI: 'tho', localService: true },
    { name: 'Fred', lang: 'en-US', voiceURI: 'fred', localService: true },
    { name: 'Bad News', lang: 'en-US', voiceURI: 'bn', localService: true },
  ];
  globalThis.speechSynthesis = { getVoices: () => voices };
  globalThis.SpeechSynthesisUtterance = function () {};
  Sp.ok = true;
  const list = Sp.voices().map((v) => v.name);
  ok(!list.includes('Albert') && !list.includes('Bad News'), 'novelty voices are hidden: ' + list);
  ok(!list.includes('Thomas'), 'other languages are hidden');
  ok(list[0] === 'Daniel (Enhanced)' || list[0] === 'Samantha', 'a rich or well-known voice comes first: ' + list[0]);
  ok(list[list.length - 1] === 'Fred', 'an older robotic voice goes last');
  ok(Sp.pick('sam').name === 'Samantha', 'a stored voice is found by id');
  ok(Sp.pick('gone').name === list[0], 'a missing voice falls back to the best one');
  ok(Sp.pick('') && Sp.pick('').name === list[0], 'automatic picks the best one');
}

// 7. an iPhone-like speech engine: ignores speak() outside a finished tap, and a voice that never starts
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let inGesture = false, unlockedByPhone = false, started = [], dropped = 0, cur = null;
  const voices = [
    { name: 'Zoe (Premium)', lang: 'en-US', voiceURI: 'zoe', localService: true },
    { name: 'Samantha', lang: 'en-US', voiceURI: 'sam', localService: true },
  ];
  const syn = {
    speaking: false, pending: false,
    getVoices: () => voices,
    speak(u) {
      if (!unlockedByPhone) { if (!inGesture) { dropped++; return; } unlockedByPhone = true; }
      cur = u;
      if (u.voice && u.voice.name === 'Zoe (Premium)') return; // never starts
      setTimeout(() => { if (cur !== u) return; started.push({ text: u.text, volume: u.volume, voice: u.voice && u.voice.name }); u.onstart && u.onstart({}); setTimeout(() => { if (cur === u) { cur = null; u.onend && u.onend({}); } }, 20); }, 5);
    },
    cancel() { const u = cur; cur = null; if (u && u.onerror) u.onerror({ error: 'interrupted' }); },
  };
  globalThis.speechSynthesis = syn;
  globalThis.SpeechSynthesisUtterance = function (t) { this.text = t; this.volume = 1; this.rate = 1; this.pitch = 1; this.voice = null; };
  Sp.ok = true; Sp.unlocked = false;
  Sp.settings = () => ({ id: '', pace: 3, expr: 1, on: true });

  Sp.unlock();                       // a first touch, not a finished tap: the phone ignores it
  await sleep(450);
  ok(!Sp.unlocked && dropped === 1, 'a first touch does not unlock speech (and is not counted as done)');
  inGesture = true; Sp.unlock(); inGesture = false; // a finished tap
  await sleep(60);
  ok(Sp.unlocked, 'a finished tap unlocks speech');
  ok(started.length === 1 && started[0].volume === 0, 'the unlock word is spoken silently (volume 0)');

  started = [];
  Sp.say('Nice work.', { force: true });   // from a timer, not a tap
  await sleep(2100);
  ok(started.length === 1 && started[0].voice === null, 'a voice that never starts falls back to the default voice');
  ok(Sp._bad.zoe === true, 'a voice that never started is not tried again');
  started = [];
  Sp.say('Again please.', { force: true });
  await sleep(300);
  ok(started.length === 1 && started[0].voice === null, 'the next line goes straight to the default voice');
  Sp.stop();
})().then(() => {
  console.log(fails ? '\n' + fails + ' speech test(s) failed' : '\nAll speech tests passed');
  process.exit(fails ? 1 : 0);
});
