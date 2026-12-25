/* audio.js — a small Web Audio piano (no sample files, so it works offline), a metronome click
   and the plumbing that gets sound past the iOS silent switch.
   On iPhone the phone puts its sound into a "mode". Playing needs "playback" (it ignores the silent switch);
   the microphone needs "play-and-record". The two must never be mixed up, or the microphone goes deaf. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const M = Pia.Music;

  let ctx = null, master = null, dry = null, send = null;
  let noiseBuf = null;
  const waves = {};
  let voices = [];
  let volume = 0.85;
  let pedal = false;
  const held = new Set(); // voices whose key is up but the pedal is down

  const SPECTRA = {
    low: [1, 0.9, 0.62, 0.46, 0.3, 0.22, 0.16, 0.11, 0.08, 0.05, 0.03],
    mid: [1, 0.55, 0.32, 0.2, 0.12, 0.07, 0.04, 0.02],
    high: [1, 0.3, 0.1, 0.04, 0.02],
  };

  const Diag = () => Pia.Diag || { log() {} };
  let micMode = false;

  /* tell the phone which kind of sound this page makes (Safari 16.4 and newer) */
  function session() {
    try {
      const s = G.navigator && G.navigator.audioSession;
      if (!s) return;
      const want = micMode ? 'play-and-record' : 'playback';
      if (s.type !== want) { s.type = want; Diag().log('audio', 'session ' + want); }
    } catch (e) { /* older browsers */ }
  }

  /* iPhone: Pia's voice is muted by the silent switch unless the page has "real" audio going, so a silent clip plays
     for a few seconds around every spoken line. The first play has to happen inside a tap. */
  let silentEl = null, silentOff = 0, primed = false;
  function silentWav() {
    const n = 4000, b = new Uint8Array(44 + n), dv = new DataView(b.buffer);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true);
    dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, 'data'); dv.setUint32(40, n, true);
    b.fill(128, 44);
    let t = '';
    for (let i = 0; i < b.length; i++) t += String.fromCharCode(b[i]);
    return 'data:audio/wav;base64,' + G.btoa(t);
  }
  function prime() {
    if (primed || micMode || !G.Audio || !(Pia.env && Pia.env.ios)) return;
    primed = true;
    try {
      silentEl = new G.Audio();
      silentEl.src = silentWav();
      silentEl.loop = true;
      silentEl.setAttribute('playsinline', '');
      const p = silentEl.play();
      if (p && p.then) p.then(() => { try { silentEl.pause(); } catch (e) { /* ok */ } }, () => { primed = false; });
    } catch (e) { primed = false; }
  }
  function keepAlive(ms) {
    if (!silentEl || micMode) return;
    try { const p = silentEl.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ok */ }
    G.clearTimeout(silentOff);
    silentOff = G.setTimeout(() => { try { silentEl.pause(); } catch (e) { /* ok */ } }, Math.max(800, ms || 0));
  }

  function ensure() {
    if (ctx) return ctx;
    const AC = G.AudioContext || G.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
    try { ctx.onstatechange = () => Diag().log('audio', 'context ' + ctx.state); } catch (e) { /* ok */ }
    if (G.document && G.document.addEventListener) {
      // iOS parks the sound engine ("suspended" or "interrupted") when the page is in the background or a call comes in
      const wakeUp = () => { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && !(G.document && G.document.hidden)) { try { ctx.resume().catch(() => {}); } catch (e) { /* needs a tap */ } } };
      G.document.addEventListener('visibilitychange', wakeUp);
      G.addEventListener('pageshow', wakeUp);
      G.addEventListener('focus', wakeUp);
    }
    master = ctx.createGain();
    master.gain.value = volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(ctx.destination);
    dry = ctx.createGain(); dry.gain.value = 0.92; dry.connect(master);
    // a small, warm room
    const len = Math.floor(ctx.sampleRate * 1.3);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    send = ctx.createGain(); send.gain.value = 0.22;
    const wet = ctx.createGain(); wet.gain.value = 0.55;
    send.connect(conv); conv.connect(wet); wet.connect(master);
    // a short noise burst for the hammer
    const nl = Math.floor(ctx.sampleRate * 0.06);
    noiseBuf = ctx.createBuffer(1, nl, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nl; i++) nd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / nl, 2);
    for (const k in SPECTRA) {
      const a = SPECTRA[k];
      const real = new Float32Array(a.length + 1);
      const imag = new Float32Array(a.length + 1);
      for (let i = 0; i < a.length; i++) imag[i + 1] = a[i];
      waves[k] = ctx.createPeriodicWave(real, imag);
    }
    return ctx;
  }

  function unlock() {
    session();
    const c = ensure();
    if (!c) return;
    if (c.state !== 'running') { try { c.resume().catch(() => {}); } catch (e) { /* needs a tap */ } }
    prime();
    if (!unlock.done) { // older iOS wants a real buffer played inside the first gesture
      unlock.done = true;
      try {
        const b = c.createBuffer(1, 1, 22050);
        const s = c.createBufferSource();
        s.buffer = b; s.connect(c.destination); s.start(0);
      } catch (e) { /* ignore */ }
    }
  }

  const time = () => (ctx ? ctx.currentTime : performance.now() / 1000);
  const decayTau = (m) => Math.max(0.2, Math.min(3.2, 2.4 * Math.pow(2, -(m - 36) / 24)));

  function makeVoice(m, vel, when, auto) {
    const c = ensure();
    if (!c || c.state === 'closed') return null;
    when = Math.max(when, c.currentTime);
    const f = M.freq(m);
    const w = waves[m < 48 ? 'low' : m < 74 ? 'mid' : 'high'];
    const g = c.createGain();
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 0.4;
    const mix = c.createGain();
    mix.gain.value = 0.5;
    const oscs = [-3, 3].map((cents) => {
      const o = c.createOscillator();
      o.setPeriodicWave(w);
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(mix);
      return o;
    });
    mix.connect(lp); lp.connect(g); g.connect(dry); g.connect(send);
    const peak = 0.34 * (0.3 + 0.7 * vel) * (m < 48 ? 0.9 : m > 84 ? 1.25 : 1);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.005);
    g.gain.setTargetAtTime(0, when + 0.005, decayTau(m));
    lp.frequency.setValueAtTime(Math.min(15000, f * (5 + 11 * vel)), when);
    lp.frequency.setTargetAtTime(Math.max(f * 2.4, 700), when, 0.32);
    oscs.forEach((o) => o.start(when));
    // hammer thump
    const ns = c.createBufferSource();
    ns.buffer = noiseBuf;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = Math.min(5000, f * 3); bp.Q.value = 0.9;
    const ng = c.createGain();
    ng.gain.value = 0.16 * vel;
    ns.connect(bp); bp.connect(ng); ng.connect(g);
    ns.start(when);
    const v = { m, oscs, g, when, auto: !!auto, ended: false, endAt: Infinity, dead: false };
    voices.push(v);
    if (voices.length > 30) {
      const old = voices.find((x) => !x.ended && !x.dead);
      if (old) release(old, c.currentTime, 0.05);
    }
    return v;
  }

  /* start the fade-out of a voice at time `at`. `ended` means "a release is scheduled";
     a later call may only bring the release forward, never push it back. */
  function release(v, at, tau) {
    if (!v || v.dead || !ctx) return;
    at = Math.max(at, ctx.currentTime);
    if (v.ended && at >= v.endAt) return;
    tau = tau || 0.1;
    v.ended = true;
    v.endAt = at;
    held.delete(v);
    v.g.gain.cancelScheduledValues(at);
    v.g.gain.setTargetAtTime(0, at, tau);
    const stopAt = at + tau * 7 + 0.05;
    v.oscs.forEach((o) => { try { o.stop(stopAt); } catch (e) { /* not started yet */ } });
    clearTimeout(v.cleanup);
    v.cleanup = setTimeout(() => { v.dead = true; voices = voices.filter((x) => x !== v); try { v.g.disconnect(); } catch (e) { /* gone */ } }, (stopAt - ctx.currentTime) * 1000 + 100);
  }

  const audio = {
    unlock,
    session,
    keepAlive,
    /* the microphone is (about to be) in use: the phone must stay in "play-and-record" until it is off again */
    micMode(on) { micMode = !!on; session(); if (!on) prime(); },
    info() {
      let type = '', state = '';
      try { const a = G.navigator && G.navigator.audioSession; if (a) { type = a.type; state = a.state || ''; } } catch (e) { /* ok */ }
      return { state: ctx ? ctx.state : 'not started', rate: ctx ? ctx.sampleRate : 0, sessionType: type, sessionState: state, micMode, silentClip: !!silentEl };
    },
    testChord() { unlock(); const t = time() + 0.08; [60, 64, 67, 72].forEach((m, i) => audio.play(m, 0.7, t + i * 0.2, 0.7)); },
    time,
    get ready() { return !!ctx && ctx.state === 'running'; },
    setVolume(v) { volume = v; if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.02); },
    setPedal(on) {
      pedal = !!on;
      if (!pedal) { const at = ctx ? ctx.currentTime : 0; Array.from(held).forEach((v) => release(v, at, 0.14)); }
    },
    get pedal() { return pedal; },

    /* a scheduled note with a known length (backing hand, demos) */
    play(m, dur, when, vel) {
      const v = makeVoice(m, vel == null ? 0.6 : vel, when == null ? time() : when, true);
      if (v) release(v, v.when + dur, 0.13);
      return v;
    },
    /* a key held by the player: down() … up() */
    down(m, vel) {
      unlock();
      return makeVoice(m, vel == null ? 0.75 : vel, time(), false);
    },
    up(v) {
      if (!v || !ctx) return;
      const at = Math.max(ctx.currentTime, v.when + 0.12);
      if (pedal) { held.add(v); return; }
      release(v, at, 0.1);
    },
    click(accent, when) {
      const c = ensure();
      if (!c) return;
      when = Math.max(when || 0, c.currentTime);
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = accent ? 1568 : 1046;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.34, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.07);
      o.connect(g); g.connect(master);
      o.start(when); o.stop(when + 0.09);
    },
    /* silence anything scheduled by the practice engine */
    cancelScheduled() {
      if (!ctx) return;
      const now = ctx.currentTime;
      voices.filter((v) => v.auto && !v.dead).forEach((v) => {
        if (v.when > now + 0.001) { // not sounding yet: it never will
          v.dead = true;
          try { v.g.gain.cancelScheduledValues(0); v.g.gain.setValueAtTime(0, now); } catch (e) { /* ok */ }
          v.oscs.forEach((o) => { try { o.stop(now); } catch (e) { /* ok */ } });
          voices = voices.filter((x) => x !== v);
          setTimeout(() => { try { v.g.disconnect(); } catch (e) { /* gone */ } }, 200);
        } else release(v, now, 0.05);
      });
    },
    stopAll() { const now = ctx ? ctx.currentTime : 0; voices.slice().forEach((v) => release(v, now, 0.05)); },
  };

  Pia.audio = audio;
})(typeof window !== 'undefined' ? window : globalThis);
