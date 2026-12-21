/* practice.js — the practice screen: falling notes, keyboard, controls, and "Learn with Pia" lessons. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  Pia.screens = Pia.screens || {};
  const h = Pia.h, icon = Pia.icon, ui = Pia.ui, M = Pia.Music;
  const clamp = Pia.fmt.clamp;

  Pia.screens.practice = function (ctx) {
    const id = ctx.args[0];
    const song = Pia.Songs.get(id);
    if (!song) { G.location.hash = '#/songs'; return { el: h('div') }; }
    const store = Pia.Store, st = store.get();
    const rec = store.song(id);
    const q = ctx.query || {};
    const isLesson = !!ctx.lesson;
    const levels = Object.assign({ R: 'easy', L: 'easy' }, rec.levels);
    let arr = Pia.Songs.arrangement(song, levels);
    const hasR = () => arr.R.length > 0, hasL = () => arr.L.length > 0;

    /* ---------- settings for this session ---------- */
    const S = {
      hands: q.hands || rec.hands || 'both',
      wait: q.wait != null ? q.wait === '1' : rec.wait != null ? rec.wait : true,
      speed: q.speed ? clamp(+q.speed, 0.4, 1.3) : rec.speed || 1,
      backing: rec.backing != null ? rec.backing : true,
      metronome: !!st.settings.metronomeInPractice,
      loop: q.loop === '1',
      range: q.from ? { from: +q.from, to: +(q.to || q.from) } : null,
      names: st.settings.names,
      fingers: st.settings.fingers,
      input: st.settings.input === 'mic' && Pia.Mic && Pia.Mic.supported ? 'mic' : 'screen',
    };
    if (isLesson) S.hands = rec.hands || 'both';

    let engine = null, lesson = null, kb = null, stage = null;
    let raf = 0, last = 0, engineStored = 0, destroyed = false;
    let combo = 0, judgeTimer = 0, autoTimer = 0, pausedByPanel = false, expPcs = new Set();
    let micOn = false;
    const held = {}; // 'src:midi' → audio voice

    /* ---------- DOM ---------- */
    const el = h('div', { class: 'practice', 'data-state': 'ready' });
    const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Leave practice', onclick: () => leave() }, icon('close', 22));
    const titleEl = h('div', { class: 'pr-title' }, h('strong', null, song.title), h('span', { class: 'pr-sub' }, ''));
    const progEl = h('div', { class: 'pr-prog', role: 'progressbar', 'aria-label': 'Song progress', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i'));
    const micEl = h('div', { class: 'pr-mic', hidden: true, 'aria-label': 'Microphone level' }, h('i'));
    const pauseBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Pause', onclick: () => togglePause() }, icon('pause', 20));
    const panelBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Practice settings', onclick: () => openPanel() }, icon('sliders', 22));
    const top = h('div', { class: 'pr-top' }, closeBtn, titleEl, micEl, pauseBtn, panelBtn, progEl);

    const canvas = h('canvas', { class: 'pr-canvas', 'aria-hidden': 'true' });
    const judgeEl = h('div', { class: 'pr-judge', 'aria-live': 'polite' });
    const comboEl = h('div', { class: 'pr-combo' });
    const countEl = h('div', { class: 'pr-count', 'aria-live': 'assertive' });
    const bubble = h('div', { class: 'pr-bubble', hidden: true }, ui.mark(26), h('span'));
    const overlay = h('div', { class: 'pr-overlay' });
    const stageEl = h('div', { class: 'pr-stage' }, canvas, judgeEl, comboEl, countEl, bubble, overlay);
    const kbRoot = h('div', { class: 'kb', role: 'group', 'aria-label': 'Piano keyboard' });
    const kbWrap = h('div', { class: 'pr-kbwrap' }, kbRoot);
    el.append(top, stageEl, kbWrap);

    /* ---------- helpers ---------- */
    const now = () => G.performance.now();
    const barRange = (a, b) => {
      const pk = song.pickup || 0, mb = song.mb;
      return { from: a <= 1 ? 0 : pk + (a - 1) * mb, to: b >= arr.bars ? arr.end + 0.001 : pk + b * mb };
    };
    const curStep = () => (lesson ? lesson.current() : null);

    function engineOpts() {
      const common = { song, arr, audio: Pia.audio, onEvent, latencyMs: st.settings.latency + (S.input === 'mic' ? 90 : 0) };
      if (lesson && curStep()) return Object.assign(common, lesson.engineOpts(curStep()), { forgiving: S.input === 'mic', backing: S.backing && S.input !== 'mic' });
      return Object.assign(common, {
        hands: S.hands, speed: S.speed, wait: S.wait,
        backing: S.backing && S.input !== 'mic', metronome: S.metronome && S.input !== 'mic',
        countIn: !S.wait || !!S.range, loop: S.loop && !lesson,
        range: S.range ? barRange(S.range.from, S.range.to) : null,
        forgiving: S.input === 'mic',
      });
    }

    function flush() {
      if (!engine) return;
      const d = engine.activeSec - engineStored;
      if (d >= 1) { store.addSeconds(d); engineStored = engine.activeSec; }
    }

    function setBases() {
      const lowOf = (list) => list.reduce((a, n) => Math.min(a, n.m), 127);
      const r = hasR() ? Math.floor(lowOf(arr.R) / 12) * 12 : 60;
      const l = hasL() ? Math.floor(lowOf(arr.L) / 12) * 12 : r - 12;
      const showHand = engine ? engine.playHands : ['R', 'L'];
      if (showHand.length === 1 && showHand[0] === 'R') Pia.Input.setBases(r - 12 < 24 ? r : r - 12, r);
      else if (showHand.length === 1) Pia.Input.setBases(l, l + 12);
      else Pia.Input.setBases(l, r);
    }

    /* put the keyboard where this section of the song is played */
    function focusKeys() {
      let lo = 127, hi = 0;
      engine.playHands.forEach((hd) => (arr[hd] || []).forEach((n) => {
        if (n.t >= engine.rangeFrom - 1e-6 && n.t < engine.rangeTo) { if (n.m < lo) lo = n.m; if (n.m > hi) hi = n.m; }
      }));
      if (lo <= hi) kb.focus(lo, hi, true);
    }

    function rebuild(restart) {
      const active = engine && ['countin', 'running', 'waiting'].indexOf(engine.status) >= 0;
      if (engine) { flush(); engine.stop(); }
      engine = new Pia.PracticeEngine(engineOpts());
      engineStored = 0;
      combo = 0;
      kb.setRange(arr.lo, arr.hi);
      kb.setLabels(S.names, S.fingers);
      kb.setTargets([]);
      focusKeys();
      setBases();
      updateTitle();
      if (restart || active) startPass(); else showReady();
    }

    /* ---------- state: ready / playing / paused / between steps ---------- */
    function setState(s) { el.dataset.state = s; }
    function clearAuto() { clearTimeout(autoTimer); autoTimer = 0; }

    function showReady(message) {
      setState('ready');
      clearAuto();
      pauseBtn.disabled = true;
      overlay.textContent = '';
      const step = curStep();
      const lines = [];
      if (lesson) lines.push(h('p', { class: 'ov-lead' }, message || lesson.intro()));
      else lines.push(h('p', { class: 'ov-lead' }, S.wait ? 'Wait Mode: the notes wait for you. Press each key when you are ready.' : 'In time: play along with the beat. A count-in comes first.'));
      const how = [];
      how.push(Pia.Mic && S.input === 'mic' ? 'Listening to your piano through the microphone.' : Pia.Input.midi.devices.length ? 'Keyboard connected: ' + Pia.Input.midi.devices[0] + '.' : 'Touch the keys, or use Z to M and Q to U on a computer keyboard.');
      lines.push(h('p', { class: 'ov-small' }, how.join(' ')));
      overlay.append(
        h('div', { class: 'ov-card' },
          h('h2', null, step ? step.title : S.range ? 'Bars ' + S.range.from + (S.range.to !== S.range.from ? '–' + S.range.to : '') : song.title),
          ...lines,
          h('button', { class: 'btn primary big', type: 'button', onclick: () => { startPass(); } }, icon('play', 20), isLesson ? 'Start' : 'Play'),
          lesson ? h('button', { class: 'btn ghost', type: 'button', onclick: () => leave() }, 'Not now') : null));
      bubble.hidden = true;
      judgeEl.textContent = '';
      if (lesson) Pia.Coach.Speech.say(message || lesson.intro());
      el.querySelector('.ov-card .btn.primary').focus();
    }

    function startPass() {
      Pia.audio.unlock();
      Pia.Coach.Speech.unlock();
      clearAuto();
      Pia.Coach.Speech.stop();
      overlay.textContent = '';
      setState('play');
      pauseBtn.disabled = false;
      pauseBtn.replaceChildren(icon('pause', 20));
      pauseBtn.setAttribute('aria-label', 'Pause');
      combo = 0;
      kb.setTargets([]);
      const step = curStep();
      if (step) { bubble.hidden = false; bubble.lastChild.textContent = step.title + '. ' + lesson.describe(step); }
      else bubble.hidden = true;
      if (S.input === 'mic' && !micOn) startMic();
      engine.start(now());
    }

    function togglePause() {
      if (!engine) return;
      if (engine.status === 'paused') resumeNow();
      else if (['running', 'countin', 'waiting'].indexOf(engine.status) >= 0) pauseNow();
      else if (el.dataset.state === 'ready') startPass();
    }
    function pauseNow() {
      engine.pause(now());
      setState('paused');
      pauseBtn.replaceChildren(icon('play', 20));
      pauseBtn.setAttribute('aria-label', 'Resume');
      Pia.audio.stopAll();
      overlay.textContent = '';
      overlay.append(h('div', { class: 'ov-card' },
        h('h2', null, 'Paused'),
        h('button', { class: 'btn primary big', type: 'button', onclick: () => resumeNow() }, icon('play', 20), 'Resume'),
        h('div', { class: 'row-end wrap' },
          h('button', { class: 'btn secondary', type: 'button', onclick: () => { rebuild(true); } }, icon('restart', 18), 'Start over'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => leave() }, 'Leave'))));
    }
    function resumeNow() {
      overlay.textContent = '';
      setState('play');
      pauseBtn.replaceChildren(icon('pause', 20));
      pauseBtn.setAttribute('aria-label', 'Pause');
      engine.resume(now());
    }

    /* ---------- notes in ---------- */
    function judge(text, cls) {
      judgeEl.textContent = text;
      judgeEl.className = 'pr-judge ' + cls;
      void judgeEl.offsetWidth;
      judgeEl.classList.add('pop');
      clearTimeout(judgeTimer);
      judgeTimer = setTimeout(() => { judgeEl.textContent = ''; }, 900);
    }

    function press(m, src, ts, vel) {
      if (destroyed) return;
      const pointer = src.charAt(0) === 'p';
      const key = src + ':' + m;
      if (src !== 'mic' && !(src === 'midi' && !st.settings.midiSound)) held[key] = Pia.audio.down(m, vel);
      if (!pointer && src !== 'mic') kb.press(m);
      if (src === 'mic') { kb.press(m); setTimeout(() => kb.release(m), 170); }
      const t = ts && Math.abs(ts - now()) < 1500 ? ts : now();
      const res = engine.noteOn(m, t);
      if (res.kind === 'hit') {
        kb.flash(m, 'ok');
        stage.burst(m, res.note.h, kb);
        if (engine.o.wait) { if (res.first) { combo++; judge(combo >= 6 ? 'On a roll' : 'Nice', 'perfect'); } else { combo = 0; judge('Got it', 'good'); } }
        else {
          combo++;
          if (res.cls === 'perfect') judge('Perfect', 'perfect');
          else if (res.cls === 'good') judge(res.errSec < 0 ? 'Early' : 'Late', 'good');
          else judge(res.errSec < 0 ? 'Too early' : 'Too late', 'ok');
        }
      } else if (res.kind === 'wrong') {
        kb.flash(m, 'bad');
        combo = 0;
        judge(engine.o.wait ? 'Try again' : 'Wrong note', 'bad');
      }
      comboEl.textContent = combo >= 4 ? combo + ' in a row' : '';
    }
    function release(m, src) {
      const key = src + ':' + m;
      if (held[key]) { Pia.audio.up(held[key]); delete held[key]; }
      if (src.charAt(0) !== 'p' && src !== 'mic') kb.release(m);
    }

    /* ---------- engine events ---------- */
    function onEvent(type, data) {
      if (destroyed) return;
      if (type === 'miss') { combo = 0; comboEl.textContent = ''; if (data) kb.flash(data.m, 'bad'); judge('Missed', 'bad'); }
      else if (type === 'go') countEl.textContent = '';
      else if (type === 'loop') { judge('Pass ' + engine.passes.length + ': ' + Math.round(data.overall) + '%', 'perfect'); record(data, false); }
      else if (type === 'done') setTimeout(() => finishPass(data), 650);
    }

    function isFull(s) {
      const step = curStep();
      const covers = step ? step.from === 1 && step.to >= arr.bars : !S.range;
      const all = (hasR() ? 1 : 0) + (hasL() ? 1 : 0);
      return covers && s.hands.length >= all;
    }

    function record(s, partial) {
      const seconds = engine.activeSec - engineStored;
      engineStored = engine.activeSec;
      store.addSession({
        ts: Date.now(), songId: id, title: song.title, mode: isLesson ? 'lesson' : 'practice', hands: s.hands, wait: s.wait, speed: s.speed,
        overall: s.overall, accuracy: s.accuracy, rhythm: s.rhythm, stars: s.stars, seconds: Math.max(0, seconds), perMeasure: s.perMeasure, weak: s.weak, full: !partial && isFull(s),
      });
    }

    function finishPass(s) {
      if (destroyed || engine.status !== 'done') return;
      const full = isFull(s);
      const prevBest = rec.best;
      record(s, false);
      if (lesson) {
        const r = lesson.report(s);
        Pia.Coach.Speech.say(r.message);
        if (r.done) return finishLesson(s, prevBest);
        return showStepResult(s, r);
      }
      toResults({ stats: s, full, prevBest });
    }

    function showStepResult(s, r) {
      setState('between');
      pauseBtn.disabled = true;
      bubble.hidden = true;
      const next = r.next;
      overlay.textContent = '';
      const bar = h('div', { class: 'ov-auto' }, h('i'));
      overlay.append(h('div', { class: 'ov-card step-result tone-' + r.tone },
        h('div', { class: 'ov-score' }, h('b', null, Math.round(s.overall) + '%'), h('span', null, s.wait ? 'first-try notes' : 'notes and timing')),
        h('h2', null, r.message),
        h('p', { class: 'ov-small' }, 'Next: ' + next.title),
        h('button', { class: 'btn primary big', type: 'button', onclick: () => { applyStep(); } }, icon('play', 20), r.pass ? 'Continue' : 'Try again'),
        h('div', { class: 'row-end wrap' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { clearAuto(); bar.remove(); } }, 'Wait a moment'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => finishLesson(s, rec.best, true) }, 'End lesson')),
        bar));
      requestAnimationFrame(() => bar.firstChild && (bar.firstChild.style.transform = 'scaleX(0)'));
      clearAuto();
      autoTimer = setTimeout(applyStep, 5200);
    }
    function applyStep() {
      clearAuto();
      rebuild(false);
      startPass();
    }

    function finishLesson(s, prevBest, early) {
      flush();
      const sum = lesson.summary();
      toResults({ stats: s, full: isFull(s), prevBest, lesson: sum, early: !!early });
    }

    function toResults(o) {
      flush();
      Pia.last = Object.assign({ songId: id, levels: Object.assign({}, levels), mode: isLesson ? 'lesson' : 'practice', hands: S.hands, wait: S.wait, speed: S.speed, ts: Date.now() }, o, { recap: Pia.Coach.recap(o.stats) });
      Pia.Coach.Speech.say(Pia.Coach.recap(o.stats).spoken);
      G.location.hash = '#/results';
    }

    function leave() {
      flush();
      if (G.history.length > 1 && !isLesson) { G.location.hash = '#/song/' + id; return; }
      G.location.hash = '#/song/' + id;
    }

    /* ---------- the microphone ---------- */
    async function startMic() {
      if (micOn) return true;
      micEl.hidden = false;
      const ok = await Pia.Mic.start({
        lo: Math.max(36, arr.lo - 2), hi: Math.min(100, arr.hi + 2), sens: st.settings.micSens,
        expected: (m) => expPcs.has(m % 12),
        onNote: (m, t) => press(m, 'mic', t, 0.7),
        onLevel: (v) => { micEl.firstChild.style.transform = 'scaleX(' + Math.min(1, v).toFixed(2) + ')'; },
      });
      micOn = ok;
      if (!ok) { micEl.hidden = true; S.input = 'screen'; Pia.toast(Pia.Mic.error || 'The microphone could not be started.', 4200); if (el.dataset.state !== 'ready') rebuild(false); }
      return ok;
    }
    function stopMic() { Pia.Mic.stop(); micOn = false; micEl.hidden = true; }

    /* ---------- the settings panel ---------- */
    let panel = null;
    function openPanel() {
      if (panel) return;
      const active = engine && ['countin', 'running', 'waiting'].indexOf(engine.status) >= 0;
      if (active) { pausedByPanel = true; engine.pause(now()); Pia.audio.stopAll(); setState('paused'); }
      const row = (label, control, hint) => h('div', { class: 'prow' }, h('div', { class: 'prow-l' }, h('label', null, label), hint ? h('small', null, hint) : null), h('div', { class: 'prow-c' }, control));
      const body = h('div', { class: 'panel' });
      const lockedByLesson = !!lesson;

      const handsSeg = ui.seg([{ v: 'both', label: 'Both', disabled: !(hasR() && hasL()) }, { v: 'right', label: 'Right', disabled: !hasR() }, { v: 'left', label: 'Left', disabled: !hasL() }], S.hands, (v) => { S.hands = v; rebuild(false); }, 'Hands');
      const modeSeg = ui.seg([{ v: 'wait', label: 'Wait for me' }, { v: 'time', label: 'In time' }], S.wait ? 'wait' : 'time', (v) => { S.wait = v === 'wait'; persist(); rebuild(false); }, 'Mode');
      const speedVal = h('output', { class: 'val' }, Math.round(S.speed * 100) + '%');
      const speed = h('input', { type: 'range', min: 40, max: 130, step: 5, value: Math.round(S.speed * 100), 'aria-label': 'Speed', oninput: () => { S.speed = +speed.value / 100; speedVal.textContent = speed.value + '%'; persist(); if (engine) engine.setSpeed(S.speed, now()); } });
      const loopSw = ui.toggle(S.loop || !!S.range, (v) => {
        if (v) { S.range = S.range || { from: 1, to: Math.min(arr.bars, 4) }; S.loop = true; } else { S.range = null; S.loop = false; }
        syncLoop(); rebuild(false);
      }, 'Repeat a section');
      const fromIn = h('input', { type: 'number', min: 1, max: arr.bars, value: S.range ? S.range.from : 1, 'aria-label': 'First bar', onchange: () => { S.range.from = clamp(+fromIn.value || 1, 1, arr.bars); if (S.range.to < S.range.from) S.range.to = S.range.from; syncLoop(); rebuild(false); } });
      const toIn = h('input', { type: 'number', min: 1, max: arr.bars, value: S.range ? S.range.to : Math.min(4, arr.bars), 'aria-label': 'Last bar', onchange: () => { S.range.to = clamp(+toIn.value || 1, S.range.from, arr.bars); syncLoop(); rebuild(false); } });
      const loopRow = h('div', { class: 'loop-bars' }, h('span', null, 'Bars'), fromIn, h('span', null, 'to'), toIn, h('span', { class: 'faint' }, 'of ' + arr.bars));
      const syncLoop = () => { loopRow.hidden = !S.range; if (S.range) { fromIn.value = S.range.from; toIn.value = S.range.to; } };
      syncLoop();
      const backSw = ui.toggle(S.backing, (v) => { S.backing = v; persist(); rebuild(false); }, 'Pia plays the other hand');
      const metSw = ui.toggle(S.metronome, (v) => { S.metronome = v; rebuild(false); }, 'Metronome');
      const namesSw = ui.toggle(S.names, (v) => { S.names = v; store.set('settings.names', v); kb.setLabels(S.names, S.fingers); }, 'Note names');
      const fingSw = ui.toggle(S.fingers, (v) => { S.fingers = v; store.set('settings.fingers', v); kb.setLabels(S.names, S.fingers); }, 'Finger numbers');
      const inSeg = ui.seg([{ v: 'screen', label: 'Keys or keyboard' }, { v: 'mic', label: 'Microphone', disabled: !Pia.Mic.supported }], S.input, async (v) => {
        S.input = v;
        if (v === 'mic') { const ok = await startMic(); if (!ok) inSeg.set('screen'); else rebuild(false); }
        else { stopMic(); rebuild(false); }
      }, 'Input');
      const midiLine = h('div', { class: 'note-line' });
      const showMidi = () => {
        midiLine.textContent = '';
        const I = Pia.Input;
        if (!I.midi.supported) midiLine.append('This browser cannot connect a MIDI keyboard. On iPhone and iPad use the touch keys or the microphone.');
        else if (I.midi.devices.length) midiLine.append('Connected: ' + I.midi.devices.join(', '));
        else midiLine.append(h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { const ok = await I.connectMidi(); if (ok) store.set('settings.midiAuto', true); showMidi(); if (!I.midi.devices.length) Pia.toast('No keyboard found. Plug it in and try again.'); } }, icon('midi', 16), 'Connect a MIDI keyboard'));
      };
      showMidi();
      const unbind = Pia.bus.on('midi', showMidi);

      body.append(
        row('Hands', handsSeg, lockedByLesson ? 'Pia chooses the hands in a lesson.' : null),
        row('Mode', modeSeg),
        row('Speed', h('div', { class: 'range-wrap' }, speed, speedVal)),
        row('Repeat a section', loopSw), loopRow,
        row('Pia plays the other hand', backSw, 'Not used with the microphone.'),
        row('Metronome', metSw),
        row('Note names', namesSw), row('Finger numbers', fingSw),
        row('Play with', inSeg, S.input === 'mic' ? 'Works best with one hand, in a quiet room.' : null), midiLine);
      if (lockedByLesson) body.querySelectorAll('.seg').forEach((s, i) => { if (i < 2) s.querySelectorAll('button').forEach((b) => { b.disabled = true; }); });
      if (lockedByLesson) { speed.disabled = true; loopSw.disabled = true; }

      panel = ui.modal(body, { title: 'Practice settings', cls: 'panel-modal', onClose: () => {
        unbind(); panel = null;
        if (pausedByPanel) { pausedByPanel = false; if (engine.status === 'paused') { setState('play'); engine.resume(now()); } }
      } });
    }
    function persist() {
      if (lesson) return;
      rec.hands = S.hands; rec.wait = S.wait; rec.speed = S.speed; rec.backing = S.backing; store.save();
    }

    /* ---------- the animation frame ---------- */
    function frame(t) {
      raf = G.requestAnimationFrame(frame);
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016;
      last = t;
      if (!engine) return;
      engine.update(t);
      const tg = engine.targets();
      kb.setTargets(tg.map((n) => ({ m: n.m, h: n.h, f: n.f })));
      if (tg.length) kb.panToward(tg[0].m);
      kb.tick(dt);
      stage.draw(engine, kb, { ghost: true, names: S.names }, t);
      if (S.input === 'mic') { expPcs = new Set(tg.map((n) => n.m % 12)); }

      // text and bar readouts
      const st2 = engine.status;
      const cn = engine.countInNumber();
      const cnt = cn ? String(cn) : '';
      if (countEl.textContent !== cnt) countEl.textContent = cnt;
      let bar = 0;
      if (engine.beat >= 0) bar = Pia.measureOf(Math.max(0, engine.beat), engine.pickup, engine.mb);
      bar = clamp(bar, 1, arr.bars);
      const sub = st2 === 'idle' ? '' : st2 === 'countin' ? 'Get ready' : 'Bar ' + bar + ' of ' + arr.bars + (engine.o.speed !== 1 ? ' at ' + Math.round(engine.o.speed * 100) + '%' : '');
      const subEl = titleEl.lastChild;
      if (subEl.textContent !== sub) subEl.textContent = sub;
      const span = Math.max(0.1, engine.rangeTo - engine.rangeFrom);
      const p = clamp((engine.beat - engine.rangeFrom) / span, 0, 1);
      progEl.firstChild.style.transform = 'scaleX(' + p.toFixed(3) + ')';
    }

    function updateTitle() {
      const step = curStep();
      titleEl.firstChild.textContent = step ? step.title : song.title;
      if (lesson) titleEl.setAttribute('title', 'Step ' + (lesson.idx + 1) + ' of ' + lesson.steps.length);
    }

    /* ---------- mount ---------- */
    kb = new Pia.Keyboard(kbRoot, { slide: false, names: S.names, fingers: S.fingers, onDown: (m, src, ts) => press(m, src, ts, 0.72), onUp: (m, src) => release(m, src) });
    stage = new Pia.Stage(canvas);

    function onKey(e) {
      if (e.target.closest && e.target.closest('button, input, select, textarea, [role=radio], [role=switch]')) return;
      if (e.code === 'Space') { e.preventDefault(); if (!panel) togglePause(); }
      else if (e.code === 'Escape') { if (!panel) { if (engine && engine.status === 'paused') leave(); else pauseNow(); } }
    }
    const onVis = () => { if (G.document.hidden && engine && ['running', 'countin', 'waiting'].indexOf(engine.status) >= 0) pauseNow(); else if (!G.document.hidden) Pia.audio.unlock(); };
    G.addEventListener('keydown', onKey);
    G.document.addEventListener('visibilitychange', onVis);
    const offKbd = Pia.bus.on('kbd-shift', () => { Pia.toast('Computer keys now start at ' + M.noteName(Pia.Input.bases.lower) + ' and ' + M.noteName(Pia.Input.bases.upper), 1600); });

    const ro = typeof G.ResizeObserver === 'function' ? new G.ResizeObserver(() => sizeAll()) : null;
    function sizeAll() {
      if (destroyed) return;
      const r = stageEl.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return;
      kb.resize();
      stage.colors();
      stage.resize(r.width, r.height);
    }

    function boot() {
      if (isLesson) {
        lesson = new Pia.Coach.Lesson(arr, { hands: S.hands, levels, mic: false, mastered: rec.best >= 85 && rec.plays >= 2 });
      }
      Pia.Input.attach((m, src, ts, vel) => press(m, src, ts, vel), (m, src) => release(m, src));
      rebuild(false);
      sizeAll();
      if (ro) { ro.observe(stageEl); ro.observe(kbWrap); } else G.addEventListener('resize', sizeAll);
      raf = G.requestAnimationFrame(frame);
      if (G.innerWidth < 520 && G.innerHeight > G.innerWidth) {
        let seen = false;
        try { seen = G.localStorage.getItem('pia.hint.rotate') === '1'; G.localStorage.setItem('pia.hint.rotate', '1'); } catch (e) { /* private mode */ }
        if (!seen) Pia.toast('Tip: turn your phone sideways for bigger keys.', 4200);
      }
    }
    G.setTimeout(boot, 0);

    function destroy() {
      destroyed = true;
      clearAuto();
      G.cancelAnimationFrame(raf);
      flush();
      if (engine) engine.stop();
      Pia.audio.stopAll();
      stopMic();
      Pia.Input.detach();
      Pia.Coach.Speech.stop();
      if (ro) ro.disconnect(); else G.removeEventListener('resize', sizeAll);
      G.removeEventListener('keydown', onKey);
      G.document.removeEventListener('visibilitychange', onVis);
      offKbd();
      if (panel) panel.close();
      kb.destroy();
    }

    // handy for automated tests
    Pia.__practice = { S, get engine() { return engine; }, get lesson() { return lesson; }, press, release, startPass, rebuild, get kb() { return kb; } };
    return { el, destroy, fullscreen: true };
  };

  Pia.screens.learn = function (ctx) { return Pia.screens.practice(Object.assign({}, ctx, { lesson: true })); };
})(typeof window !== 'undefined' ? window : globalThis);
