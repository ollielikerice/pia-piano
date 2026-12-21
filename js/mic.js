/* mic.js — "listen to my piano". A small note detector (own FFT, harmonic salience per note,
   attack detection, harmonic suppression) plus the microphone plumbing around it.
   The detector is pure maths so it can be tested in Node with synthetic signals.
   Works best for one hand at a time on a quiet instrument; treat it as beta. */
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

  const HW = [1, 0.9, 0.75, 0.55, 0.4];       // weight of harmonics 1…5
  const HARM = [12, 19, 24, 28, 31, 34, 36];  // intervals above a note where its own harmonics land

  /* one detector per listening session */
  function createDetector(o) {
    const sr = o.sr, N = o.N || 4096;
    const lo = o.lo, hi = o.hi;
    const df = sr / N;
    const fft = makeFFT(N);
    const S = new Float32Array(N / 2);
    const hist = {};
    const lastOn = {};
    let pending = [];
    for (let m = lo; m <= hi; m++) { hist[m] = []; lastOn[m] = -1e9; }
    let sens = o.sens == null ? 0.5 : o.sens;

    const TOL = [35, 40, 45, 48, 50]; // cents a harmonic may be off (piano partials run a little sharp)
    const peakAt = (f, h) => {
      const c = f / df;
      const a = Math.max(3, Math.floor(c * 0.9766)), b = Math.min(S.length - 3, Math.ceil(c * 1.0234));
      let best = -1, bv = 0;
      for (let k = a; k <= b; k++) if (S[k] > bv && S[k] >= S[k - 1] && S[k] >= S[k + 1] && S[k] >= S[k - 2] && S[k] >= S[k + 2]) { bv = S[k]; best = k; }
      if (best < 0) return 0;
      const la = Math.log(S[best - 1] + 1e-12), lb = Math.log(S[best] + 1e-12), lc = Math.log(S[best + 1] + 1e-12);
      const den = la - 2 * lb + lc;
      const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (la - lc)) / den)) : 0;
      const cents = 1200 * Math.log2(((best + d) * df) / f);
      if (Math.abs(cents) > TOL[h - 1]) return 0;
      return Math.exp(lb - 0.25 * (la - lc) * d);
    };

    function noteSal(m, absFloor, relaxed, maxPk) {
      // a partial counts when it is a clean peak that is not buried: above the noise floor and
      // within 34 dB of the loudest thing in the frame (that also hides the skirts of strong peaks)
      const T = Math.max(absFloor, 0.02 * maxPk);
      const f0 = 440 * Math.pow(2, (m - 69) / 12);
      let sum = 0, wsum = 0, en = 0;
      const s = [];
      for (let h = 1; h <= 5; h++) {
        const f = f0 * h;
        if (f > sr * 0.45) break;
        const pk = peakAt(f, h);
        const v = pk > T ? Math.min(1, (20 * Math.log10(pk / T)) / 12) : 0;
        s.push(v);
        sum += HW[h - 1] * v;
        wsum += HW[h - 1];
        if (h <= 3) en += pk;
      }
      let sal = wsum ? sum / wsum : 0;
      // the fundamental has to be there. Only for an expected low note (below G3) do we accept strong
      // 2nd–5th harmonics instead, because small speakers and microphones lose the bottom octave.
      const fund = s[0] > 0.35;
      if (!fund) {
        const weak = m < 55 && relaxed && s[1] > 0.3 && (s[2] || 0) > 0.3 && (s[3] || 0) > 0.3 && (s[4] || 0) > 0.2;
        if (!weak) sal = 0;
      }
      return { sal, en, fund };
    }

    return {
      setSens(v) { sens = v; },
      /* buf: the latest N samples. Returns the notes that just started: [{m, sal}] */
      process(buf, nowMs, opts) {
        opts = opts || {};
        let ss = 0;
        for (let i = 0; i < buf.length; i++) ss += buf[i] * buf[i];
        const rms = Math.sqrt(ss / buf.length);
        const absFloor = 0.0012 * Math.pow(10, (0.5 - sens) * 1.6);
        if (rms < absFloor * 0.8) { for (let m = lo; m <= hi; m++) { const h = hist[m]; h.push({ t: nowMs, en: 0, sal: 0 }); if (h.length > 12) h.shift(); } return { onsets: [], rms }; }
        fft(buf, S);
        let maxPk = 0;
        for (let k = 3; k < S.length; k++) if (S[k] > maxPk) maxPk = S[k];
        const sal = {}, en = {}, fund = {};
        for (let m = lo; m <= hi; m++) { const r = noteSal(m, absFloor, opts.expected ? opts.expected(m) : true, maxPk); sal[m] = r.sal; en[m] = r.en; fund[m] = r.fund; }
        this.last = { sal, en };
        const thrOf = (m) => ((opts.expected ? opts.expected(m) : true) ? 0.5 : 0.66);
        for (let m = lo; m <= hi; m++) {
          const h = hist[m];
          let minEn = Infinity;
          for (const e of h) if (nowMs - e.t <= 160 && e.en < minEn) minEn = e.en;
          if (minEn === Infinity) minEn = 0;
          if (sal[m] >= thrOf(m) && en[m] > absFloor * 2.5 && en[m] >= 2.2 * Math.max(minEn, 1e-5) && nowMs - lastOn[m] > 220 && !pending.some((p) => p.m === m)) {
            pending.push({ m, born: nowMs });
            lastOn[m] = nowMs; // refractory starts at the first sign of the attack
          }
          h.push({ t: nowMs, en: en[m], sal: sal[m] });
          if (h.length > 12) h.shift();
        }
        // An attack is judged one frame after it starts, when its partials have settled: a lower note
        // that is clearly sounding explains the harmonics above it, so those are dropped as ghosts.
        const out = [];
        const keep = [];
        pending.sort((x, y) => sal[y.m] - sal[x.m] || x.m - y.m);
        for (const p of pending) {
          if (nowMs - p.born < 18) { keep.push(p); continue; }
          if (sal[p.m] < thrOf(p.m) * 0.8) { if (nowMs - p.born < 100) keep.push(p); continue; }
          let explained = false;
          for (const iv of HARM) {
            const a = p.m - iv;
            if (a >= lo && fund[a] && sal[a] >= 0.45 && en[a] >= 0.6 * en[p.m]) { explained = true; break; }
          }
          if (!explained) out.push({ m: p.m, sal: sal[p.m] });
        }
        pending = keep;
        return { onsets: out, rms };
      },
      reset() { pending = []; for (let m = lo; m <= hi; m++) { hist[m].length = 0; lastOn[m] = -1e9; } },
    };
  }

  /* ---- the microphone itself ---- */
  const Mic = {
    supported: !!(G.navigator && G.navigator.mediaDevices && G.navigator.mediaDevices.getUserMedia),
    running: false,
    level: 0,
    error: '',
    _s: null,

    async start(o) {
      if (Mic.running) Mic.stop();
      Mic.error = '';
      if (!Mic.supported) { Mic.error = 'This browser cannot use the microphone.'; return false; }
      try {
        const stream = await G.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        const AC = G.AudioContext || G.webkitAudioContext;
        const ctx = new AC();
        if (ctx.state !== 'running') await ctx.resume();
        const src = ctx.createMediaStreamSource(stream);
        const an = ctx.createAnalyser();
        an.fftSize = 4096;
        an.smoothingTimeConstant = 0;
        src.connect(an); // never connected to the speakers: no feedback
        const det = createDetector({ sr: ctx.sampleRate, N: an.fftSize, lo: o.lo, hi: o.hi, sens: o.sens });
        const buf = new Float32Array(an.fftSize);
        const s = { stream, ctx, an, det, buf, o, timer: null };
        s.timer = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          const t = G.performance.now();
          const r = det.process(buf, t, { expected: o.expected });
          Mic.level = Math.min(1, r.rms * 12);
          if (o.onLevel) o.onLevel(Mic.level);
          for (const n of r.onsets) o.onNote(n.m, t, n.sal);
        }, 20);
        Mic._s = s;
        Mic.running = true;
        return true;
      } catch (e) {
        Mic.error = e && e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in your browser settings and try again.' : 'The microphone could not be started.';
        return false;
      }
    },
    setSens(v) { if (Mic._s) Mic._s.det.setSens(v); },
    stop() {
      const s = Mic._s;
      Mic._s = null;
      Mic.running = false;
      Mic.level = 0;
      if (!s) return;
      clearInterval(s.timer);
      try { s.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* gone */ }
      try { s.ctx.close(); } catch (e) { /* gone */ }
    },
  };

  Pia.MicDSP = { makeFFT, createDetector };
  Pia.Mic = Mic;
})(typeof window !== 'undefined' ? window : globalThis);
