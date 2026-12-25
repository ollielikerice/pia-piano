/* coach.js — the teacher. Three jobs:
   1. Lesson: plans an adaptive "Learn with Pia" session and adjusts it after every pass.
   2. Ask: answers piano questions from a built-in knowledge base, or from Claude if you add your own key.
   3. Voice and feedback: spoken tips and the end-of-session recap. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const NAME = () => (Pia.config && Pia.config.coach) || 'Pia';

  /* =========================== 1. adaptive lesson =========================== */
  const PASS = { wait: 75, rhythm: 65, final: 60 };
  let stepId = 0;

  class Lesson {
    /* arr: Songs.arrangement(...) result (needs .bars, .song, .R, .L); o: { hands, levels, mic, mastered } */
    constructor(arr, o) {
      o = o || {};
      this.arr = arr;
      this.song = arr.song;
      this.mic = !!o.mic;
      this.alwaysWait = o.wait === true; // the learner keeps Wait Mode on: every step waits
      this.bars = arr.bars;
      const hasR = arr.R.length > 0, hasL = arr.L.length > 0;
      let hands = o.hands || 'both';
      if (hands === 'both' && !(hasR && hasL)) hands = hasR ? 'right' : 'left';
      if (hands === 'right' && !hasR) hands = 'left';
      if (hands === 'left' && !hasL) hands = 'right';
      this.hands = hands;
      this.leftEasy = !o.levels || o.levels.L === 'easy';
      this.fails = {};
      this.weak = [];
      this.log = [];
      this.high = {};
      this.idx = 0;
      this.steps = o.mastered ? this._mastered() : this._build();
      this.started = Date.now();
    }

    _step(kind, hands, a, b, speed, title, extra) {
      const lesson = this;
      const s = Object.assign({ id: ++stepId, key: kind + hands + a + '-' + b, kind, hands, from: a, to: b, speed, _title: title }, extra || {});
      // with Wait Mode on, an "In time" step is the same piece at a quicker pace, so it is not called that
      Object.defineProperty(s, 'title', { enumerable: true, get() { return lesson.alwaysWait && s.kind === 'rhythm' ? s._title.replace(/^In time\b/, 'Quicker') : s._title; } });
      return s;
    }
    setWait(v) { this.alwaysWait = !!v; }
    _label(a, b) { return a === b ? 'bar ' + a : 'bars ' + a + '–' + b; }

    _chunks() {
      const n = this.bars, size = n <= 4 ? n : 4;
      const out = [];
      for (let a = 1; a <= n; a += size) out.push([a, Math.min(n, a + size - 1)]);
      if (out.length > 1) {
        const last = out[out.length - 1];
        if (last[1] - last[0] + 1 < 2) { out.pop(); out[out.length - 1][1] = last[1]; }
      }
      return out;
    }

    _build() {
      const S = [];
      const chunks = this._chunks();
      const both = this.hands === 'both';
      const first = this.hands === 'left' ? 'left' : 'right';
      chunks.forEach(([a, b]) => {
        const L = this._label(a, b);
        if (both) {
          S.push(this._step('wait', 'right', a, b, 0.75, 'Right hand, ' + L));
          if (!this.leftEasy) S.push(this._step('wait', 'left', a, b, 0.75, 'Left hand, ' + L));
          S.push(this._step('wait', 'both', a, b, 0.75, 'Both hands, ' + L));
          S.push(this._step('rhythm', 'both', a, b, 0.85, 'In time, ' + L));
        } else {
          S.push(this._step('wait', first, a, b, 0.75, 'Learn ' + L));
          S.push(this._step('rhythm', first, a, b, 0.9, 'In time, ' + L));
        }
      });
      const h = both ? 'both' : first;
      if (chunks.length > 1) {
        for (let i = 0; i + 1 < chunks.length; i += 2) {
          const a = chunks[i][0], b = chunks[i + 1][1];
          S.push(this._step('rhythm', h, a, b, 0.9, 'Joining ' + this._label(a, b), { join: true }));
        }
        if (chunks.length > 2) S.push(this._step('rhythm', h, 1, this.bars, 0.9, 'The whole song, a little slower', { join: true }));
      }
      S.push(this._step('rhythm', h, 1, this.bars, 1, 'Full speed', { final: true }));
      return S;
    }

    _mastered() {
      const h = this.hands;
      return [this._step('rhythm', h, 1, this.bars, 1, 'Full run', { final: true, first: true })];
    }

    current() { return this.steps[this.idx] || null; }
    progress() { return Math.min(1, this.idx / Math.max(1, this.steps.length)); }

    /* beats covered by a step */
    range(step) {
      const pk = this.song.pickup || 0, mb = this.song.mb;
      const from = step.from === 1 ? 0 : pk + (step.from - 1) * mb;
      const to = step.to >= this.bars ? this.arr.end + 0.001 : pk + step.to * mb;
      return { from, to };
    }

    /* engine options for a step */
    engineOpts(step) {
      return {
        hands: step.hands,
        wait: this.alwaysWait || step.kind === 'wait',
        speed: step.speed,
        range: this.range(step),
        loop: false,
        backing: !this.mic,
        metronome: false,
        countIn: step.kind === 'rhythm' && !this.alwaysWait,
        forgiving: this.mic,
      };
    }

    intro() {
      const s = this.current();
      if (!s) return '';
      if (s.first) return pick(["Let's see how it goes at full speed.", "A full run first. I'll listen for the bars that need work."]);
      return "We'll go in small pieces. First: " + s.title.toLowerCase() + '. The notes wait for you, so take your time.';
    }

    describe(step) {
      if (step.kind === 'wait') return 'The notes wait for you. Play each one when you are ready.';
      if (this.alwaysWait) return 'The notes still wait for you, just at a quicker pace.';
      return step.final ? 'Keep a steady beat and play it through.' : 'Now with the beat. Stay with the count-in.';
    }

    /* stats from the engine's 'done' → what happens next */
    report(stats) {
      const step = this.current();
      if (!step) return { done: true, pass: true, message: '', next: null };
      // a pass played in Wait Mode is scored on first-try notes only, which runs higher than notes plus timing
      const need = stats.wait ? (step.final ? PASS.final + 10 : PASS.wait) : PASS[step.final ? 'final' : step.kind];
      const score = stats.overall;
      const pass = score >= need;
      this.log.push({ title: step.title, kind: step.kind, score, pass, weak: stats.weak });
      let message = '';
      let tone = 'ok';

      if (pass) {
        this.fails[step.key] = 0;
        this.high[step.key] = score;
        const nx = this.steps[this.idx + 1];
        message = score >= 92 ? pick(['Clean. That was easy for you.', 'Lovely. No hesitation there.', 'That was spot on.']) : pick(['Good. That works.', 'Nice and steady.', 'Well done. On we go.']);
        tone = score >= 92 ? 'great' : 'ok';
        if (nx && !nx.final) {
          // when both hands apart were clean, the "together, but slowly" pass adds little
          const prevR = this.high['wait' + 'right' + step.from + '-' + step.to];
          const prevL = this.high['wait' + 'left' + step.from + '-' + step.to];
          if (nx.kind === 'wait' && nx.hands === 'both' && step.kind === 'wait' && step.hands !== 'both' && score >= 92 && (this.leftEasy ? prevR >= 92 : prevR >= 92 && prevL >= 92)) {
            this.steps.splice(this.idx + 1, 1);
            message += ' You are ready to skip ahead.';
          } else if (score >= 96 && nx.speed < 1) nx.speed = Math.min(1, +(nx.speed + 0.1).toFixed(2));
        }
        this.idx++;
      } else if (step.first) {
        // the opening full run went badly: work on the weak bars piece by piece, then come back
        const weak = (stats.weak || []).filter((b) => b > 0);
        this.steps = this._build().filter((x) => x.final || (!x.join && (!weak.length || weak.some((b) => b >= x.from && b <= x.to))));
        this.idx = 0;
        this.fails = {};
        this._revisited = true;
        message = weak.length ? "Let's work on bars " + weak.slice(0, 4).join(', ') + ' first, then come back to the whole song.' : "Let's go through it piece by piece.";
        const nx = this.current();
        return { pass: false, tone: 'split', message, next: nx, done: !nx, score };
      } else {
        const n = (this.fails[step.key] = (this.fails[step.key] || 0) + 1);
        tone = 'retry';
        const len = step.to - step.from + 1;
        if (n === 1) {
          const slower = Math.max(0.5, +(step.speed - 0.1).toFixed(2));
          message = slower < step.speed ? pick(["Let's try that again, a little slower.", 'Close. One more go, slightly slower.']) : pick(['Close. One more go.', "Let's run it once more."]);
          step.speed = slower;
          tone = 'slow';
        } else if (n === 2) {
          if (len > 2) {
            const mid = step.from + Math.floor(len / 2) - 1;
            const A = this._step('wait', step.hands, step.from, mid, 0.6, 'Smaller piece, ' + this._label(step.from, mid));
            const B = this._step('wait', step.hands, mid + 1, step.to, 0.6, 'Smaller piece, ' + this._label(mid + 1, step.to));
            this.steps.splice(this.idx, 0, A, B);
            message = "Let's break it into two smaller pieces first.";
            tone = 'split';
          } else if (step.hands === 'both') {
            const R = this._step('wait', 'right', step.from, step.to, 0.6, 'Right hand alone, ' + this._label(step.from, step.to));
            const L = this._step('wait', 'left', step.from, step.to, 0.6, 'Left hand alone, ' + this._label(step.from, step.to));
            this.steps.splice(this.idx, 0, R, L);
            message = "Let's give each hand its own turn.";
            tone = 'split';
          } else if (step.kind === 'rhythm' && !this.alwaysWait) {
            this.steps.splice(this.idx, 0, this._step('wait', step.hands, step.from, step.to, 0.6, 'Note by note, ' + this._label(step.from, step.to)));
            message = "Let's go note by note before we add the beat.";
            tone = 'split';
          } else {
            step.speed = Math.max(0.5, +(step.speed - 0.15).toFixed(2));
            message = "Slower again. Accuracy first, speed later.";
            tone = 'slow';
          }
        } else {
          // third miss: park it and come back later
          (stats.weak && stats.weak.length ? stats.weak : [step.from]).forEach((b) => { if (b > 0 && this.weak.indexOf(b) < 0) this.weak.push(b); });
          message = step.final ? "That's a wrap for today. This one needs another day." : "We'll come back to this part later.";
          tone = 'later';
          this.idx++;
          if (step.final) this.idx = this.steps.length;
        }
      }
      // before the last step, revisit parked bars once
      const upcoming = this.steps[this.idx];
      if (upcoming && upcoming.final && this.weak.length && !this._revisited) {
        this._revisited = true;
        const groups = [];
        this.weak.slice().sort((a, b) => a - b).forEach((b) => {
          const g = groups[groups.length - 1];
          if (g && b - g[1] <= 1) g[1] = b; else groups.push([b, b]);
        });
        const extra = groups.slice(0, 3).map(([a, b]) => this._step('wait', this.hands === 'both' ? 'both' : this.hands, a, Math.max(b, Math.min(this.bars, a + 1)), 0.65, 'Weak spot, ' + this._label(a, Math.max(b, Math.min(this.bars, a + 1)))));
        this.steps.splice(this.idx, 0, ...extra);
        message += ' Before the finish, one more look at the tricky bars.';
        this.weak = [];
        extra.forEach((s) => { s.revisit = true; });
      }
      // a revisited step that still fails is dropped quietly: no endless loops
      const next = this.current();
      return { pass, tone, message, next, done: !next, score };
    }

    summary() {
      const minutes = Math.max(1, Math.round((Date.now() - this.started) / 60000));
      return { steps: this.log.length, passed: this.log.filter((l) => l.pass).length, weak: this.weak.slice(), minutes };
    }
  }

  /* =========================== 3. feedback text =========================== */
  const stars = (n) => (n >= 3 ? 'Three stars.' : n === 2 ? 'Two stars.' : n === 1 ? 'One star.' : 'No stars yet.');

  function recap(st, ctx) {
    ctx = ctx || {};
    const lines = [];
    let head;
    if (st.overall >= 90) head = pick(['That was excellent.', 'Beautifully played.', 'Clean and confident.']);
    else if (st.overall >= 75) head = pick(['Really good.', 'That sounded solid.', 'Nicely done.']);
    else if (st.overall >= 50) head = pick(['A good start.', 'You are getting there.', 'Progress. Keep going.']);
    else head = pick(["That's a tough one, and that's fine.", "Everyone starts here.", 'Slow and steady wins this.']);
    if (st.wait) {
      lines.push(Math.round(st.accuracy) + '% of the notes were right on the first try.');
    } else {
      lines.push('Notes ' + Math.round(st.accuracy) + '% right, timing ' + Math.round(st.rhythm || 0) + '%.');
      const ms = Math.round((st.meanErr || 0) * 1000);
      if (ms > 45) lines.push('You tend to play a touch late. Count the beat out loud or turn the metronome on.');
      else if (ms < -45) lines.push('You tend to play a touch early. Wait for the note to reach the red line.');
      else if (st.rhythm != null && st.rhythm >= 85) lines.push('Your timing is steady.');
    }
    if (st.weak && st.weak.length) {
      const w = st.weak.filter((b) => b > 0).slice(0, 4);
      if (w.length) lines.push(w.length === 1 ? 'Bar ' + w[0] + ' needs the most work. Try it on its own in Wait Mode, hands apart.' : 'Bars ' + w.join(', ') + ' need the most work. Try them on their own in Wait Mode, hands apart.');
    } else if (st.overall >= 75) lines.push('No weak bars this time.');
    if (st.wrong > 4 && st.accuracy < 80) lines.push('Slow it down to 70% and aim for no wrong notes before speeding up.');
    return { headline: head, lines, spoken: head + ' ' + lines.join(' ') + ' ' + stars(st.stars) };
  }

  /* =========================== speech =========================== */
  /* Pia's voice. A web page can only pick a voice, a rate and a pitch, so "expressivity" is built here:
     the text is cut into sentences and clauses, and each piece is spoken with its own pitch, pace and
     pause. The voice rises on questions, settles at the end of statements and breathes between ideas.
     Pace and expressivity each have five levels, like Siri's sliders. */
  const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|wobble|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|zarvox)\b/i;
  const OLDER = /\b(fred|junior|kathy|ralph|princess|compact)\b/i;
  const NICE = /\b(samantha|ava|allison|susan|zoe|serena|karen|moira|tessa|aria|jenny|libby|sonia|emma|nicky|evan|daniel|google us english|google uk english female)\b/i;
  const RICH = /\b(premium|enhanced|natural|neural|siri|studio|wavenet|online)\b/i;
  const lvl = (v) => Math.max(1, Math.min(5, Math.round(+v) || 3));
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

  function splitSentences(text) {
    const out = [];
    let cur = '';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      cur += c;
      if (c !== '.' && c !== '!' && c !== '?') continue;
      const next = text[i + 1];
      if (c === '.' && /\d/.test(text[i - 1] || '') && /\d/.test(next || '')) continue; // 7.5 is not a sentence end
      if (next === undefined || next === ' ' || next === '"' || next === '\u201d' || next === ')') {
        let j = i + 1;
        while (text[j] === '"' || text[j] === '\u201d' || text[j] === ')') { cur += text[j]; j++; }
        i = j - 1;
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function splitClauses(s, e) {
    if (e <= 2) return [s];
    const words = s.split(' ').length;
    if (words < (e === 3 ? 12 : 7)) return [s];
    const segs = s.match(/[^,;:]+[,;:]?\s*/g) || [s];
    const out = [];
    for (const seg of segs) {
      const t = seg.trim();
      if (!t) continue;
      // a scrap of fewer than three words is glued to its neighbour, never spoken alone
      if (out.length && (out[out.length - 1].split(' ').length < 3 || t.split(' ').length < 3)) out[out.length - 1] += ' ' + t;
      else out.push(t);
    }
    if (out.length < 2) return [s];
    if (e === 3 && out.length > 2) { // one gentle break, nearest the middle
      const counts = out.map((t) => t.split(' ').length);
      let best = 1, bd = Infinity, acc = 0;
      for (let i = 0; i < out.length - 1; i++) { acc += counts[i]; const d = Math.abs(words / 2 - acc); if (d < bd) { bd = d; best = i + 1; } }
      return [out.slice(0, best).join(' '), out.slice(best).join(' ')];
    }
    return out;
  }

  const Diag = () => Pia.Diag || { log() {} };
  const defaultLang = () => { const l = String((G.navigator && G.navigator.language) || 'en-US').replace('_', '-'); return /^en/i.test(l) ? l : 'en-US'; };

  const Speech = {
    ok: !!(G.speechSynthesis && G.SpeechSynthesisUtterance),
    unlocked: false,   // the phone has confirmed that this page may speak
    state: 'idle',     // idle | waiting | speaking | stuck
    trouble: '',       // what went wrong the last time: '' | 'blocked' (needs a tap first) | 'nostart' (the phone never began) | 'failed'
    last: '',          // the last thing the speech engine reported, for the Audio check
    PACE: ['Slowest', 'Slow', 'Normal', 'Quick', 'Quickest'],
    EXPR: ['Flat', 'Calm', 'Natural', 'Expressive', 'Very expressive'],
    RATES: [0.8, 0.9, 1, 1.12, 1.25],
    _tok: 0, _timer: 0, _wd: 0, _sw: 0, _speaking: false, _probe: null, _probeT: 0, _probeAt: 0, _bad: {},

    /* the microphone must not mistake the coach's voice for a note on the piano */
    _hush(ms) { try { if (Pia.Mic && Pia.Mic.running) Pia.Mic.mute(ms); } catch (e) { /* no microphone */ } },
    _emit(state) { Speech.state = state; try { if (Pia.bus) Pia.bus.emit('speech', { state, trouble: Speech.trouble }); } catch (e) { /* ok */ } },
    /* some iPhones silence the microphone while a voice speaks; the microphone checks itself afterwards */
    _after() { try { if (Pia.Mic && Pia.Mic.running && Pia.Mic.afterSpeech) Pia.Mic.afterSpeech(); } catch (e) { /* no microphone */ } },

    /* An iPhone lets a page speak only after a finished tap (touchend or click, not the first touch). So a silent test word
       is tried on every tap until the phone confirms it by starting to speak it. */
    unlock() {
      if (!Speech.ok || Speech.unlocked) return;
      const now = G.performance.now();
      // a test word that has not even started after a moment was ignored: let the next tap try again instead of waiting for it
      if (Speech._probe && now - Speech._probeAt < 400) return;
      Speech._probe = null; G.clearTimeout(Speech._probeT);
      Speech._probeAt = now;
      let u;
      try { u = new G.SpeechSynthesisUtterance('a'); } catch (e) { return; }
      u.volume = 0; u.rate = 2; u.lang = defaultLang();
      const settle = (good, why) => {
        if (Speech._probe !== u) return;
        Speech._probe = null;
        G.clearTimeout(Speech._probeT);
        if (good) Speech.unlocked = true;
        Speech.last = 'unlock ' + (good ? 'ok' : 'failed') + ' (' + why + ')';
        Diag().log('speech', Speech.last);
      };
      u.onstart = () => settle(true, 'start');
      u.onend = () => settle(true, 'end');
      u.onerror = (e) => settle(false, (e && e.error) || 'error');
      Speech._probe = u;
      Speech._probeT = G.setTimeout(() => settle(false, 'no answer'), 2500);
      try { G.speechSynthesis.speak(u); } catch (e) { settle(false, 'threw'); }
    },

    settings() {
      const s = (Pia.Store && Pia.Store.get().settings) || {};
      return { id: s.voiceName || '', pace: lvl(s.voicePace), expr: lvl(s.voiceExpr), on: s.voice !== false };
    },

    /* the English voices this device offers, best first (novelty voices left out) */
    voices() {
      if (!Speech.ok) return [];
      let all = [];
      try { all = G.speechSynthesis.getVoices() || []; } catch (e) { return []; }
      return all.filter((v) => /^en([-_]|$)/i.test(v.lang || '') && !NOVELTY.test(v.name || ''))
        .sort((a, b) => Speech.score(b) - Speech.score(a) || String(a.name).localeCompare(String(b.name)));
    },
    score(v) {
      const loc = ((G.navigator && G.navigator.language) || 'en-US').replace('_', '-').toLowerCase();
      const want = /^en/.test(loc) ? loc : 'en-us';
      let s = String(v.lang || '').replace('_', '-').toLowerCase() === want ? 4 : 2;
      if (RICH.test(v.name)) s += 3;
      if (NICE.test(v.name)) s += 2;
      if (OLDER.test(v.name)) s -= 5;
      if (v.localService) s += 0.5;
      if (v.default) s += 0.25;
      return s;
    },
    id: (v) => v.voiceURI || v.name,
    label: (v) => { const l = String(v.lang || '').replace('_', '-'); return /\(/.test(v.name) ? v.name + ', ' + l : v.name + ' (' + l + ')'; },
    pick(id) {
      const list = Speech.voices();
      if (id) { const v = list.find((x) => Speech.id(x) === id); if (v) return v; }
      return list[0] || null;
    },
    onVoices(cb) {
      const syn = Speech.ok && G.speechSynthesis;
      if (!syn || !syn.addEventListener) return () => {};
      syn.addEventListener('voiceschanged', cb);
      return () => syn.removeEventListener('voiceschanged', cb);
    },

    /* text → [{ text, pitch, rate, gap }]; gap = extra pause in ms after the piece */
    plan(text, expr, rate) {
      const e = lvl(expr), x = (e - 1) / 4, A = 0.17 * x;
      rate = rate || 1;
      const clean = String(text || '').replace(/(\d)\s*[\u2013\u2014-]\s*(\d)/g, '$1 to $2').replace(/[\u2013\u2014]/g, ', ').replace(/[*_`#]/g, '').replace(/[ \t]+/g, ' ');
      const chunks = [];
      const paras = clean.split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
      paras.forEach((para, pi) => {
        const sents = splitSentences(para);
        sents.forEach((sent, si) => {
          const kind = /\?["\u201d)]*$/.test(sent) ? 'q' : /!["\u201d)]*$/.test(sent) ? 'x' : 's';
          const parts = splitClauses(sent, e);
          parts.forEach((t, ci) => {
            const first = ci === 0, last = ci === parts.length - 1;
            let pitch = 1, r = 1;
            if (parts.length === 1) {
              pitch += kind === 'q' ? 0.6 * A : kind === 'x' ? 0.7 * A : si === 0 ? 0.3 * A : -0.1 * A;
              if (kind === 'x') r += 0.04 * x;
            } else if (first) pitch += 0.55 * A;
            else if (!last) { pitch += (ci % 2 ? -0.1 : 0.25) * A; r += 0.03 * x; }
            else { pitch += kind === 'q' ? 0.9 * A : kind === 'x' ? 0.3 * A : -0.55 * A; if (kind === 's') r -= 0.06 * x; }
            const within = last ? 0 : e > 2 ? Math.round(25 + 120 * x) : 0;
            const sentEnd = last ? (e === 1 ? 0 : Math.round(40 + 220 * x)) : 0;
            const paraEnd = last && si === sents.length - 1 && pi < paras.length - 1 ? 180 : 0;
            chunks.push({ text: t, pitch: +clampN(pitch, 0.6, 1.6).toFixed(3), rate: +clampN(rate * r, 0.5, 2).toFixed(3), gap: within + sentEnd + paraEnd });
          });
        });
      });
      return chunks;
    },

    say(text, o) {
      o = o || {};
      if (!Speech.ok || !text) return;
      const cfg = Speech.settings();
      if (!cfg.on && !o.force) return;
      // a phone that silences the microphone whenever Pia speaks: the words stay on screen and the voice waits
      if (!o.force && Pia.Mic && Pia.Mic.running && Pia.Mic.voiceBlocked) return;
      const syn = G.speechSynthesis;
      const busy = Speech._speaking || syn.speaking || syn.pending;
      Speech.stop();
      const chunks = Speech.plan(text, cfg.expr, Speech.RATES[cfg.pace - 1]);
      if (!chunks.length) return;
      let voice = Speech.pick(cfg.id);
      if (voice && Speech._bad[Speech.id(voice)]) voice = null; // this voice never started on this phone: use the phone's own default
      const tok = ++Speech._tok;
      Speech._speaking = true;
      Speech.trouble = '';
      const total = chunks.reduce((t, c) => t + (c.text.length / (13 * c.rate)) * 1000 + c.gap + 300, 600);
      Speech._hush(total);
      if (Pia.audio && Pia.audio.keepAlive) Pia.audio.keepAlive(total + 1500);
      Diag().log('speech', 'say ' + chunks.length + ' piece(s)' + (voice ? ' with ' + voice.name : ' with the default voice') + ' (unlocked: ' + Speech.unlocked + ')');
      Speech._emit('waiting');
      let i = 0;
      const next = () => {
        if (tok !== Speech._tok || i >= chunks.length) return;
        const c = chunks[i++];
        let done = false, started = false, failedVoice = '';
        const finish = () => {
          if (done || tok !== Speech._tok) return;
          done = true;
          G.clearTimeout(Speech._wd); G.clearTimeout(Speech._sw);
          if (i >= chunks.length) { Speech._speaking = false; Speech._hush(450); if (Speech.state !== 'stuck') Speech._emit('idle'); Speech._after(); }
          Speech._timer = G.setTimeout(next, c.gap);
        };
        const attempt = (useVoice) => {
          if (done || tok !== Speech._tok) return;
          let live = true; // becomes false when this try is given up on, so its late events are ignored
          try {
            const u = new G.SpeechSynthesisUtterance(c.text);
            if (useVoice && voice) { u.voice = voice; if (voice.lang) u.lang = voice.lang; } else u.lang = defaultLang();
            u.rate = c.rate; u.pitch = c.pitch; u.volume = 1;
            u.onstart = () => {
              if (!live || tok !== Speech._tok) return;
              if (!started) Diag().log('speech', 'started' + (failedVoice ? ' (default voice)' : ''));
              started = true; Speech.unlocked = true; Speech.trouble = ''; Speech.last = 'speaking';
              if (failedVoice) { Speech._bad[failedVoice] = true; failedVoice = ''; }
              G.clearTimeout(Speech._sw);
              if (Speech.state !== 'speaking') Speech._emit('speaking');
            };
            u.onend = () => { if (!live) return; if (tok === Speech._tok) Speech.last = 'finished a line'; finish(); };
            u.onerror = (e) => {
              if (!live || tok !== Speech._tok) return;
              const why = (e && e.error) || 'error';
              Speech.last = 'error: ' + why;
              Diag().log('speech', 'error ' + why);
              if (why === 'canceled' || why === 'interrupted') { finish(); return; }
              if (!started && useVoice && voice) { live = false; G.clearTimeout(Speech._sw); failedVoice = Speech.id(voice); G.setTimeout(() => attempt(false), 120); return; }
              Speech.trouble = why === 'not-allowed' ? 'blocked' : 'failed';
              if (why === 'not-allowed') Speech.unlocked = false;
              Speech._emit('stuck');
              finish();
            };
            G.speechSynthesis.speak(u);
          } catch (e) { Speech.trouble = 'failed'; Speech._emit('stuck'); finish(); return; }
          // the phone never started the line: it was ignored (not unlocked yet) or the chosen voice is not really there
          G.clearTimeout(Speech._sw);
          Speech._sw = G.setTimeout(() => {
            if (started || done || tok !== Speech._tok) return;
            live = false;
            Diag().log('speech', 'no start after 1.6 s' + (useVoice && voice ? ' with ' + voice.name : ''));
            try { G.speechSynthesis.cancel(); } catch (e) { /* ok */ }
            if (useVoice && voice) { failedVoice = Speech.id(voice); G.setTimeout(() => attempt(false), 120); } // once more with the phone's own default voice
            else { Speech.trouble = Speech.unlocked ? 'nostart' : 'blocked'; Speech.last = 'the phone did not start speaking'; Speech._emit('stuck'); finish(); }
          }, 1600);
          G.clearTimeout(Speech._wd);
          // a few engines never report the end of an utterance: move on after a generous estimate
          Speech._wd = G.setTimeout(finish, 3000 + (c.text.length / (13 * c.rate)) * 1500);
        };
        attempt(true);
      };
      // iOS ignores a line that is spoken in the same breath as cancel(): give the engine a moment
      if (busy) Speech._timer = G.setTimeout(next, 90); else next();
    },

    sampleText() {
      const name = Pia.Store && Pia.Store.get().profile.name;
      return 'Hi' + (name ? ' ' + name : '') + ', I am ' + NAME() + '. Ready to play? Take it slowly, keep your wrists loose, and listen to every note.';
    },
    preview() { Speech.unlock(); Speech.say(Speech.sampleText(), { force: true }); },

    /* what the Audio check shows */
    info() {
      let n = 0;
      try { n = ((Speech.ok && G.speechSynthesis.getVoices()) || []).length; } catch (e) { /* none */ }
      const list = Speech.voices();
      const v = Speech.pick(Speech.settings().id);
      return { ok: Speech.ok, voices: n, english: list.length, picked: v ? v.name + ' (' + v.lang + ')' : 'the default voice', unlocked: Speech.unlocked, trouble: Speech.trouble, last: Speech.last };
    },

    stop() {
      const was = Speech._speaking;
      if (was) { Speech._speaking = false; Speech._hush(300); }
      Speech._tok++;
      G.clearTimeout(Speech._timer); G.clearTimeout(Speech._wd); G.clearTimeout(Speech._sw);
      // the silent unlock word is left alone: cancelling it would only make the phone ask for another tap
      try { const syn = Speech.ok && G.speechSynthesis; if (syn && (was || ((syn.speaking || syn.pending) && !Speech._probe))) syn.cancel(); } catch (e) { /* ok */ }
      if (Speech.state !== 'idle') Speech._emit('idle');
      if (was) Speech._after();
    },
  };

  /* =========================== 2. questions =========================== */
  const KB = [
    { k: ['posture', 'sit', 'sitting', 'bench', 'back', 'shoulder'], a: 'Sit near the front of the bench with a straight, relaxed back and loose shoulders. Your forearms should be roughly level with the keys, elbows a little in front of your body and both feet flat on the floor.' },
    { k: ['hand shape', 'curve', 'curved', 'wrist', 'fingers flat', 'position of hand', 'hand position'], a: 'Curve your fingers as if you are holding a small ball and play with the soft tip of each finger. Keep your wrists level and loose, and let your arm weight do the work instead of squeezing.' },
    { k: ['finger number', 'finger numbers', 'which finger', 'numbers above', 'numbers on keys'], a: 'Fingers are numbered 1 to 5 from the thumb to the little finger, on both hands. The small number on a key shows which finger to use. They are suggestions, so change them if another finger feels more natural.' },
    { k: ['middle c', 'find c', 'where is c', 'locate'], a: 'Middle C is the C closest to the middle of the keyboard. Every C sits just to the left of a group of two black keys. In the app, every C is labelled, and middle C is C4.' },
    { k: ['note name', 'note names', 'read notes', 'letters', 'a b c', 'name of the keys', 'white keys'], a: 'White keys repeat the letters A B C D E F G. Find a group of two black keys: the white key on its left is C. A group of three black keys has F on its left. From C you count up C D E F G A B and then C again, one octave higher.' },
    { k: ['black key', 'black keys', 'sharp', 'flat', 'sharps', 'flats'], a: 'A sharp raises a note to the very next key on the right, a flat lowers it to the next key on the left. Most of the time that is a black key, and every black key has two names: C♯ is the same key as D♭. The app labels black keys with sharps.' },
    { k: ['count', 'counting', 'rhythm', 'beat', 'timing', '4/4', 'time signature'], a: 'In 4/4 you count 1 2 3 4 in every bar. A quarter note lasts one count, a half note two and a whole note four. Eighth notes squeeze two into one count: 1 & 2 & 3 & 4 &. The red strip on the stage is the beat: a note should be played as it touches it.' },
    { k: ['3/4', 'waltz', 'three four', 'three beats'], a: '3/4 has three counts in every bar: ONE two three, ONE two three. The first beat is the strong one. Happy Birthday is in 3/4.' },
    { k: ['6/8', 'six eight', 'compound'], a: '6/8 feels like two big beats, each split into three: ONE two three FOUR five six. Count the two big beats and feel the small steps inside each one. Row, Row, Row Your Boat is in 6/8.' },
    { k: ['pickup', 'anacrusis', 'upbeat', 'before bar one', 'starts early'], a: 'A pickup is a note or two that comes before the first full bar. The count-in leads you into it, and the first full bar is bar 1. Happy Birthday starts with a pickup.' },
    { k: ['chord', 'chords', 'triad'], a: 'A chord is two or more notes played together. The simplest kind, a triad, stacks a root, a third and a fifth: C major is C E G. The left hand often plays the root of the chord, or spreads the notes out one by one.' },
    { k: ['both hands', 'hands together', 'together', 'two hands', 'hands apart', 'hands separately', 'separately', 'hands separate', 'separate hands', 'one hand at a time'], a: 'Learn each hand on its own first, in Wait Mode. When both feel easy, put them together slowly, at 60 to 70% speed, still in Wait Mode. If one hand falls apart, turn on "Pia plays the other hand" in the practice panel: the app plays one hand while you play the other. When it is clean, switch to In time and raise the speed. Learn with Pia follows this order for you.' },
    { k: ['left hand', 'bass', 'oom pah', 'alberti', 'accompaniment', 'pattern'], a: 'The left hand plays the harmony. On Easy it plays just the bass note of each chord. Medium adds the fifth, or an oom-pah-pah pattern in 3/4. Hard uses a flowing Alberti pattern: low, high, middle, high (finger 5 1 3 1 in C).' },
    { k: ['level', 'levels', 'easy', 'medium', 'hard', 'difficulty', 'harder', 'easier'], a: 'Every song has Easy, Medium and Hard for each hand, and you can mix them: for example right hand Medium and left hand Easy. Easy is the melody with single bass notes. Medium adds chord tones. Hard adds fuller chords and patterns.' },
    { k: ['routine', 'how long', 'how often', 'daily', 'schedule', 'practice plan', 'practice schedule', 'every day'], a: 'Ten focused minutes a day beats one long session a week. Warm up on an easy song, spend most of the time on one tricky spot played slowly, and finish with something you love to play.' },
    { k: ['hard bar', 'hard part', 'difficult', 'tricky', 'stuck', 'cannot play', "can't play", 'struggling', 'mistakes', 'wrong notes'], a: 'Isolate the tricky bars and loop them. Turn Wait Mode on and set the speed to about 60%. Play each hand alone, then both. Raise the speed by 10% only after three clean plays in a row.' },
    { k: ['wait mode', 'wait for me', 'pauses'], a: 'In Wait Mode the music stops at each note until you press the right key, so there is no rush. It is on by default and stays on for every song. Use it to learn the notes first. When it feels easy, turn it off with the Wait button at the top of the practice screen and practice the rhythm.' },
    { k: ['speed', 'slow down', 'tempo', 'faster', 'too fast'], a: 'The speed control in the practice panel goes from 40% to 130%. Start at 60 to 70% and increase it by about 10% each time you can play the passage cleanly three times in a row.' },
    { k: ['loop', 'repeat', 'section', 'practice a part'], a: 'Open the practice panel and use Loop to repeat a few bars. Pick the first and last bar and the section plays again and again until you stop. Combine it with a slower speed for the tricky parts.' },
    { k: ['midi', 'digital piano', 'usb', 'keyboard connect', 'connect my keyboard', 'electric'], a: 'Plug a keyboard or digital piano into your computer or Android phone by USB and press Connect keyboard in Settings. This works in Chrome and Edge. iPhone and iPad Safari cannot use MIDI, so use the on-screen keys or the microphone there.' },
    { k: ['microphone', 'mic', 'acoustic', 'listen', 'listening', 'hear my piano'], a: 'Open the practice settings, choose Microphone under Play with, and allow access. Put the phone or tablet close to the piano in a quiet room. Pia listens for the notes the song is waiting for and lights the keys it hears. To test the room and see how your piano is tuned, tap Microphone check in Settings. It is still a beta feature: very soft low notes and fast runs can be missed, so Wait Mode is the most reliable.' },
    { k: ['voice', 'siri', 'pace', 'expressivity', 'accent', 'speaks', 'speaking', 'sounds robotic'], a: 'Open Settings and find Pia\u2019s voice. Pick a voice, then set Pace and Expressivity in five steps each and tap Hear a sample. The voices come from your device, so on an iPhone or iPad you can add better ones in Accessibility, Spoken Content, Voices.' },
    { k: ['install', 'home screen', 'add to home', 'offline', 'app icon'], a: 'On iPhone or iPad, open this page in Safari, tap Share and choose Add to Home Screen. On Android, open the browser menu and choose Install app. On a computer, use the install icon in the address bar of Chrome or Edge. After that it works offline too.' },
    { k: ['import', 'my own song', 'add a song', 'more songs', 'midi file', 'musescore'], a: 'On the Songs screen choose Import MIDI and pick a .mid file. You decide which track is the right hand and which is the left. MuseScore, many keyboards and sites with free MIDI files can produce these.' },
    { k: ['streak', 'goal', 'weekly', 'octave', 'badge'], a: 'Practicing at least a minute counts for your streak. The weekly goal is a number of minutes on a number of days, and you can change it in Settings. Reach it for 8 weeks in a row to complete your octave.' },
    { k: ['pedal', 'sustain'], a: 'The right pedal lets notes ring on. A MIDI keyboard with a pedal works here, and Free play has an on-screen pedal. Press the pedal just after you play the chord, and lift it when the harmony changes.' },
    { k: ['loud', 'soft', 'dynamic', 'dynamics', 'velocity'], a: 'Dynamics are how loud or soft you play. On a MIDI keyboard the harder you press, the louder the sound. On the touch screen every key plays at a medium volume.' },
    { k: ['pain', 'hurt', 'sore', 'tired', 'tension', 'tense'], a: 'If your hand or wrist hurts or feels tight, stop and shake your hands out. Keep your shoulders loose, play gently and take a short break every 15 to 20 minutes. If pain keeps coming back, ask a doctor or a piano teacher to check your technique.' },
    { k: ['sheet music', 'treble', 'bass clef', 'staff', 'read music', 'reading music'], a: 'The treble clef is mostly for the right hand and the bass clef for the left. The lines of the treble clef are E G B D F, and the spaces spell F A C E. The falling notes show the same pitches and rhythms in a simpler form. When you are ready, follow along with sheet music.' },
    { k: ['scale', 'scales', 'thumb under', 'c major scale', 'crossing'], a: 'C major, right hand going up: 1 2 3, then tuck the thumb under for 1 2 3 4 5. Left hand going up: 5 4 3 2 1, then cross finger 3 over the thumb for 3 2 1. Play slowly and evenly, and keep the wrist level as the thumb passes under.' },
    { k: ['fingering', 'fingerings', 'which fingers'], a: 'Keep one finger per key inside a hand position and move the hand only when the music needs it. Use the thumb-under or the crossing to travel further, and try to keep the thumb off black keys. The numbers in the app are suggestions.' },
    { k: ['learn with pia', 'lesson', 'how does it work', 'adaptive', 'coach'], a: 'Learn with Pia breaks the song into small chunks. You start with the notes waiting for you, then add the beat, then join the chunks. If a part goes badly I slow it down or split it, and if it goes well I move on faster. Tricky bars come back before the final run.' },
    { k: ['who are you', 'your name', 'pia'], a: "I'm Pia, your piano coach. I plan your lessons, listen to how you play and answer questions about reading, rhythm, fingering and practice." },
    { k: ['thank', 'thanks'], a: 'Any time. Keep playing.' },
    { k: ['hello', 'hi', 'hey'], a: 'Hi. Ask me anything about playing the piano, or tap a suggestion below.' },
  ];

  const SUGGESTIONS = ['How do I count 6/8?', 'What fingering for a C major scale?', 'How should I sit at the piano?', 'How do I practice a hard bar?', 'How do I connect my keyboard?', 'What are sharps and flats?'];

  function localAnswer(q) {
    const t = ' ' + String(q).toLowerCase().replace(/[^a-z0-9#♯♭/' ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    const words = t.trim().split(' ');
    let best = null, bs = 0;
    for (const e of KB) {
      let s = 0;
      for (const k of e.k) {
        const hit = /[ /']/.test(k) ? t.indexOf(k) >= 0 : words.some((w) => w === k || (k.length >= 4 && w.indexOf(k) === 0));
        if (hit) s += /[0-9/]/.test(k) ? 4 : k.length > 6 ? 3 : 2;
      }
      if (s > bs) { bs = s; best = e; }
    }
    if (best && bs >= 2) return best.a;
    return "I don't have a ready answer for that one. Try asking about fingering, counting, reading notes, practicing a tricky bar or connecting a keyboard. If you add your own API key in Settings, I can answer anything.";
  }

  async function aiAnswer(history, ctx) {
    const s = Pia.Store.get().settings;
    const system = 'You are ' + NAME() + ', a warm, encouraging piano teacher inside a personal practice app. Answer in plain language for a beginner, in at most 120 words, in short paragraphs with no headings or bullet lists unless a list is truly needed. ' +
      'The app has falling-notes practice, Wait Mode, Loop, speed control, Easy/Medium/Hard parts for each hand, a MIDI keyboard or microphone input and a daily streak. ' +
      (ctx && ctx.name ? 'The learner is called ' + ctx.name + '. ' : '') + (ctx && ctx.recent ? 'Recent practice: ' + ctx.recent + '. ' : '');
    let msgs = history.slice(-12).map((m) => ({ role: m.role, content: m.text }));
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    const res = await G.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': s.aiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: s.aiModel || 'claude-haiku-5-5', max_tokens: 500, system, messages: msgs }),
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error.message; } catch (e) { /* no body */ }
      if (res.status === 401) throw new Error('The API key was rejected. Check it in Settings.');
      throw new Error('The AI service answered with an error (' + res.status + '). ' + detail);
    }
    const data = await res.json();
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!text) throw new Error('The AI service sent an empty answer.');
    return text;
  }

  /* history: [{role:'user'|'assistant', text}] ending with the new question. → { text, source } */
  async function ask(history, ctx) {
    const q = history[history.length - 1].text;
    const s = Pia.Store.get().settings;
    if (s.aiKey) {
      try { return { text: await aiAnswer(history, ctx), source: 'ai' }; }
      catch (e) { return { text: localAnswer(q) + '\n\n(The online answer failed: ' + e.message + ')', source: 'local' }; }
    }
    return { text: localAnswer(q), source: 'local' };
  }

  Pia.Coach = { Lesson, recap, Speech, ask, localAnswer, SUGGESTIONS, KB };
})(typeof window !== 'undefined' ? window : globalThis);
