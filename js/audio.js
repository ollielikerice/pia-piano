/* audio.js — a small Web Audio piano (no sample files, so it works offline), a metronome click
   and the plumbing that gets sound past the iOS silent switch. */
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

  function ensure() {
    if (ctx) return ctx;
    const AC = G.AudioContext || G.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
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
    try { if (G.navigator && G.navigator.audioSession) G.navigator.audioSession.type = 'playback'; } catch (e) { /* older browsers */ }
    const c = ensure();
    if (!c) return;
    if (c.state !== 'running') c.resume().catch(() => {});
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
