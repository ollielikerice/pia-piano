/* mic.js — "listen to my piano".
   A note detector made for a real piano heard through a phone, tablet or laptop microphone, and the
   microphone plumbing around it. Everything runs on this device; no sound is recorded or sent anywhere.

   How it listens
   1. Every 20 ms: a 4096-point FFT. Only spectral peaks are kept; the room hiss and the hammer thump are dropped.
   2. "Novelty": only what is louder than what is already ringing counts, so a held chord cannot hide the next note.
   3. When something new starts, its partials are gathered for about 100 ms and matched against a model of a
      piano note (slightly stretched partials, register-dependent strengths) with non-negative least squares.
   4. When the app knows which notes to expect it looks mainly for those. Anything else has to show strong,
      complete evidence before it counts as a played note.
   5. The tuning of the piano (it does not have to be A = 440) is learned from the notes themselves.
   6. A running estimate of which notes are still sounding drives the "heard" keys on screen.
   The detector is pure maths, so it is tested in Node on real piano recordings (tests/mic.test.js). */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});

  function makeFFT(n) {
    const levels = Math.round(Math.log2(n));
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < levels; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
    const win = new Float64Array(n);
    let wsum = 0;
    for (let i = 0; i < n; i++) { win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); wsum += win[i]; }
    const re = new Float64Array(n), im = new Float64Array(n);
    // magnitude spectrum, scaled so a sine of amplitude A shows a peak of about A
    return function mag(buf, out) {
      for (let i = 0; i < n; i++) { re[rev[i]] = buf[i] * win[i]; im[rev[i]] = 0; }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = i, k = 0; j < i + half; j++, k += step) {
            const l = j + half;
            const tr = re[l] * cos[k] + im[l] * sin[k];
            const ti = -re[l] * sin[k] + im[l] * cos[k];
            re[l] = re[j] - tr; im[l] = im[j] - ti;
            re[j] += tr; im[j] += ti;
          }
        }
      }
      const sc = 2 / wsum;
      for (let k = 0; k < n / 2; k++) out[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * sc;
      return out;
    };
  }

  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // magnitude response of a Hann window at a distance d (in bins) from a sine
  const hannMag = (d) => {
    d = Math.abs(d);
    if (d < 1e-6) return 1;
    if (Math.abs(d - 1) < 1e-6) return 0.5;
    const x = Math.PI * d;
    return Math.abs(Math.sin(x) / (x * (1 - d * d)));
  };

  /* Tuned on real piano samples (three sample libraries) played through simulated living rooms. */
  const DEF = {
    eta: 1.6, medW: 8, medQ: 0.35, // peak enhancement: a bin only counts for what it rises above the local floor
    p: 0.5,          // spectrum compression (magnitude ^ p) so loud notes do not drown quiet ones
    kappa: 1.0,      // a partial counts as new when it beats the recent ringing level by this factor
    rho: 0.94,       // per-20 ms decay of the "recent ringing" reference
    phi: 3.2,        // the reference never drops below phi × the room noise
    onK: 2.2,        // a note starts when summed novelty exceeds onK × the quietest partial we care about
    offFrac: 0.3, maxSeg: 8, minSeg: 3, // in 20 ms frames: gather an attack for 40 to 140 ms
    xAbs: 1.6, rel: 0.22, expAbs: 0.4, expRel: 0.12,
    covExp: 0.3, covBlind: 0.6, extraRel: 0.45, extraCov: 0.7, ghostRel: 1.2,
    nbrRel: 0.6,      // an unexpected note a semitone from a stronger one must be at least this share of it
    ghostExp: 0,      // the same for an expected note whose octave or fifth-above position is explained by a played, unexpected note (0 = off)
    near: [1, 2, 12, 5, 7, 19, 24], // when expecting a note, also look at these neighbours (semitones)
    tailMs: 320, tailRel: 0.4,      // the ramp-up of a note just reported is not a new note
    streakGap: 140, stNw: 0.5, stFit: 0.5, // a voice or a hum goes on without a pause: it must look like a fresh attack
    nfUp: 0.002, nfDn: 0.03,        // how fast the room-noise estimate rises and falls
    amin: 0.0004, evenBoost: 1.5,
    tuneOn: 1, tauDecay: 0.96, tauMass: 6, tauStep: 3,
    onsetBack: 34,   // ms: the first frame that sees a note is about this long after its true start
    fundMin: 0.5, fundHz: 110, // an unexpected note must show at least this share of its predicted fundamental (above fundHz)
    fundExp: 0, fundExpHz: 180, // the same for an expected note (0 = off)
    strictEmpty: 1,  // 1: when the app passes an expected-notes list that happens to be empty, still keep the strict thresholds
    aliveOff: 0.22, aliveMin: 260, aliveMax: 9000, // the "still sounding" estimate behind the heard keys
  };

  const FRAME = 20; // ms between analysis frames the constants above were tuned for

  /* one detector per listening session */
  function createDetector(o) {
    const sr = o.sr, N = o.N || 4096;
    const lo = o.lo, hi = o.hi;
    const P = Object.assign({}, DEF, o.params || {});
    const df = sr / N;
    const fft = makeFFT(N);
    const S = new Float32Array(N / 2);
    const fmax = Math.min(5200, sr * 0.45);
    const kLo = Math.max(3, Math.floor(50 / df)), kHi = Math.min(N / 2 - 3, Math.ceil(fmax / df));
    const nb = kHi - kLo + 1;
    const mLo = Math.max(21, lo - 12), mHi = Math.min(108, hi + 5);
    const nn = mHi - mLo + 1;
    let sens = o.sens == null ? 0.5 : o.sens;
    const aMin = () => P.amin * Math.pow(10, (0.5 - sens) * 1.4);

    const V = new Float32Array(nb), R = new Float32Array(nb), NF = new Float32Array(nb), Vraw = new Float32Array(nb);
    const tmpM = new Float32Array(2 * (P.medW | 0) + 1);
    const Nv = new Float32Array(nb), acc = new Float32Array(nb), Rs = new Float32Array(nb), Rr = new Float32Array(nb);
    let frames = 0, firstMs = null, lastMs = null, seg = null, lastEnd = -1e9, tune = 0, tuneMass = 0, streak = 0;
    let noiseRms = 0, noiseInit = false, clipUntil = -1;
    const lastOn = {};     // per note: when it last started and how strongly
    const alive = new Map(); // notes that started and may still be sounding: note → { t0, peak, tag }
    let heardNow = [];

    /* ---- the piano model: where a note's partials are and how strong they are ---- */
    const inharm = (m) => 0.0002 * Math.pow(2, Math.max(0, m - 57) / 6);
    // how strong partial h is next to the fundamental (dB), by register. Taken from real piano recordings:
    // low notes have a weak fundamental, middle notes a strong 2nd partial, high notes hardly any partials.
    const ANCH = {
      2: [[30, 24], [36, 6], [48, 4], [58, 3], [64, -2], [70, -6], [76, -15], [84, -23], [96, -27]],
      3: [[30, 24], [40, 0], [50, -3], [58, -8], [64, -16], [72, -22], [80, -27], [90, -32]],
      4: [[30, 20], [40, -4], [50, -8], [58, -10], [64, -17], [72, -28], [84, -38]],
      5: [[30, 16], [40, -5], [50, -11], [60, -17], [66, -22], [76, -33], [88, -40]],
      6: [[30, 11], [40, -9], [52, -12], [64, -22], [76, -37], [88, -45]],
      7: [[30, 7], [40, -9], [52, -12], [64, -20], [76, -40]],
      8: [[30, -6], [40, -20], [52, -16], [64, -26], [76, -45]],
    };
    const interp = (pts, m) => {
      if (m <= pts[0][0]) return pts[0][1];
      for (let i = 1; i < pts.length; i++) if (m <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((y1 - y0) * (m - x0)) / (x1 - x0); }
      return pts[pts.length - 1][1];
    };
    const ampDb = (m, h) => {
      if (h === 1) return 0;
      if (h <= 8) return interp(ANCH[h], m) + (h % 2 === 0 ? P.evenBoost : 0);
      return interp(ANCH[8], m) - 5 * (h - 8);
    };

    let dict = null;
    const dictCache = new Map();
    function getDict(c) {
      const key = Math.round(c / 2) * 2;
      if (!dictCache.has(key)) dictCache.set(key, buildDict(key));
      return dictCache.get(key);
    }
    /* for every note: the spectrum bins its partials fall on, with weights (unit length), plus a sparse Gram matrix */
    function buildDict(tuneCents) {
      const ks = [], ws = [], inv = new Array(nb), h1k = new Int32Array(nn), h1w = new Float32Array(nn);
      for (let k = 0; k < nb; k++) inv[k] = [];
      for (let i = 0; i < nn; i++) {
        const m = mLo + i, f0 = hz(m) * Math.pow(2, tuneCents / 1200), B = inharm(m);
        const ent = new Map();
        for (let h = 1; h <= 12; h++) {
          const db = ampDb(m, h);
          if (db < -40 && h > 1) continue;
          const f = f0 * h * Math.sqrt(1 + B * h * h);
          if (f > fmax - df) break;
          const a = Math.pow(10, db / 20), c = f / df;
          for (let k = Math.ceil(c - 2.2); k <= Math.floor(c + 2.2); k++) {
            const kk = k - kLo;
            if (kk < 0 || kk >= nb) continue;
            ent.set(kk, (ent.get(kk) || 0) + Math.pow(a * hannMag(k - c), P.p));
          }
        }
        let nrm = 0;
        for (const v of ent.values()) nrm += v * v;
        nrm = Math.sqrt(nrm) || 1;
        const kArr = Int32Array.from(ent.keys()), wArr = new Float32Array(kArr.length);
        kArr.forEach((kk, j) => { wArr[j] = ent.get(kk) / nrm; inv[kk].push(i); });
        h1k[i] = Math.max(1, Math.min(nb - 2, Math.round((f0 * Math.sqrt(1 + B)) / df) - kLo));
        h1w[i] = (ent.get(h1k[i]) || 0) / nrm;
        ks.push(kArr); ws.push(wArr);
      }
      const gram = [];
      for (let i = 0; i < nn; i++) gram.push(new Map());
      for (let i = 0; i < nn; i++) {
        const kA = ks[i], wA = ws[i];
        for (let j = 0; j < kA.length; j++) {
          const kk = kA[j];
          for (const i2 of inv[kk]) {
            if (i2 === i) continue;
            const idx = ks[i2].indexOf(kk);
            gram[i].set(i2, (gram[i].get(i2) || 0) + wA[j] * ws[i2][idx]);
          }
        }
      }
      const nbr = gram.map((g) => ({ idx: Int32Array.from(g.keys()), val: Float32Array.from(g.values()) }));
      return { ks, ws, nbr, h1k, h1w };
    }
    tune = o.tune || 0;
    dict = getDict(tune);

    /* non-negative least squares by coordinate descent with a small sparsity push; act = which notes may take part */
    function solve(y, lam, act) {
      const { ks, ws, nbr } = dict;
      const b = new Float32Array(nn), x = new Float32Array(nn);
      let bmax = 0;
      for (let i = 0; i < nn; i++) {
        if (act && !act[i]) continue;
        const kA = ks[i], wA = ws[i];
        let s = 0;
        for (let j = 0; j < kA.length; j++) s += wA[j] * y[kA[j]];
        b[i] = s;
        if (s > bmax) bmax = s;
      }
      const l1 = lam * bmax;
      for (let it = 0; it < 14; it++) {
        for (let i = 0; i < nn; i++) {
          if (act && !act[i]) continue;
          const nb2 = nbr[i];
          let s = b[i] - l1;
          for (let j = 0; j < nb2.idx.length; j++) s -= nb2.val[j] * x[nb2.idx[j]];
          x[i] = s > 0 ? s : 0;
        }
      }
      return x;
    }

    /* Where are the strongest new partials relative to the equal-tempered grid? Pianos are often not at A = 440. */
    const tauHist = new Float32Array(100);
    function listenTuning(y) {
      const pk = [];
      for (let kk = 2; kk < nb - 2; kk++) if (y[kk] > 0 && y[kk] >= y[kk - 1] && y[kk] >= y[kk + 1] && y[kk] >= y[kk - 2] && y[kk] >= y[kk + 2]) pk.push(kk);
      if (!pk.length) return;
      pk.sort((a, b) => y[b] - y[a]);
      const ymax = y[pk[0]];
      for (let i = 0; i < tauHist.length; i++) tauHist[i] *= P.tauDecay;
      for (let q = 0; q < Math.min(4, pk.length); q++) {
        const kk = pk[q];
        if (y[kk] < 0.3 * ymax) break;
        const k = kk + kLo;
        const la = Math.log(S[k - 1] + 1e-12), lb = Math.log(S[k] + 1e-12), lc = Math.log(S[k + 1] + 1e-12);
        const den = la - 2 * lb + lc;
        const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (la - lc)) / den)) : 0;
        const f = (k + d) * df;
        if (f < 110) continue; // bass partials are too coarse to measure
        const midi = 69 + 12 * Math.log2(f / 440);
        const dev = (midi - Math.round(midi)) * 100; // -50..50
        const wgt = y[kk] / ymax;
        for (let j = -7; j <= 7; j++) {
          const idx = (((Math.round(dev) + j + 50) % 100) + 100) % 100;
          tauHist[idx] += wgt * Math.exp(-(j * j) / 18);
        }
      }
      let best = 0, bi = 0; // circular mode of the histogram
      for (let i = 0; i < 100; i++) {
        let v = 0;
        for (let j = -6; j <= 6; j++) v += tauHist[(i + j + 100) % 100];
        if (v > best) { best = v; bi = i; }
      }
      tuneMass = best;
      if (best >= P.tauMass) {
        const est = bi - 50;
        if (Math.abs(est - tune) >= P.tauStep) { tune = est; dict = getDict(tune); }
      }
    }

    // how much of what a note should sound like is really there (1 = all its partials are present)
    function coverage(i, y, xi) {
      const kA = dict.ks[i], wA = dict.ws[i];
      let c = 0;
      for (let j = 0; j < kA.length; j++) {
        const pred = 0.5 * xi * wA[j];
        const r = pred > 0 ? y[kA[j]] / pred : 1;
        c += wA[j] * wA[j] * (r >= 1 ? 1 : r);
      }
      return c;
    }

    /* the notes in one gathered attack */
    function decode(y, expected, segInfo, alt) {
      if (P.tuneOn) listenTuning(y);
      const vmin = Math.pow(aMin(), P.p);
      const E = [], A = [];
      if (expected) for (let m = lo; m <= hi; m++) if (expected(m)) E.push(m); else if (alt && alt(m)) A.push(m);
      const informed = E.length > 0 || (!!expected && !!P.strictEmpty);
      let act = null;
      if (E.length) {
        act = new Uint8Array(nn);
        for (const e of E) {
          act[e - mLo] = 1;
          for (const d of P.near) for (const sg of [-1, 1]) { const q = e + sg * d - mLo; if (q >= 0 && q < nn) act[q] = 1; }
        }
        for (const a of A) act[a - mLo] = 1;
      }
      const x = solve(y, 0.04, act);
      const isE = new Uint8Array(nn), isA = new Uint8Array(nn);
      for (const e of E) isE[e - mLo] = 1;
      for (const a of A) isA[a - mLo] = 1;
      let xmax = 0;
      const cand = [];
      for (let i = 0; i < nn; i++) {
        if (x[i] <= 0) continue;
        const cov = coverage(i, y, x[i]);
        // how much of this note's sound is new, as opposed to something that was already ringing?
        let nw = 0, od = 0;
        const kA = dict.ks[i], wA = dict.ws[i];
        for (let j = 0; j < kA.length; j++) { nw += wA[j] * y[kA[j]]; od += wA[j] * Rs[kA[j]]; }
        cand.push({ i, m: mLo + i, x: x[i], cov, nw: nw / (nw + od + 1e-9) });
        if (cov >= P.covBlind && x[i] > xmax) xmax = x[i];
      }
      // how much of the new energy do the note shapes explain? (a clean piano attack: most of it; a voice or a bump: little)
      let yy = 0, rr = 0;
      const rec = new Float32Array(nb);
      for (const c of cand) { const kA = dict.ks[c.i], wA = dict.ws[c.i]; for (let j = 0; j < kA.length; j++) rec[kA[j]] += c.x * wA[j]; }
      for (let k = 0; k < nb; k++) { yy += y[k] * y[k]; const d = y[k] - rec[k]; rr += d * d; }
      const fit = yy > 0 ? Math.max(0, 1 - rr / yy) : 0;
      const accepted = [];
      for (const c of cand) {
        if (c.m < lo || c.m > hi) continue;
        let ok;
        // does the note show its own fundamental? The notes an octave or two below a chord, or an expected note when its
        // octave was played, are only "explained" by other partials: they are not really there.
        const ownFund = (share, fromHz) => {
          if (!(share > 0) || hz(c.m) * Math.pow(2, tune / 1200) < fromHz) return true;
          const k1 = dict.h1k[c.i];
          return Math.max(y[k1 - 1], y[k1], y[k1 + 1]) >= share * 0.5 * c.x * dict.h1w[c.i];
        };
        if (isE[c.i]) ok = c.x >= P.expAbs * vmin && c.cov >= P.covExp && c.x >= P.expRel * xmax && ownFund(P.fundExp, P.fundExpHz);
        else {
          // a note the player is allowed to play instead (the same note in another octave) is judged like a note heard with no expectation;
          // anything else must clear the stricter bar for notes nobody asked for
          const strict = informed && !isA[c.i];
          ok = c.x >= Math.max(P.xAbs * vmin, (strict ? P.extraRel : P.rel) * xmax) && c.cov >= (strict ? P.extraCov : P.covBlind) && ownFund(P.fundMin, P.fundHz);
        }
        // the ramp-up of a note we just reported must not count as the note being played again
        const prev = lastOn[c.m];
        if (ok && prev && segInfo.start - prev.t < P.tailMs && c.x < P.tailRel * prev.x) ok = false;
        // sound that keeps going without a pause (voice, hum, a scraping chair) has to look like a clean fresh attack
        if (ok && segInfo.streak >= 1 && !(c.nw >= P.stNw && fit >= P.stFit)) ok = false;
        if (ok) accepted.push(c);
      }
      if (o.trace) o.trace({ t: segInfo.start, E, xmax, fit, cand, vmin });
      // a harmonic of a clearly stronger note is not a note of its own
      const HARM = [12, 19, 24, 28, 31, 34, 36];
      const out = [];
      for (const c of accepted) {
        // (an expected note too: if a clearly stronger note nobody asked for sits an octave or so below it, what we hear
        // is that note and its own partials, not the one the song wants)
        let ghost = false;
        const lim = isE[c.i] ? P.ghostExp : P.ghostRel;
        if (lim > 0) for (const d of accepted) if (d !== c && (!isE[c.i] || !isE[d.i]) && HARM.indexOf(c.m - d.m) >= 0 && c.x < lim * d.x) { ghost = true; break; }
        // a note a semitone from a much stronger one is almost always that note's own inharmonic partials leaking sideways
        if (!ghost && !isE[c.i] && P.nbrRel > 0) for (const d of accepted) if (d !== c && Math.abs(c.m - d.m) === 1 && c.x < P.nbrRel * d.x) { ghost = true; break; }
        if (ghost) continue;
        out.push({ m: c.m, sal: Math.min(1, c.x / (xmax || 1)), x: c.x, cov: c.cov, exp: !!isE[c.i], fit, n: segInfo.n, pk: segInfo.pk, nw: c.nw, streak: segInfo.streak, str: segInfo.peak, lvl: segInfo.rms });
        lastOn[c.m] = { t: segInfo.start, x: c.x };
      }
      return out;
    }

    /* which of the notes that started are still sounding? (a held key keeps ringing; a released one stops within a moment) */
    function track(nowMs) {
      if (!alive.size) { if (heardNow.length) heardNow = []; return; }
      const act = new Uint8Array(nn);
      let any = false;
      for (const [m, a] of alive) {
        if (nowMs - a.t0 > P.aliveMax) { alive.delete(m); continue; }
        act[m - mLo] = 1; any = true;
      }
      if (!any) { heardNow = []; return; }
      const x = solve(V, 0.02, act);
      const out = [];
      for (const [m, a] of alive) {
        const lvl = x[m - mLo];
        if (lvl > a.peak) a.peak = lvl;
        const rel = a.peak > 0 ? lvl / a.peak : 0;
        if (nowMs - a.t0 > P.aliveMin && rel < P.aliveOff) { alive.delete(m); continue; }
        out.push({ m, level: Math.min(1, rel), tag: a.tag, age: nowMs - a.t0 });
      }
      out.sort((p, q) => p.m - q.m);
      heardNow = out;
    }

    return {
      need: N,
      exactExpected: true,
      setSens(v) { sens = v; },
      /* buf: the latest N samples; opts.expected(m) → true for the exact notes the player should be playing now (omit to listen for anything);
         opts.alt(m) → true for notes that are also acceptable (the same notes in another octave) */
      process(buf, nowMs, opts) {
        opts = opts || {};
        frames++;
        if (firstMs == null) firstMs = nowMs;
        const dtMs = lastMs == null ? FRAME : Math.max(4, Math.min(120, nowMs - lastMs));
        lastMs = nowMs;
        const fr = dtMs / FRAME;
        const rho = fr === 1 ? P.rho : Math.pow(P.rho, fr);
        const nfUp = fr === 1 ? P.nfUp : 1 - Math.pow(1 - P.nfUp, fr), nfDn = fr === 1 ? P.nfDn : 1 - Math.pow(1 - P.nfDn, fr);

        let ss = 0, pkAbs = 0;
        for (let i = 0; i < N; i++) { const v = buf[i]; ss += v * v; const a = v < 0 ? -v : v; if (a > pkAbs) pkAbs = a; }
        const rms = Math.sqrt(ss / N);
        if (pkAbs >= 0.98) clipUntil = nowMs + 1500;

        fft(buf, S);
        const pw = P.p;
        for (let kk = 0; kk < nb; kk++) Vraw[kk] = pw === 0.5 ? Math.sqrt(S[kk + kLo]) : Math.pow(S[kk + kLo], pw);
        // peak enhancement: keep what stands out from the local floor (hammer thump, room hiss, hum skirts)
        const W = P.medW | 0;
        for (let kk = 0; kk < nb; kk++) {
          const a = kk - W < 0 ? 0 : kk - W, b = kk + W >= nb ? nb - 1 : kk + W;
          let c = 0;
          for (let j = a; j <= b; j++) { const v = Vraw[j]; let q = c++; while (q > 0 && tmpM[q - 1] > v) { tmpM[q] = tmpM[q - 1]; q--; } tmpM[q] = v; }
          const med = tmpM[Math.floor((c - 1) * P.medQ)] * P.eta;
          V[kk] = Vraw[kk] > med ? Vraw[kk] - med : 0;
        }
        // novelty: how much each bin beats the recent ringing level (and the room noise)
        let O = 0;
        for (let kk = 0; kk < nb; kk++) {
          const r = Math.max(R[kk > 0 ? kk - 1 : kk], R[kk], R[kk < nb - 1 ? kk + 1 : kk]) * P.kappa;
          Rr[kk] = r;
          const ref = Math.max(r, P.phi * NF[kk]);
          const nv = V[kk] > ref ? V[kk] - ref : 0;
          Nv[kk] = nv; O += nv;
        }
        for (let kk = 0; kk < nb; kk++) {
          R[kk] = Math.max(V[kk], R[kk] * rho);
          if (!seg) { // learn the room noise while nothing is starting
            if (V[kk] < NF[kk]) NF[kk] += (V[kk] - NF[kk]) * nfDn; else NF[kk] += (V[kk] - NF[kk]) * nfUp;
          }
        }
        // the quietest the room has been lately, for the mic check
        if (!seg && nowMs - lastEnd > 500) {
          if (!noiseInit) { noiseRms = rms; noiseInit = true; }
          else if (rms < noiseRms) noiseRms += (rms - noiseRms) * Math.min(1, 0.25 * fr);
          else noiseRms += (rms - noiseRms) * Math.min(1, 0.004 * fr);
        }

        const vmin = Math.pow(aMin(), P.p);
        let onsets = [];
        const warm = nowMs - firstMs >= 239;
        if (!seg) {
          if (warm && O > P.onK * vmin) {
            streak = nowMs - lastEnd < P.streakGap ? streak + 1 : 0;
            seg = { start: nowMs, n: 1, peak: O, pk: 0, streak, rms };
            for (let kk = 0; kk < nb; kk++) Rs[kk] = Math.max(0, Rr[kk] - P.phi * NF[kk]);
            for (let kk = 0; kk < nb; kk++) acc[kk] = Nv[kk] * fr;
          }
        } else {
          seg.n++;
          if (rms > seg.rms) seg.rms = rms;
          for (let kk = 0; kk < nb; kk++) acc[kk] += Nv[kk] * fr;
          if (O > seg.peak) { seg.peak = O; seg.pk = seg.n - 1; }
          const el = nowMs - seg.start;
          if ((el >= (P.minSeg - 1) * FRAME - 1 && O < P.offFrac * seg.peak) || el >= (P.maxSeg - 1) * FRAME - 1) {
            const found = decode(acc, opts.expected, seg, opts.alt);
            if (!opts.mute) {
              for (const f of found) {
                onsets.push({ m: f.m, sal: f.sal, t: seg.start - P.onsetBack, x: f.x, cov: f.cov, exp: f.exp, fit: f.fit, n: f.n, pk: f.pk, nw: f.nw, streak: f.streak, str: f.str, lvl: f.lvl });
                alive.set(f.m, { t0: nowMs, peak: 0, tag: '' });
              }
            }
            lastEnd = nowMs;
            seg = null;
          }
        }
        if (opts.mute) { alive.clear(); heardNow = []; } else track(nowMs);
        return { onsets, rms, O, peakAbs: pkAbs, clip: nowMs < clipUntil, noise: noiseRms };
      },
      /* the notes that started and are probably still sounding: [{m, level 0..1, tag, age}] */
      heard() { return heardNow; },
      /* remember how the app judged a note (shown in the colour of its key) */
      tag(m, t) { const a = alive.get(m); if (a) a.tag = t || ''; },
      tuning() { return tune; },
      tuningMass() { return tuneMass; },
      noise() { return noiseRms; },
      reset() { seg = null; R.fill(0); NF.fill(0); frames = 0; firstMs = null; lastMs = null; alive.clear(); heardNow = []; noiseInit = false; },
    };
  }

  /* ---- the microphone itself ---- */
  const dB = (x) => 20 * Math.log10(Math.max(1e-9, x));
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const Diag = () => Pia.Diag || { log() {} };
  const sleep = (ms) => new Promise((r) => G.setTimeout(r, ms));
  const ZERO_MS = 1500; // this long with nothing but digital silence means the microphone is not really delivering sound

  /* what went wrong, in plain words, and what to do about it (iPhone has its own steps) */
  function explain(e) {
    const name = (e && e.name) || '';
    const msg = String((e && e.message) || '');
    const env = Pia.env || {};
    const ios = !!env.ios;
    const quit = 'Close Safari completely (swipe up from the bottom of the screen, pause, then flick Safari away), open it again and retry.';
    let code = 'failed', text = 'The microphone could not be started.', steps = [];
    if (/AVAudioSessionCaptureDevice/i.test(msg)) {
      code = 'ios-audio'; text = 'The iPhone could not open its microphone.';
      steps = [quit, 'If it still fails, restart the iPhone. Sometimes iOS loses its audio system until it restarts.'];
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      if (env.inApp) {
        code = 'in-app'; text = 'This page is open inside another app, which is not letting it use the microphone.';
        steps = ['Open this page in Safari instead: tap the share or compass button and choose Open in Safari (or copy the address into Safari).'];
      } else {
        code = 'denied'; text = 'The microphone is blocked for this page.';
        steps = ios ? [
          'When Safari asks to use the microphone, tap Allow. If you tapped Don\u2019t Allow, reload the page and tap Allow this time.',
          'Or open the aA button at the left of Safari\u2019s address bar, tap Website Settings, then Microphone, then Allow.',
          'Or open the Settings app, then Apps, then Safari, then Microphone (on older iOS: Settings, Safari, Microphone) and choose Ask or Allow.',
          env.standalone ? 'You opened Pia from the Home Screen: close it, open it again and tap Allow when it asks.' : null,
        ].filter(Boolean) : ['Click the padlock or tune icon next to the address, find Microphone and choose Allow, then reload the page.'];
      }
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      code = 'nodevice'; text = 'Pia could not find a working microphone.';
      steps = ios ? ['Another app may be holding the microphone (a call, a recording, a video call). Close it.', quit, 'If it still fails, restart the iPhone.'] : ['Check that a microphone is plugged in and chosen in your system sound settings.'];
    } else if (name === 'NotReadableError' || name === 'AbortError') {
      code = 'busy'; text = 'Another app is using the microphone.';
      steps = ['Close the other app (or end the call), then try again.'].concat(ios ? [quit] : []);
    } else if (name === 'TypeError') {
      code = 'type'; text = 'This browser refused the microphone request.';
      steps = ios ? ['Use Safari on iOS 14.3 or newer. Browsers inside other apps often cannot use the microphone.'] : [];
    }
    return { code, text, steps, name: name ? name + (msg ? ': ' + msg.slice(0, 140) : '') : msg.slice(0, 160) };
  }

  /* the microphone cannot even be asked for */
  function unsupported() {
    const env = Pia.env || {};
    if (env.secure === false || (G.isSecureContext === false)) return { code: 'insecure', text: 'The microphone only works on a secure page (one whose address starts with https://).', steps: ['Open the app from its https:// address, not from a file or a plain http:// address.'], name: 'insecure context' };
    if (env.inApp) return { code: 'in-app', text: 'This page is open inside another app, which cannot use the microphone.', steps: ['Open this page in Safari: tap the share or compass button and choose Open in Safari (or copy the address into Safari).'], name: 'no mediaDevices (in-app browser)' };
    return { code: 'unsupported', text: 'This browser cannot use the microphone.', steps: env.ios ? ['On iPhone and iPad use Safari on iOS 14.3 or newer.'] : ['Try Chrome, Edge, Firefox or Safari.'], name: 'no mediaDevices' };
  }

  /* ask for the microphone; if the browser balks at the options, ask again in the plainest way */
  async function openStream() {
    const md = G.navigator.mediaDevices;
    try {
      return await md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      const n = e && e.name;
      if (n === 'NotAllowedError' || n === 'SecurityError') throw e;
      Diag().log('mic', 'plain request after ' + n);
      return md.getUserMedia({ audio: true });
    }
  }

  const Mic = {
    supported: !!(G.navigator && G.navigator.mediaDevices && G.navigator.mediaDevices.getUserMedia),
    running: false,
    status: 'off',      // off | starting | listening | paused
    health: 'ok',       // ok | silent (connected, but nothing comes through) | muted (the phone has silenced it) | lost
    level: 0,           // 0..1, on a decibel scale
    noiseDb: null,      // room noise in dB below full scale (negative numbers; null until measured)
    clip: false,        // the sound is too loud for the microphone right now
    muted: false,
    heard: [],          // notes still sounding: [{m, level, tag, age}]
    tuning: 0,          // how far the piano is from A = 440, in cents, as learned from your playing
    tuningMass: 0,      // how sure that estimate is
    inputMs: 0,         // the delay between a sound and the browser hearing it, as far as we can tell
    error: '',          // the short reason the last start failed
    help: [],           // what to do about it, step by step
    errorName: '',      // the browser's own name for the error (for the Audio check)
    errorCode: '',
    voiceBlocked: false, // this phone silences the microphone whenever Pia speaks, so Pia stays quiet while it listens
    _cuts: 0,
    _s: null,
    _tok: 0,
    db: dB,
    explain,

    _fail(x) { Mic.error = x.text; Mic.help = x.steps || []; Mic.errorName = x.name || ''; Mic.errorCode = x.code || ''; Diag().log('mic', 'failed: ' + (x.name || x.code)); },

    /* o: { lo, hi, sens, tune, expecting() → Set of exact MIDI notes, or expected(m) → bool, anyOctave (bool or () → bool: the same
            notes in another octave also count; with expecting() only),
            onNote(m, tMs, info) → '' | 'ok' | 'bad' | 'neutral', onLevel(level, frame), onFrame(frame), onHealth(health), onStop(message) } */
    async start(o) {
      Mic.stop(true);
      Mic.error = ''; Mic.help = []; Mic.errorName = ''; Mic.errorCode = ''; Mic.health = 'ok';
      if (!Mic.supported) { Mic._fail(unsupported()); return false; }
      if (G.isSecureContext === false) { Mic._fail(unsupported()); return false; }
      const token = ++Mic._tok;
      Mic.status = 'starting';
      // an iPhone must be in "play-and-record" mode before the microphone opens, and stay there while it is on
      if (Pia.audio && Pia.audio.micMode) Pia.audio.micMode(true);
      let ctx = null, stream = null;
      const bail = () => {
        try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* gone */ }
        try { if (ctx) ctx.close(); } catch (e) { /* gone */ }
        if (token === Mic._tok) { Mic.status = 'off'; if (Pia.audio && Pia.audio.micMode) Pia.audio.micMode(false); }
      };
      try {
        const AC = G.AudioContext || G.webkitAudioContext;
        ctx = new AC(); // created right inside the tap, which is what Safari wants
        Diag().log('mic', 'asking for the microphone (context ' + ctx.state + ')');
        const wake = ctx.state === 'running' ? null : ctx.resume();
        stream = await openStream();
        if (token !== Mic._tok) { bail(); return false; }
        // the sound engine has to run before anything can be measured. iOS may leave it "suspended" or "interrupted": ask again,
        // but never wait for it forever (a tap wakes it later)
        if (wake) { try { await Promise.race([wake, sleep(1200)]); } catch (e) { /* retried below */ } }
        if (ctx.state !== 'running') { try { await Promise.race([ctx.resume(), sleep(1200)]); } catch (e) { /* needs a tap */ } }
        if (token !== Mic._tok) { bail(); return false; }
        Diag().log('mic', 'listening (context ' + ctx.state + ', ' + ctx.sampleRate + ' Hz)');
        const track = stream.getAudioTracks()[0];
        let lat = NaN;
        try { lat = track && track.getSettings ? track.getSettings().latency : NaN; } catch (e) { /* unknown */ }
        Mic.inputMs = Math.round(clamp(Number.isFinite(lat) ? lat * 1000 + 15 : 40, 10, 300));
        const src = ctx.createMediaStreamSource(stream);
        const an = ctx.createAnalyser();
        an.fftSize = 4096;
        an.smoothingTimeConstant = 0;
        src.connect(an);
        const sink = ctx.createGain(); // silent: keeps the graph running on every browser, and nothing can feed back
        sink.gain.value = 0;
        an.connect(sink); sink.connect(ctx.destination);
        const det = createDetector({ sr: ctx.sampleRate, N: an.fftSize, lo: o.lo, hi: o.hi, sens: o.sens, tune: o.tune });
        const buf = new Float32Array(an.fftSize);
        const s = { tok: token, stream, track, src, ctx, an, det, buf, o, timer: 0, muteUntil: 0, onVis: null, zeroSince: 0, recovering: false, tries: 0, lastTry: 0, heardSound: false };
        const poll = () => {
          if (Mic._s !== s) return;
          const t = G.performance.now();
          an.getFloatTimeDomainData(buf);
          const muted = t < s.muteUntil;
          // the app is asked for the expected notes only when a note actually has to be decoded
          let expected = null, alt = null;
          if (o.expecting) {
            let set = null, pcs = null;
            const get = () => set || (set = o.expecting() || new Set());
            expected = (m) => get().has(m);
            if (typeof o.anyOctave === 'function' ? o.anyOctave() : o.anyOctave) {
              alt = (m) => { if (!pcs) { pcs = new Set(); get().forEach((e) => pcs.add(e % 12)); } return pcs.has(m % 12); };
            }
          } else expected = o.expected || null;
          const r = det.process(buf, t, { expected, alt, mute: muted });
          Mic.muted = muted;
          Mic.level = clamp((dB(r.rms) + 66) / 46, 0, 1);
          Mic.noiseDb = r.noise > 0 ? Math.round(dB(r.noise)) : null;
          Mic.clip = r.clip;
          Mic.heard = det.heard();
          Mic.tuning = det.tuning();
          Mic.tuningMass = det.tuningMass();
          watch(s, r.peakAbs, t);
          try {
            if (o.onLevel) o.onLevel(Mic.level, r);
            for (const n of r.onsets) {
              const tag = o.onNote ? o.onNote(n.m, n.t - Mic.inputMs, n) : '';
              if (tag) det.tag(n.m, tag);
            }
            if (o.onFrame) o.onFrame(r);
          } catch (e) { if (G.console) G.console.error(e); }
        };
        s.timer = G.setInterval(poll, FRAME);
        ctx.onstatechange = () => {
          if (Mic._s !== s) return;
          Diag().log('mic', 'context ' + ctx.state);
          refresh(s);
          if (ctx.state !== 'running' && !G.document.hidden) { try { ctx.resume().catch(() => {}); } catch (e) { /* needs a tap */ } }
        };
        s.onVis = () => {
          if (G.document.hidden || Mic._s !== s) return;
          if (ctx.state !== 'running') { try { ctx.resume().catch(() => {}); } catch (e) { /* needs a tap */ } }
          if (trackBad(s)) Mic.recover('back on screen');
        };
        G.document.addEventListener('visibilitychange', s.onVis);
        Mic._s = s;
        hook(s, track);
        Mic.running = true;
        refresh(s);
        return true;
      } catch (e) {
        bail();
        if (token !== Mic._tok) return false; // cancelled meanwhile: nothing to report
        Mic._fail(explain(e));
        return false;
      }
    },

    setSens(v) { if (Mic._s) Mic._s.det.setSens(v); },
    /* ignore what the microphone hears for a while, e.g. while the coach is talking */
    mute(ms) { if (Mic._s) Mic._s.muteUntil = G.performance.now() + Math.max(0, ms); },

    /* call from a tap: wakes the sound engine if the phone parked it, and reconnects a microphone that has gone quiet */
    wake() {
      const s = Mic._s;
      if (!s) return;
      if (s.ctx.state !== 'running') { try { s.ctx.resume().catch(() => {}); } catch (e) { /* ok */ } }
      if ((Mic.health !== 'ok' || trackBad(s)) && !s.recovering && G.performance.now() - s.lastTry > 1200) { s.lastTry = G.performance.now(); Mic.recover('tap'); }
    },

    /* open a fresh microphone stream and carry on with the same listener */
    async recover(why) {
      const s = Mic._s;
      if (!s || s.recovering) return false;
      s.recovering = true;
      Diag().log('mic', 'reconnecting (' + why + ')');
      let ok = false;
      try {
        if (s.ctx.state !== 'running') { try { await Promise.race([s.ctx.resume(), sleep(1000)]); } catch (e) { /* ok */ } }
        const stream = await openStream();
        if (Mic._s !== s) { stream.getTracks().forEach((t) => t.stop()); return false; }
        const old = s.stream;
        try { s.src.disconnect(); } catch (e) { /* gone */ }
        s.src = s.ctx.createMediaStreamSource(stream);
        s.src.connect(s.an);
        s.stream = stream;
        s.track = stream.getAudioTracks()[0];
        hook(s, s.track);
        try { old.getTracks().forEach((t) => { t.onended = null; t.onmute = null; t.onunmute = null; t.stop(); }); } catch (e) { /* gone */ }
        s.zeroSince = 0;
        health(s, s.track && s.track.muted ? 'muted' : 'ok');
        Diag().log('mic', 'reconnected');
        ok = true;
      } catch (e) {
        Mic._fail(explain(e));
        health(s, 'lost');
      } finally { s.recovering = false; }
      return ok;
    },

    /* the coach has stopped speaking. Some iPhones silence the microphone while a voice speaks: check, and reconnect if so */
    afterSpeech() {
      const s = Mic._s;
      if (!s) return;
      G.setTimeout(() => {
        if (Mic._s !== s) return;
        if (s.ctx.state !== 'running') { try { s.ctx.resume().catch(() => {}); } catch (e) { /* needs a tap */ } }
        if (trackBad(s)) { // only a silenced or ended microphone counts: a paused sound engine has other causes
          Mic._cuts++;
          Diag().log('mic', 'the voice cut off the microphone (' + Mic._cuts + ')');
          if (Mic._cuts >= 2 && !Mic.voiceBlocked) { Mic.voiceBlocked = true; if (Pia.bus) Pia.bus.emit('voice-blocked'); }
          Mic.recover('after the voice');
        }
      }, 450);
    },

    /* a plain summary for the Audio check */
    info() {
      const s = Mic._s;
      const o = { supported: Mic.supported, running: Mic.running, status: Mic.status, health: Mic.health };
      if (s) {
        o.context = s.ctx.state; o.rate = s.ctx.sampleRate;
        const t = s.track;
        if (t) {
          o.track = t.readyState; o.muted = t.muted; o.label = t.label || '';
          // whether the phone is filtering the sound anyway (echo cancelling, noise reduction and automatic gain flatten piano notes)
          try { const g = t.getSettings(); o.filters = ['echoCancellation', 'noiseSuppression', 'autoGainControl'].filter((k) => g[k] === true).join(', '); o.channels = g.channelCount; } catch (e) { /* unknown */ }
        }
      }
      return o;
    },

    stop(keepSession) {
      Mic._tok++;
      const s = Mic._s;
      Mic._s = null;
      Mic.running = false;
      Mic.status = 'off';
      Mic.health = 'ok';
      Mic.level = 0; Mic.heard = []; Mic.muted = false; Mic.clip = false;
      if (!keepSession && Pia.audio && Pia.audio.micMode) Pia.audio.micMode(false);
      if (!s) return;
      G.clearInterval(s.timer);
      if (s.onVis) G.document.removeEventListener('visibilitychange', s.onVis);
      try { s.ctx.onstatechange = null; s.stream.getAudioTracks().forEach((t) => { t.onended = null; t.onmute = null; t.onunmute = null; }); } catch (e) { /* gone */ }
      try { s.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* gone */ }
      try { s.ctx.close(); } catch (e) { /* gone */ }
    },
  };

  /* ---- keeping an eye on the microphone while it runs ---- */
  const trackBad = (s) => !!(s.track && (s.track.readyState === 'ended' || s.track.muted));
  function refresh(s) { Mic.status = Mic._s === s && s.ctx.state === 'running' && Mic.health === 'ok' ? 'listening' : 'paused'; }
  function health(s, v) {
    if (Mic._s !== s || Mic.health === v) return;
    Mic.health = v;
    Diag().log('mic', 'health ' + v);
    refresh(s);
    try { if (s.o.onHealth) s.o.onHealth(v); } catch (e) { if (G.console) G.console.error(e); }
  }
  function hook(s, track) {
    if (!track) return;
    track.onended = () => {
      if (Mic._s !== s || s.track !== track) return;
      Diag().log('mic', 'track ended');
      // iOS ends the microphone when the page was in the background: try to get it back before giving up
      Mic.recover('ended').then((ok) => {
        if (ok || Mic._s !== s) return;
        Mic.stop();
        if (s.o.onStop) s.o.onStop('The microphone was disconnected.');
      });
    };
    track.onmute = () => { if (Mic._s === s && s.track === track) { Diag().log('mic', 'track muted by the phone'); health(s, 'muted'); } };
    track.onunmute = () => { if (Mic._s === s && s.track === track) { Diag().log('mic', 'track unmuted'); s.zeroSince = 0; health(s, 'ok'); } };
  }
  /* exact digital silence for a while: the stream is open but no sound arrives (a silenced track, or a sound engine that is not running) */
  function watch(s, peak, t) {
    if (peak > 0) {
      s.zeroSince = 0;
      s.heardSound = true;
      if (Mic.health === 'silent') health(s, trackBad(s) ? 'muted' : 'ok');
      return;
    }
    if (t < s.muteUntil) return; // the coach is speaking: zeros are expected on some phones, and checked again afterwards
    if (!s.zeroSince) { s.zeroSince = t; return; }
    if (t - s.zeroSince < ZERO_MS || s.ctx.state !== 'running') return;
    if (Mic.health === 'ok') health(s, 'silent');
    // one quiet attempt to fix it, twice at most
    if (!s.recovering && s.tries < 2 && t - s.lastTry > 4000) { s.tries++; s.lastTry = t; Mic.recover('silence'); }
  }

  Pia.MicDSP = { makeFFT, createDetector, DEFAULTS: DEF };
  Pia.Mic = Mic;
})(typeof window !== 'undefined' ? window : globalThis);
