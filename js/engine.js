/* engine.js — the practice engine. Pure logic (no DOM, no real clock): feed it timestamps.
   Handles the beat clock, count-in, Wait Mode, looping, hand selection, the backing hand,
   metronome, matching of played notes to the score, and the end-of-pass statistics. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const EPS = 1e-6;
  const WINDOW = { perfect: 0.075, good: 0.15, ok: 0.28 }; // seconds either side of the beat
  const TIMING_SCORE = { perfect: 1, good: 0.75, ok: 0.5 };

  const measureOf = (t, pickup, mb) => (t < pickup - 1e-9 ? 0 : Math.floor((t - pickup) / mb + 1e-9) + 1);

  function lowerBound(arr, x) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].t < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function groupSteps(notes) {
    const steps = [];
    for (const n of notes) {
      const s = steps[steps.length - 1];
      if (s && Math.abs(s.t - n.t) < 0.03) s.notes.push(n);
      else steps.push({ t: n.t, notes: [n], done: false, hadWrong: false });
    }
    return steps;
  }

  class PracticeEngine {
    constructor(o) {
      this.o = Object.assign({
        hands: 'both', speed: 1, wait: false, backing: true, metronome: false, countIn: true,
        loop: false, range: null, forgiving: false, latencyMs: 0, audio: null, onEvent: null, leadBeats: 0.6,
      }, o);
      const s = this.o.song;
      this.bpm = s.bpm; this.mb = s.mb; this.pulse = s.pulse; this.pickup = s.pickup || 0;
      this.notes = [];
      let id = 0;
      for (const h of ['R', 'L']) {
        for (const n of this.o.arr[h] || []) {
          this.notes.push({ id: id++, t: n.t, d: n.d, m: n.m, h, f: n.f, state: 'pending', first: true, err: 0, cls: null });
        }
      }
      this.notes.sort((a, b) => a.t - b.t || a.m - b.m);
      this.end = this.notes.reduce((e, n) => Math.max(e, n.t + n.d), 0);
      this.maxDur = this.notes.reduce((e, n) => Math.max(e, n.d), 0);
      this.status = 'idle';
      this.beat = 0; this._a0 = 0; this._t0 = 0;
      this.activeSec = 0; this._lastNow = null;
      this.passes = [];
      this.result = null;
      this.configure();
    }

    emit(type, data) { if (this.o.onEvent) this.o.onEvent(type, data); }
    beatDur() { return 60 / (this.bpm * this.o.speed); }
    missBeats() { return WINDOW.ok / this.beatDur(); }

    /* (re)build everything that depends on hands / range / wait / speed */
    configure() {
      const has = (h) => this.notes.some((n) => n.h === h);
      let hs = this.o.hands === 'right' ? ['R'] : this.o.hands === 'left' ? ['L'] : ['R', 'L'];
      hs = hs.filter(has);
      if (!hs.length) hs = ['R', 'L'].filter(has);
      this.playHands = hs;
      const r = this.o.range || { from: 0, to: this.end };
      this.rangeFrom = r.from;
      this.rangeTo = r.to;
      const inRange = (n) => n.t >= this.rangeFrom - EPS && n.t < this.rangeTo - EPS;
      this.play = this.notes.filter((n) => hs.indexOf(n.h) >= 0 && inRange(n));
      this.back = this.o.backing && hs.length === 1 ? this.notes.filter((n) => hs.indexOf(n.h) < 0 && inRange(n)) : [];
      this.ghost = this.notes.filter((n) => hs.indexOf(n.h) < 0);
      this.steps = groupSteps(this.play);
      this._finishBeat();
    }

    _finishBeat() {
      const lastT = this.play.length ? this.play[this.play.length - 1].t : this.rangeFrom;
      this.finishBeat = this.o.wait ? lastT + 0.6 : Math.max(this.rangeTo, lastT + this.missBeats() + 0.05);
      if (!this.o.loop && !this.o.range) this.finishBeat = Math.max(this.finishBeat, this.end + 0.1);
    }

    resetAttempt() {
      for (const n of this.notes) { n.state = 'pending'; n.first = true; n.err = 0; n.cls = null; }
      for (const s of this.steps) { s.done = false; s.hadWrong = false; }
      this.c = { hits: 0, first: 0, wrong: 0, perfect: 0, good: 0, ok: 0, miss: 0, combo: 0, best: 0 };
      this.stepIdx = 0;
      this.missIdx = 0;
    }

    /* ---- transport ---- */
    start(now) {
      this.configure();
      this.resetAttempt();
      this.passes = [];
      this.result = null;
      const cin = this.o.countIn ? this.mb : 0;
      this._a0 = this.rangeFrom - cin;
      this._t0 = now;
      this.beat = this._a0;
      this.status = cin ? 'countin' : 'running';
      this._seekPointers(this._a0);
      this._lastNow = now;
      this.emit('start');
      this._schedule(this._a0, this.beatDur()); // first click / note must not wait for the next frame
    }

    _seekPointers(b) {
      this.bi = lowerBound(this.back, b - 0.02);
      this._tick = Math.ceil((b - this.pickup) / this.pulse - EPS);
      this.missIdx = lowerBound(this.play, b - this.missBeats());
      this.stepIdx = 0;
      while (this.stepIdx < this.steps.length && (this.steps[this.stepIdx].done || this.steps[this.stepIdx].t < b - EPS)) this.stepIdx++;
    }

    pause(now) {
      if (['running', 'countin', 'waiting'].indexOf(this.status) < 0) return;
      this.update(now);
      this._prev = this.status;
      this.status = 'paused';
      if (this.o.audio && this.o.audio.cancelScheduled) this.o.audio.cancelScheduled();
      this.emit('pause');
    }

    resume(now) {
      if (this.status !== 'paused') return;
      this.status = this._prev;
      this._a0 = this.beat;
      this._t0 = now;
      this._lastNow = now;
      this._seekPointers(this.beat);
      this.emit('resume');
      if (this.status === 'running' || this.status === 'countin') this._schedule(this.beat, this.beatDur());
    }

    stop() {
      this.status = 'idle';
      if (this.o.audio && this.o.audio.cancelScheduled) this.o.audio.cancelScheduled();
    }

    setSpeed(speed, now) {
      if (this.status !== 'idle' && this.status !== 'done') {
        this.update(now);
        this._a0 = this.beat;
        this._t0 = now;
      }
      this.o.speed = speed;
      this._finishBeat();
    }

    /* change hands / range / wait / backing … and restart the pass */
    reconfigure(opts, now) {
      Object.assign(this.o, opts);
      if (this.o.audio && this.o.audio.cancelScheduled) this.o.audio.cancelScheduled();
      this.start(now);
    }

    /* ---- per-frame update ---- */
    update(now) {
      const st = this.status;
      if (st === 'idle' || st === 'paused' || st === 'done') return;
      const bd = this.beatDur();
      if (this._lastNow != null && (this.status === 'running' || this.status === 'waiting')) {
        this.activeSec += Math.min(0.25, Math.max(0, (now - this._lastNow) / 1000));
      }
      this._lastNow = now;
      let b = st === 'waiting' ? this._a0 : this._a0 + (now - this._t0) / 1000 / bd;
      if (this.status === 'countin' && b >= this.rangeFrom - EPS) {
        this.status = 'running';
        this.emit('go');
      }
      if (this.o.wait && this.status === 'running') {
        const step = this.steps[this.stepIdx];
        if (step && !step.done && b >= step.t - EPS) {
          b = step.t;
          this.status = 'waiting';
          this._a0 = b;
          this._t0 = now;
          this.emit('wait', step);
        }
      }
      this.beat = b;
      if (this.status === 'running' || this.status === 'countin') this._schedule(b, bd);

      if (!this.o.wait && this.status === 'running') {
        const mb = this.missBeats();
        while (this.missIdx < this.play.length && b - this.play[this.missIdx].t > mb) {
          const n = this.play[this.missIdx++];
          if (n.state === 'pending') {
            n.state = 'miss';
            this.c.miss++;
            this.c.combo = 0;
            this.emit('miss', n);
          }
        }
      }

      const noNotes = this.play.length === 0;
      const allDone = this.o.wait && this.stepIdx >= this.steps.length;
      if (this.status === 'running' && (noNotes || (b >= this.finishBeat - EPS && (!this.o.wait || allDone)))) {
        if (this.o.loop && !noNotes) this._wrap(now);
        else this._finish();
      }
    }

    _wrap(now) {
      this.passes.push(this.stats());
      this.emit('loop', this.passes[this.passes.length - 1]);
      this.resetAttempt();
      this._a0 = this.rangeFrom;
      this._t0 = now;
      this.beat = this._a0;
      this.status = 'running';
      this._seekPointers(this._a0);
      if (this.o.audio && this.o.audio.cancelScheduled) this.o.audio.cancelScheduled();
    }

    _finish() {
      this.status = 'done';
      this.result = this.stats();
      this.passes.push(this.result);
      this.emit('done', this.result);
    }

    /* audio look-ahead: backing hand + metronome */
    _schedule(b, bd) {
      const au = this.o.audio;
      if (!au) return;
      let max = b + 0.14 / bd;
      if (this.o.wait) {
        const s = this.steps[this.stepIdx];
        if (s && !s.done) max = Math.min(max, s.t - 1e-4);
      }
      const at = (beat) => au.time() + Math.max(0, (beat - b) * bd);
      while (this.bi < this.back.length && this.back[this.bi].t < max) {
        const n = this.back[this.bi++];
        if (n.t < b - 0.05) continue;
        au.play(n.m, Math.max(0.12, n.d * bd * 0.92), at(n.t), 0.5);
      }
      const per = Math.max(1, Math.round(this.mb / this.pulse));
      while (this.pickup + this._tick * this.pulse < max) {
        const tb = this.pickup + this._tick * this.pulse;
        const countIn = tb < this.rangeFrom - EPS;
        if (tb >= b - 0.05 && (this.o.metronome || countIn)) {
          au.click((((this._tick % per) + per) % per) === 0, at(Math.max(tb, b)));
        }
        this._tick++;
      }
    }

    /* ---- input ---- */
    _matches(n, midi) { return this.o.forgiving ? (n.m - midi) % 12 === 0 : n.m === midi; }

    _beatAt(now) {
      if (this.status === 'waiting') return this._a0;
      if (this.status === 'running' || this.status === 'countin') return this._a0 + (now - this._t0) / 1000 / this.beatDur();
      return this.beat;
    }

    noteOn(midi, now) {
      if (this.status !== 'running' && this.status !== 'waiting') return { kind: 'free' };
      const bd = this.beatDur();
      if (this.o.wait) {
        const step = this.steps[this.stepIdx];
        if (!step) return { kind: 'free' };
        const b = this._beatAt(now);
        if (this.status !== 'waiting' && b < step.t - this.o.leadBeats) return { kind: 'early' };
        const n = step.notes.find((x) => x.state === 'pending' && this._matches(x, midi));
        if (n) {
          n.state = 'hit';
          n.first = !step.hadWrong;
          n.cls = n.first ? 'perfect' : 'ok';
          this.c.hits++;
          if (n.first) { this.c.first++; this.c.combo++; this.c.best = Math.max(this.c.best, this.c.combo); } else this.c.combo = 0;
          if (step.notes.every((x) => x.state === 'hit')) {
            step.done = true;
            this.stepIdx++;
            if (this.status === 'waiting') { this.status = 'running'; this._a0 = step.t; this._t0 = now; }
          }
          this.emit('hit', { note: n, first: n.first, step });
          return { kind: 'hit', note: n, first: n.first };
        }
        if (step.notes.some((x) => x.state === 'hit' && this._matches(x, midi))) return { kind: 'dup' };
        step.hadWrong = true;
        this.c.wrong++;
        this.c.combo = 0;
        this.emit('wrong', { midi });
        return { kind: 'wrong', midi };
      }
      // rhythm mode
      const b = this._beatAt(now) - this.o.latencyMs / 1000 / bd;
      const win = WINDOW.ok / bd;
      let best = null, bestErr = Infinity;
      for (let i = lowerBound(this.play, b - win); i < this.play.length && this.play[i].t <= b + win; i++) {
        const n = this.play[i];
        if (n.state !== 'pending' || !this._matches(n, midi)) continue;
        const e = Math.abs(b - n.t);
        if (e < bestErr) { best = n; bestErr = e; }
      }
      if (best) {
        const errSec = (b - best.t) * bd;
        const a = Math.abs(errSec);
        const cls = a <= WINDOW.perfect ? 'perfect' : a <= WINDOW.good ? 'good' : 'ok';
        best.state = 'hit'; best.err = errSec; best.cls = cls;
        this.c[cls]++; this.c.hits++; this.c.combo++;
        this.c.best = Math.max(this.c.best, this.c.combo);
        this.emit('hit', { note: best, cls, errSec });
        return { kind: 'hit', note: best, cls, errSec };
      }
      // a second detection of a note that was just hit (an echo, a double trigger) is not a mistake
      for (let i = lowerBound(this.play, b - win - 0.5); i < this.play.length && this.play[i].t <= b + win; i++) {
        const n = this.play[i];
        if (n.state === 'hit' && this._matches(n, midi) && Math.abs(b - n.t) <= win + 0.5) return { kind: 'dup' };
      }
      this.c.wrong++;
      this.c.combo = 0;
      this.emit('wrong', { midi });
      return { kind: 'wrong', midi };
    }

    /* ---- read-outs for the screen ---- */
    // notes overlapping [b0, b1] (all hands), for drawing
    visible(b0, b1) {
      const out = [];
      for (let i = lowerBound(this.notes, b0 - this.maxDur - 0.01); i < this.notes.length; i++) {
        const n = this.notes[i];
        if (n.t > b1) break;
        if (n.t + n.d >= b0) out.push(n);
      }
      return out;
    }

    // keys the player should be pressing now or very soon
    targets() {
      const out = [];
      if (this.status === 'waiting') {
        const s = this.steps[this.stepIdx];
        if (s) for (const n of s.notes) if (n.state === 'pending') out.push(n);
        return out;
      }
      if (this.status !== 'running' && this.status !== 'countin') return out;
      const b = this.beat;
      const ahead = this.o.wait ? this.o.leadBeats : 0.35;
      for (let i = lowerBound(this.play, b - this.maxDur - 0.01); i < this.play.length; i++) {
        const n = this.play[i];
        if (n.t > b + ahead) break;
        if (n.state === 'pending' && n.t + n.d >= b - 0.05) out.push(n);
      }
      return out;
    }

    /* The exact notes the player may be playing about now, as a Set of MIDI numbers. The microphone looks mainly for
       these, which is what makes it accurate. In Wait Mode that is the step being waited for; otherwise every
       pending note from a little late (sound takes a moment to be recognised) to a little early. */
    expecting(lateSec) {
      const out = new Set();
      const stt = this.status;
      if (stt !== 'running' && stt !== 'waiting' && stt !== 'countin') return out;
      if (this.o.wait) {
        const s = this.steps[this.stepIdx];
        if (s) for (const n of s.notes) if (n.state === 'pending') out.add(n.m);
        return out;
      }
      const bd = this.beatDur(), b = this.beat;
      const from = b - (WINDOW.ok + (lateSec == null ? 0.2 : lateSec)) / bd, to = b + 0.5;
      for (let i = lowerBound(this.play, from); i < this.play.length && this.play[i].t <= to; i++) {
        const n = this.play[i];
        if (n.state === 'pending') out.add(n.m);
      }
      return out;
    }

    countInNumber() {
      if (this.status !== 'countin') return 0;
      return Math.min(Math.round(this.mb / this.pulse), Math.floor((this.beat - (this.rangeFrom - this.mb)) / this.pulse + EPS) + 1);
    }

    stats() {
      const total = this.play.length;
      let hits = 0, first = 0, tsum = 0;
      const per = {};
      for (const n of this.play) {
        const k = measureOf(n.t, this.pickup, this.mb);
        const p = per[k] || (per[k] = { n: 0, bad: 0 });
        p.n++;
        if (n.state === 'hit') {
          hits++;
          if (n.first) first++; else p.bad++;
          tsum += TIMING_SCORE[n.cls] || 1;
        } else p.bad++;
      }
      const wrong = this.c.wrong;
      const wait = !!this.o.wait;
      const acc = total ? (wait ? first / total : hits / (total + wrong)) : 0;
      const rhythm = wait ? null : hits ? (tsum / hits) * 100 : 0;
      const overall = acc * 100 * (wait ? 1 : 0.6 + 0.4 * (rhythm / 100));
      const stars = overall >= 90 ? 3 : overall >= 75 ? 2 : overall >= 50 ? 1 : 0;
      let esum = 0, en = 0;
      if (!wait) for (const n of this.play) if (n.state === 'hit') { esum += n.err; en++; }
      const weak = Object.keys(per).map(Number)
        .filter((k) => per[k].n && per[k].bad / per[k].n >= 0.34)
        .sort((a, b) => per[b].bad / per[b].n - per[a].bad / per[a].n || a - b);
      return {
        total, hits, first, wrong, miss: this.c.miss, perfect: this.c.perfect, good: this.c.good, ok: this.c.ok,
        accuracy: acc * 100, rhythm, overall, stars, perMeasure: per, weak, wait, bestCombo: this.c.best,
        seconds: this.activeSec, hands: this.playHands.join(''), speed: this.o.speed, meanErr: en ? esum / en : 0,
      };
    }
  }

  Pia.PracticeEngine = PracticeEngine;
  Pia.measureOf = measureOf;
})(typeof window !== 'undefined' ? window : globalThis);
