/* Microphone detector tests with synthetic piano-like signals (stretched partials, a hammer thump, string beating,
   two-stage decay). Real piano recordings are scored separately; these keep the behaviour from regressing.
   Run: node tests/mic.test.js */
require('../js/music.js');
require('../js/mic.js');
const { createDetector, makeFFT } = globalThis.Pia.MicDSP;
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.error('FAIL:', msg); } else console.log('ok  :', msg); };

const SR = 44100, N = 4096, HOP = 882; // 20 ms
const freq = (m, cents) => 440 * Math.pow(2, (m - 69 + (cents || 0) / 100) / 12);

let seed = 20261221;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };

/* profile: how strong partial h is next to the first (a mellow middle register has a strong 2nd partial) */
const BRIGHT = [1, 0.6, 0.38, 0.22, 0.13, 0.08, 0.05, 0.03];
const MELLOW = [0.7, 1, 0.55, 0.3, 0.15, 0.08, 0.04, 0.02];

function render(events, seconds, opts) {
  opts = opts || {};
  const len = Math.floor(seconds * SR);
  const sig = new Float32Array(len);
  for (const ev of events) {
    const f0 = freq(ev.m, opts.cents), amp = ev.amp || 0.15, tau = ev.tau || 1.4;
    const prof = ev.prof || opts.prof || BRIGHT;
    const B = 0.0002 * Math.pow(2, Math.max(0, ev.m - 57) / 6);
    const i0 = Math.floor(ev.t * SR), dur = ev.dur || 2.0, i1 = Math.min(len, i0 + Math.floor(dur * SR));
    const parts = [];
    for (let h = 1; h <= prof.length; h++) {
      const f = f0 * h * Math.sqrt(1 + B * h * h);
      if (f > SR / 2 * 0.9) break;
      parts.push({ f, a: prof[h - 1] * (h === 1 && ev.weakFund ? 0.08 : 1), ph: h * 1.3, beat: 0.35 + 0.1 * h });
    }
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / SR;
      const env = Math.min(1, t / 0.004) * (0.6 * Math.exp(-t / (tau * 0.25)) + 0.4 * Math.exp(-t / tau)) * (t > dur - 0.06 ? (dur - t) / 0.06 : 1);
      let v = 0;
      for (const p of parts) v += p.a * (Math.sin(2 * Math.PI * p.f * t + p.ph) + 0.5 * Math.sin(2 * Math.PI * (p.f + p.beat) * t));
      // the hammer: a short broadband thump
      const th = t < 0.012 ? (1 - t / 0.012) * rnd() * 2 * 0.5 : 0;
      sig[i] += amp * (env * v / 1.5 + th);
    }
  }
  const noise = opts.noise == null ? 0.0008 : opts.noise;
  for (let i = 0; i < len; i++) sig[i] += noise * rnd() * 2;
  if (opts.hum) for (let i = 0; i < len; i++) for (let h = 1; h <= 6; h++) sig[i] += (opts.hum / h) * Math.sin(2 * Math.PI * 50 * h * i / SR);
  return sig;
}

/* feed the detector the way the browser does: the latest 4096 samples every ~20 ms; hops may be uneven */
function run(sig, lo, hi, o) {
  o = o || {};
  const det = createDetector({ sr: SR, N, lo, hi, sens: o.sens, tune: o.tune });
  const out = [], buf = new Float32Array(N), heard = [];
  let tms = 0;
  for (;;) {
    tms += o.jitter ? (rnd() < 0.7 ? 18 + 6 * (rnd() + 0.5) : 26 + 40 * (rnd() + 0.5)) : 20;
    const end = Math.round((tms / 1000) * SR);
    if (end > sig.length) break;
    if (end >= N) buf.set(sig.subarray(end - N, end)); else { buf.fill(0); buf.set(sig.subarray(0, end), N - end); }
    const exp = o.expecting ? o.expecting(tms) : null;
    const r = det.process(buf, tms, { expected: exp ? (m) => exp.has(m) : o.expected, alt: o.alt || null, mute: o.mute ? o.mute(tms) : false });
    r.onsets.forEach((x) => out.push({ m: x.m, now: tms, t: x.t, exp: x.exp }));
    heard.push({ t: tms, list: det.heard().map((x) => x.m) });
  }
  out.det = det; out.heard = heard;
  return out;
}
const names = (a) => a.map((x) => x.m).join(',');
// "the notes the song is asking for around now" (±0.4 s of a note's start)
const around = (events) => (ms) => new Set(events.filter((e) => ms / 1000 >= e.t - 0.4 && ms / 1000 <= e.t + 0.35).map((e) => e.m));

// 1. FFT sanity: a 1 kHz sine of amplitude 0.5 → peak ≈ 0.5 at the right bin
{
  const fft = makeFFT(N);
  const b = new Float32Array(N);
  for (let i = 0; i < N; i++) b[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / SR);
  const S = fft(b, new Float32Array(N / 2));
  let k = 0;
  for (let i = 1; i < N / 2; i++) if (S[i] > S[k]) k = i;
  ok(Math.abs(k * SR / N - 1000) < SR / N, 'fft puts a 1 kHz tone in the right bin');
  ok(Math.abs(S[k] - 0.5) < 0.06, 'fft peak magnitude is about the sine amplitude (' + S[k].toFixed(3) + ')');
}

// 2. one note with nothing expected (the mic check): exactly that note, near the true start
{
  const r = run(render([{ m: 60, t: 0.5 }], 2.4), 36, 96);
  ok(names(r) === '60', 'single C4 heard with no expectations → exactly C4 (got ' + names(r) + ')');
  ok(r.length === 1 && Math.abs(r[0].t - 500) < 70, 'its time is the attack, not the moment it was recognised (' + (r[0] ? Math.round(r[0].t - 500) : '-') + ' ms off; heard after ' + (r[0] ? Math.round(r[0].now - 500) : '-') + ' ms)');
}

// 3. notes across the keyboard, mellow and bright, each found at its exact pitch
{
  let good = 0, tot = 0;
  for (const prof of [BRIGHT, MELLOW]) for (const m of [43, 48, 55, 60, 64, 69, 72, 79]) {
    const r = run(render([{ m, t: 0.5, prof }], 2.2), 36, 96);
    tot++; if (names(r) === String(m)) good++; else console.log('     miss: m', m, prof === BRIGHT ? 'bright' : 'mellow', '→', names(r) || 'nothing');
  }
  ok(good >= tot - 1, 'single notes G2 to G5, two timbres, found at the exact pitch (' + good + ' of ' + tot + ')');
}

// 4. a melody with a repeated note: C D E C(again) G, the song expects each in turn
{
  const ev = [60, 62, 64, 60, 67].map((m, i) => ({ m, t: 0.5 + i * 0.7, dur: 0.65, tau: 0.5 }));
  const r = run(render(ev, 4.4), 43, 79, { expecting: around(ev) });
  ok(names(r) === '60,62,64,60,67', 'melody C D E C G detected in order (got ' + names(r) + ')');
  const blind = run(render(ev, 4.4), 43, 79);
  ok(names(blind) === '60,62,64,60,67', 'the same melody with no expectations (got ' + names(blind) + ')');
}

// 5. the next note is struck while the previous one is still ringing: no harmonic ghosts
{
  const ev = [{ m: 60, t: 0.5, tau: 2.5 }, { m: 67, t: 1.2, tau: 2.5 }, { m: 64, t: 1.9, tau: 2.5 }];
  const r = run(render(ev, 3.2), 43, 84, { expecting: around(ev) });
  ok(names(r) === '60,67,64', 'legato C G E with expectations (got ' + names(r) + ')');
  const rb = run(render(ev, 3.2), 43, 84);
  ok(names(rb) === '60,67,64', 'legato C G E with no expectations (got ' + names(rb) + ')');
}

// 6. room noise, mains hum, nothing played → no notes, even when the song is asking for some
{
  const quiet = run(render([], 4, { noise: 0.003 }), 43, 79);
  ok(quiet.length === 0, 'room noise alone → no notes (got ' + quiet.length + ')');
  const hum = run(render([], 4, { noise: 0.002, hum: 0.01 }), 43, 79, { expecting: () => new Set([55, 62, 67]) });
  ok(hum.length === 0, '50 Hz hum and its harmonics with notes expected → no notes (got ' + names(hum) + ')');
}

// 7. a low note with a weak fundamental (phone microphones lose the bottom octave) is found at its own pitch
{
  const ev = [{ m: 43, t: 0.5, weakFund: true }];
  const r = run(render(ev, 2.2), 43, 79, { expecting: around(ev) });
  ok(names(r) === '43', 'G2 with a weak fundamental found when the song expects it (got ' + names(r) + ')');
}

// 8. chords: found as exact notes
{
  const ev = [60, 64, 67].map((m) => ({ m, t: 0.5 }));
  const r = run(render(ev, 2.4), 43, 84, { expecting: around(ev) });
  ok(names(r.slice().sort((a, b) => a.m - b.m)) === '60,64,67', 'C major chord with expectations → C4 E4 G4 (got ' + names(r) + ')');
  const rb = run(render(ev, 2.4), 43, 84);
  const got = new Set(rb.map((x) => x.m));
  ok(got.has(60) && got.has(64) && got.has(67) && rb.length <= 4, 'C major chord with no expectations contains C4 E4 G4 (got ' + names(rb) + ')');
  const two = [{ m: 48, t: 0.5 }, { m: 64, t: 0.5 }, { m: 67, t: 0.5 }];
  const r2 = run(render(two, 2.4), 43, 84, { expecting: around(two) });
  ok(names(r2.slice().sort((a, b) => a.m - b.m)) === '48,64,67', 'two hands at once: C3 with E4 G4 (got ' + names(r2) + ')');
}

// 9. a wrong note is reported as what it is, not turned into the note that was expected
{
  const asked = [{ m: 60, t: 0.5 }];
  const r = run(render([{ m: 61, t: 0.5 }], 2.2), 43, 79, { expecting: around(asked) });
  ok(names(r) === '61', 'C#4 played while C4 is expected → reported as C#4 (got ' + names(r) + ')');
  const r2 = run(render([{ m: 72, t: 0.5 }], 2.2), 43, 79, { expecting: around(asked) });
  ok(names(r2) === '72', 'C5 played while C4 is expected → reported as C5, not C4 (got ' + names(r2) + ')');
}

// 10. a piano that is not at A = 440 (flat and sharp): found, and the tuning is learned
{
  const seq = [60, 64, 67, 72, 62, 65, 69, 71, 60, 67];
  const ev = seq.map((m, i) => ({ m, t: 0.5 + i * 0.8, dur: 0.75, tau: 0.8 }));
  for (const cents of [-30, 22]) {
    const sig = render(ev, 9.2, { cents });
    const r = run(sig, 43, 79, { expecting: around(ev) });
    ok(names(r) === seq.join(','), 'piano ' + Math.abs(cents) + ' cents ' + (cents < 0 ? 'flat' : 'sharp') + ': every note found (got ' + names(r) + ')');
    ok(Math.abs(r.det.tuning() - cents) <= 8, '  … and its tuning is learned (' + r.det.tuning() + ' cents, true ' + cents + ')');
  }
}

// 11. a busy phone: uneven gaps between analysis frames
{
  const ev = [60, 62, 64, 65, 67, 69].map((m, i) => ({ m, t: 0.5 + i * 0.6, dur: 0.55, tau: 0.5 }));
  const r = run(render(ev, 4.6), 43, 79, { expecting: around(ev), jitter: true });
  ok(names(r) === '60,62,64,65,67,69', 'uneven frame timing → same notes (got ' + names(r) + ')');
}

// 12. a quiet note needs sensitivity: the high setting hears it, the lowest one does not
{
  const sig = render([{ m: 69, t: 0.5, amp: 0.0009 }], 2.0, { noise: 0.00005 });
  const hi = run(sig, 43, 84, { sens: 1.0 }), lo = run(sig, 43, 84, { sens: 0.0 });
  ok(names(hi) === '69', 'a very quiet A4 is heard at the highest sensitivity (got ' + names(hi) + ')');
  ok(lo.length === 0, 'and ignored at the lowest sensitivity (got ' + names(lo) + ')');
  const loud = run(render([{ m: 69, t: 0.5 }], 2.0), 43, 84, { sens: 0.0 });
  ok(names(loud) === '69', 'a normal note is still heard at the lowest sensitivity (got ' + names(loud) + ')');
}

// 13. fast passage: eighth notes at 120 bpm (250 ms apart)
{
  const seq = [60, 62, 64, 65, 67, 65, 64, 62];
  const ev = seq.map((m, i) => ({ m, t: 0.5 + i * 0.25, dur: 0.24, tau: 0.4 }));
  const r = run(render(ev, 3.4), 43, 79, { expecting: around(ev) });
  ok(names(r) === seq.join(','), 'fast eighth-note run detected (got ' + names(r) + ')');
}

// 14. a sustained voice-like sound (a hum or a person talking nearby) is not played notes
{
  const len = 4 * SR, sig = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR, f0 = 150 + 8 * Math.sin(2 * Math.PI * 5 * t) + 20 * Math.sin(2 * Math.PI * 0.7 * t);
    let v = 0;
    for (let h = 1; h <= 14; h++) v += Math.sin(2 * Math.PI * f0 * h * t + h) * Math.exp(-Math.pow((h * f0 - (500 + 300 * Math.sin(t))) / 400, 2)) / h;
    sig[i] = 0.08 * v + 0.0008 * rnd();
  }
  const r = run(sig, 43, 79, { expecting: (ms) => new Set([[50, 54, 57, 62][Math.floor(ms / 500) % 4], 67]) });
  ok(r.length <= 1, 'a voice for 4 seconds while notes are expected → at most one stray note (got ' + names(r) + ')');
}

// 15. which notes are still sounding: lit while held, off soon after the damper falls
{
  const ev = [{ m: 60, t: 0.5, dur: 1.5, tau: 3 }];   // held until 2.0 s, then damped
  const r = run(render(ev, 4.0), 43, 79, { expecting: around(ev) });
  const at = (s) => r.heard.find((x) => x.t >= s * 1000).list.join(',');
  ok(at(0.9) === '60', 'the key is lit while the note rings (' + at(0.9) + ')');
  ok(at(1.8) === '60', '… and while it is held (' + at(1.8) + ')');
  ok(at(2.9) === '', '… and off about a second after the damper falls (' + at(2.9) + ')');
  r.det.tag(60, 'ok');
  ok(true, 'tag() on a note that is no longer sounding does not throw');
}

// 16. muted (the coach is talking): nothing is reported and nothing is lit
{
  const ev = [{ m: 60, t: 0.5, tau: 2 }];
  const r = run(render(ev, 2.4), 43, 79, { expecting: around(ev), mute: () => true });
  ok(r.length === 0 && r.heard.every((x) => x.list.length === 0), 'muted → no notes and no lit keys');
}

// 17. "Count any octave": the other octaves of the expected note are heard too, without doubling the right one
{
  const alt = (m) => m % 12 === 0;                      // the song asks for a C; any C may be played
  const want = () => new Set([60]);
  const listen = (m, o) => run(render([{ m, t: 0.6, dur: 1.8 }], 3.2), 36, 96, Object.assign({ expecting: want }, o || {}));
  for (const m of [72, 48, 84]) {
    const r = listen(m, { alt });
    ok(r.length >= 1 && r.some((x) => x.m === m) && r.every((x) => x.m % 12 === 0), 'expecting C4, C' + (m / 12 - 1) + ' is played: heard as ' + names(r));
  }
  const exact = listen(60, { alt });
  ok(names(exact) === '60', 'expecting C4, C4 is played: just C4, no octave doubling (got ' + names(exact) + ')');
  const other = listen(62, { alt });
  ok(!other.some((x) => x.m % 12 === 0), 'expecting C4, D4 is played: no C of any octave is reported (got ' + (names(other) || 'nothing') + ')');
  const exactOnly = listen(48, {});
  ok(!exactOnly.some((x) => x.exp), 'without the any-octave setting, C3 is never taken for the expected C4 (got ' + (names(exactOnly) || 'nothing') + ')');
}

// 18. microphone problems are explained in plain words, with iPhone-specific steps
{
  const Mic = globalThis.Pia.Mic;
  const E = (name, message) => { const e = new Error(message || name); e.name = name; return e; };
  const saved = globalThis.Pia.env;
  globalThis.Pia.env = { ios: true, iphone: true, standalone: false, inApp: false, secure: true };
  let x = Mic.explain(E('NotAllowedError'));
  ok(x.code === 'denied' && /blocked/.test(x.text) && x.steps.some((t) => /Website Settings/.test(t)) && x.steps.some((t) => /Settings app/.test(t)), 'denied on iPhone: says how to allow it in Safari');
  x = Mic.explain(E('NotAllowedError', 'No AVAudioSessionCaptureDevice device'));
  ok(x.code === 'ios-audio' && x.steps.some((t) => /restart the iPhone/.test(t)) && !/blocked/.test(x.text), 'the iOS audio-system fault is not mistaken for a refusal');
  x = Mic.explain(E('NotFoundError'));
  ok(x.code === 'nodevice' && x.steps.some((t) => /Another app/.test(t)), 'no device on iPhone: another app may hold it');
  x = Mic.explain(E('NotReadableError'));
  ok(x.code === 'busy' && /Another app/.test(x.text), 'busy microphone: another app');
  globalThis.Pia.env = { ios: true, iphone: true, standalone: true, inApp: false, secure: true };
  x = Mic.explain(E('NotAllowedError'));
  ok(x.steps.some((t) => /Home Screen/.test(t)), 'denied in a Home Screen app: mentions reopening the app');
  globalThis.Pia.env = { ios: true, iphone: true, standalone: false, inApp: true, secure: true };
  x = Mic.explain(E('NotAllowedError'));
  ok(x.code === 'in-app' && x.steps.some((t) => /Open in Safari/.test(t)), 'denied inside another app: open it in Safari');
  globalThis.Pia.env = { ios: false, standalone: false, inApp: false, secure: true };
  x = Mic.explain(E('NotAllowedError'));
  ok(x.code === 'denied' && !x.steps.some((t) => /iPhone|Safari/.test(t)), 'denied on a computer: no iPhone steps');
  x = Mic.explain(E('SomethingElse'));
  ok(x.code === 'failed' && /could not be started/.test(x.text), 'an unknown error still gets a plain sentence');
  globalThis.Pia.env = saved;
}

console.log(fails ? '\n' + fails + ' mic test(s) failed' : '\nAll mic tests passed');
process.exit(fails ? 1 : 0);
