/* screens-b.js — results, Ask Pia, progress, settings and free play. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  Pia.screens = Pia.screens || {};
  const h = Pia.h, icon = Pia.icon, ui = Pia.ui, Store = Pia.Store, F = Pia.fmt, M = Pia.Music;

  const enc = encodeURIComponent;
  const drill = (id, bar, arrBars) => '#/play/' + enc(id) + '?from=' + bar + '&to=' + Math.min(arrBars, bar + 1) + '&wait=1&speed=0.7&loop=1';

  /* ======================= results ======================= */
  Pia.screens.results = function () {
    const L = Pia.last;
    const song = L && Pia.Songs.get(L.songId);
    if (!L || !song) { G.location.hash = '#/'; return { el: h('div') }; }
    const s = L.stats;
    const arr = Pia.Songs.arrangement(song, L.levels);
    const newBest = L.full && s.overall > (L.prevBest || 0) && s.overall >= 50;
    const handsText = s.hands === 'RL' || s.hands === 'LR' ? 'both hands' : s.hands === 'R' ? 'right hand' : 'left hand';

    const score = (big, label, cls) => h('div', { class: 'score ' + (cls || '') }, h('b', null, big), h('span', null, label));
    const scores = h('section', { class: 'scores', 'aria-label': 'Scores' },
      score(Math.round(s.overall) + '%', 'Overall', 'main'),
      score(Math.round(s.accuracy) + '%', s.wait ? 'Right first time' : 'Notes right'),
      s.wait ? score(String(s.wrong), s.wrong === 1 ? 'Wrong note' : 'Wrong notes') : score(Math.round(s.rhythm || 0) + '%', 'Timing'));

    // bar by bar
    const strip = h('div', { class: 'barstrip', role: 'list' });
    for (let k = s.perMeasure[0] ? 0 : 1; k <= arr.bars; k++) {
      const p = s.perMeasure[k];
      const cls = !p ? 'none' : p.bad === 0 ? 'good' : p.bad / p.n < 0.34 ? 'ok' : 'miss';
      const label = k === 0 ? 'Pickup' : 'Bar ' + k;
      const txt = !p ? label + ': not played' : label + ': ' + (p.n - p.bad) + ' of ' + p.n + ' notes right';
      const cell = h(p && p.bad ? 'a' : 'div', { class: 'bs ' + cls, role: 'listitem', 'aria-label': txt, title: txt, href: p && p.bad && k > 0 ? drill(song.id, k, arr.bars) : null }, h('i'), h('span', null, k === 0 ? 'P' : String(k)));
      strip.appendChild(cell);
    }

    const weakBars = (s.weak || []).filter((b) => b > 0);
    const next = Pia.Songs.all().filter((x) => x.id !== song.id && (Store.get().songs[x.id] ? Store.get().songs[x.id].stars : 0) < 3).sort((a, b) => a.diff - b.diff)[0];

    const says = h('section', { class: 'says', 'aria-label': Pia.config.coach + ' says' },
      h('div', { class: 'says-m' }, ui.mark(44)),
      h('div', null, ...L.recap.lines.map((t) => h('p', null, t)),
        L.lesson ? h('p', null, 'This lesson: ' + L.lesson.passed + ' of ' + L.lesson.steps + ' steps passed' + (L.early ? ', ended early.' : '.')) : null,
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => Pia.Coach.Speech.say(L.recap.spoken) }, icon('speaker', 16), 'Read aloud')));

    const again = L.mode === 'lesson' ? '#/learn/' + enc(song.id) : '#/play/' + enc(song.id);
    const actions = h('div', { class: 'actions' },
      h('a', { class: 'btn primary big', href: again }, icon('restart', 20), L.mode === 'lesson' ? 'Another lesson' : 'Play again'),
      weakBars.length ? h('a', { class: 'btn secondary', href: drill(song.id, weakBars[0], arr.bars) }, icon('loop', 18), 'Practice bar' + (weakBars.length > 1 ? 's ' + weakBars.slice(0, 2).join(' and ') : ' ' + weakBars[0])) : null,
      L.mode !== 'lesson' ? h('a', { class: 'btn secondary', href: '#/learn/' + enc(song.id) }, icon('wand', 18), 'Learn with ' + Pia.config.coach) : h('a', { class: 'btn secondary', href: '#/play/' + enc(song.id) }, icon('play', 18), 'Play it through'),
      next ? h('a', { class: 'btn ghost', href: '#/song/' + enc(next.id) }, 'Next: ' + next.title) : null,
      h('a', { class: 'btn ghost', href: '#/songs' }, 'All songs'));

    return { el: h('div', { class: 'page results' },
      h('header', { class: 'res-h' },
        h('p', { class: 'res-song' }, song.title + ', ' + handsText + (s.speed !== 1 ? ', ' + Math.round(s.speed * 100) + '% speed' : '')),
        h('h1', { tabindex: -1 }, L.recap.headline),
        h('div', { class: 'res-stars' }, ui.stars(s.stars), newBest ? h('span', { class: 'badge' }, 'New best') : null)),
      scores,
      h('section', { 'aria-label': 'Bar by bar' }, h('h2', { class: 'sec' }, 'Bar by bar'), strip, h('p', { class: 'note-line' }, 'Green bars were clean. Tap an amber or red bar to practice it.')),
      says, actions) };
  };

  /* ======================= Pia's voice ======================= */
  /* Pick a voice, then set pace and expressivity in five steps each (like Siri's sliders).
     Returns { rows, destroy }; used by Settings and by the Voice button in Ask Pia. */
  function voiceRows() {
    const S = Store.get().settings, Sp = Pia.Coach.Speech;
    const lvl = (v) => Math.max(1, Math.min(5, Math.round(+v) || 3));
    const row = (label, control, hint) => h('div', { class: 'prow' }, h('div', { class: 'prow-l' }, h('label', null, label), hint ? h('small', null, hint) : null), h('div', { class: 'prow-c' }, control));
    const help = h('div', { class: 'note-line' });
    const sel = h('select', { class: 'field', 'aria-label': 'Voice', onchange: () => { Store.set('settings.voiceName', sel.value); Sp.preview(); } });
    let baseHelp = '';
    // what the phone is doing right now, so a silent voice is never a mystery
    const showHelp = (e) => {
      help.textContent = '';
      if (e && e.state === 'stuck') {
        help.append(e.trouble === 'blocked' ? 'The phone wants a tap first. Tap Hear a sample again. ' : 'The phone did not start speaking. ',
          h('button', { class: 'btn secondary small', type: 'button', onclick: () => Pia.audioCheck() }, icon('speaker', 16), 'Run the audio check'));
      } else if (e && e.state === 'waiting') help.append('Asking the phone to speak\u2026');
      else if (e && e.state === 'speaking') help.append('Speaking. If you hear nothing' + (Pia.env.ios ? ', check the Ring/Silent switch on the side of the iPhone and the volume.' : ', check the volume.'));
      else help.append(baseHelp);
    };
    const fill = () => {
      const list = Sp.voices();
      sel.textContent = '';
      sel.appendChild(h('option', { value: '' }, 'Automatic'));
      list.forEach((v) => sel.appendChild(h('option', { value: Sp.id(v) }, Sp.label(v))));
      sel.value = list.some((v) => Sp.id(v) === S.voiceName) ? S.voiceName : '';
      sel.disabled = !list.length;
      baseHelp = !Sp.ok ? 'This browser cannot speak.' : (list.length ? 'Voices come from your device. To add more, download them in its speech settings (on iPhone and iPad: Accessibility, Spoken Content, Voices).' : 'This device has not offered any voices yet. Pia will use its default voice.')
        + (Pia.env.ios ? ' On iPhone the voice is muted by the Ring/Silent switch on the side of the phone.' : '');
      showHelp(null);
    };
    fill();
    const offVoices = Sp.onVoices(fill);
    const offSpeech = Pia.bus.on('speech', showHelp);
    const off = () => { offVoices(); offSpeech(); };
    const slider = (key, names, label) => {
      const out = h('output', { class: 'val' }, names[lvl(S[key]) - 1]);
      const input = h('input', { type: 'range', min: 1, max: 5, step: 1, value: lvl(S[key]), 'aria-label': label, 'aria-valuetext': names[lvl(S[key]) - 1],
        oninput: () => { out.textContent = names[+input.value - 1]; input.setAttribute('aria-valuetext', out.textContent); },
        onchange: () => { Store.set('settings.' + key, +input.value); Sp.preview(); } });
      return h('div', { class: 'range-wrap steps' }, input, out);
    };
    const sample = h('button', { class: 'btn secondary small', type: 'button', onclick: () => Sp.preview() }, icon('speaker', 16), 'Hear a sample');
    return {
      rows: [
        row('Voice', sel),
        row('Pace', slider('voicePace', Sp.PACE, 'Pace')),
        row('Expressivity', slider('voiceExpr', Sp.EXPR, 'Expressivity'), 'How much the voice rises, falls and pauses. Some voices change more than others.'),
        row('Try it', sample),
        h('div', { class: 'prow col' }, help),
      ],
      destroy() { off(); Sp.stop(); },
    };
  }
  Pia.voiceRows = voiceRows;

  /* ======================= Ask Pia ======================= */
  Pia.screens.coach = function () {
    const st = Store.get();
    const log = st.chat;
    const list = h('ol', { class: 'chat', 'aria-live': 'polite', 'aria-label': 'Conversation' });
    const input = h('input', { type: 'text', class: 'field', placeholder: 'Ask a piano question', 'aria-label': 'Your question', maxlength: 400, autocomplete: 'off' });
    const sendBtn = h('button', { class: 'btn primary', type: 'submit', 'aria-label': 'Send' }, icon('send', 20));
    let busy = false;

    function bubble(m) {
      const paras = String(m.text).split(/\n{2,}/).map((t) => h('p', null, t));
      return h('li', { class: 'msg ' + (m.role === 'user' ? 'me' : 'bot') },
        m.role === 'user' ? null : h('span', { class: 'av' }, ui.mark(28)),
        h('div', { class: 'bub' }, ...paras,
          m.role === 'user' ? null : h('button', { class: 'say-btn', type: 'button', 'aria-label': 'Read aloud', onclick: () => Pia.Coach.Speech.say(m.text) }, icon('speaker', 15))));
    }
    function render() {
      list.textContent = '';
      list.appendChild(bubble({ role: 'assistant', text: 'Hi' + (st.profile.name ? ' ' + st.profile.name : '') + '. Ask me anything about playing the piano.' + (st.settings.aiKey ? '' : ' I know the basics by heart. For anything else, add your own Anthropic API key in Settings.') }));
      log.forEach((m) => list.appendChild(bubble(m)));
      if (busy) list.appendChild(h('li', { class: 'msg bot' }, h('span', { class: 'av' }, ui.mark(28)), h('div', { class: 'bub typing', 'aria-label': 'Pia is typing' }, h('i'), h('i'), h('i'))));
      sugg.hidden = log.length > 0;
      const sc = G.document.scrollingElement; if (sc) setTimeout(() => { sc.scrollTop = sc.scrollHeight; }, 0);
    }
    async function send(text) {
      text = String(text || '').trim();
      if (!text || busy) return;
      busy = true; sendBtn.disabled = true;
      log.push({ role: 'user', text, ts: Date.now() });
      input.value = '';
      render();
      const recent = st.sessions.slice(0, 3).map((x) => x.title + ' ' + Math.round(x.overall) + '%').join(', ');
      const res = await Pia.Coach.ask(log.map((m) => ({ role: m.role, text: m.text })), { name: st.profile.name, recent });
      log.push({ role: 'assistant', text: res.text, ts: Date.now(), src: res.source });
      if (log.length > 40) log.splice(0, log.length - 40);
      Store.save();
      busy = false; sendBtn.disabled = false;
      render();
    }
    const sugg = h('div', { class: 'sugg' }, Pia.Coach.SUGGESTIONS.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => send(t) }, t)));
    const form = h('form', { class: 'chat-form', onsubmit: (e) => { e.preventDefault(); send(input.value); } }, input, sendBtn);
    render();
    const clear = log.length ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await ui.confirmBox('Clear this conversation?', 'Clear')) { log.length = 0; Store.save(); render(); } } }, icon('trash', 16), 'Clear chat') : null;
    const voiceBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: () => {
      const v = voiceRows();
      ui.modal(h('div', { class: 'panel' }, ...v.rows), { title: Pia.config.coach + '\u2019s voice', cls: 'panel-modal', onClose: () => v.destroy() });
    } }, icon('speaker', 16), 'Voice');
    return { el: h('div', { class: 'page coachpage' },
      h('header', { class: 'page-h row-between' }, h('div', null, h('h1', { tabindex: -1 }, 'Ask ' + Pia.config.coach), h('p', { class: 'lede' }, st.settings.aiKey ? 'Answers come from Claude, using your own key.' : 'Short answers to common piano questions.')), h('div', { class: 'row' }, voiceBtn, clear)),
      list, sugg, form) };
  };

  /* ======================= progress ======================= */
  Pia.screens.progress = function () {
    const st = Store.get();
    const streak = Store.streak();
    const week = Store.week();
    const ws = Store.weekStats();
    const wk = Store.weekStreak();
    const total = Store.totalSeconds();
    if (wk >= 8) st.octaveDone = true;

    // octave journey: eight white keys, one per week in a row that reached the goal
    const oct = h('div', { class: 'octave', role: 'img', 'aria-label': Math.min(8, wk) + ' of 8 weeks of the octave journey' });
    ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'].forEach((n, i) => oct.appendChild(h('div', { class: 'oct-k' + (i < Math.min(8, wk) ? ' on' : '') }, h('span', null, n))));

    // minutes over the last 14 days
    const days = Store.last14();
    const goal = st.profile.goalMin;
    const maxMin = Math.max(goal, ...days.map((d) => d.sec / 60), 5);
    const W = 420, H = 130, bw = 20, gap = (W - 14 * bw) / 13, base = H - 22, top = 8;
    const chart = h('svg:svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': 'Minutes practiced each day over the last 14 days: ' + Math.round(days.reduce((a, d) => a + d.sec, 0) / 60) + ' in total' });
    const gy = base - (goal / maxMin) * (base - top);
    chart.appendChild(h('svg:line', { x1: 0, x2: W, y1: gy, y2: gy, class: 'goal-line' }));
    chart.appendChild(h('svg:text', { x: W, y: gy - 4, class: 'goal-lbl', 'text-anchor': 'end' }, 'Goal ' + goal + ' min'));
    days.forEach((d, i) => {
      const mins = d.sec / 60;
      const bh = Math.max(d.sec > 0 ? 3 : 0, (mins / maxMin) * (base - top));
      const x = i * (bw + gap);
      const r = h('svg:rect', { x: x.toFixed(1), y: (base - bh).toFixed(1), width: bw, height: bh.toFixed(1), rx: 3, class: 'bar' + (i === 13 ? ' today' : '') + (mins >= goal ? ' met' : '') });
      r.appendChild(h('svg:title', null, d.key + ': ' + Math.round(mins) + ' min'));
      chart.appendChild(r);
      const wd = ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(d.key + 'T12:00:00').getDay()];
      chart.appendChild(h('svg:text', { x: (x + bw / 2).toFixed(1), y: H - 6, 'text-anchor': 'middle', class: 'ax' }, wd));
    });

    // badges
    const hasStars = (n) => Object.keys(st.songs).some((k) => st.songs[k].stars >= n);
    const BADGES = [
      ['First notes', 'Finish your first pass of a song.', st.sessions.length > 0],
      ['Three days running', 'Practice three days in a row.', (st.maxStreak || 0) >= 3],
      ['A full week', 'Practice seven days in a row.', (st.maxStreak || 0) >= 7],
      ['First star', 'Earn a star on any song.', hasStars(1)],
      ['Three stars', 'Earn three stars on a song.', hasStars(3)],
      ['Both hands', 'Play a song with both hands and score 70% or more.', st.sessions.some((x) => x.hands && x.hands.length === 2 && x.overall >= 70 && x.full)],
      ['Your own music', 'Import a song from a MIDI file.', st.imported.length > 0],
      ['One hour', 'Practice for an hour in total.', total >= 3600],
      ['Octave complete', 'Reach your weekly goal 8 weeks in a row.', !!st.octaveDone],
    ];
    const shelf = h('ul', { class: 'badges' }, BADGES.map(([n, d, on]) => h('li', { class: on ? 'on' : '', 'aria-label': n + (on ? ', earned' : ', not yet') }, h('span', { class: 'bi' }, icon(on ? 'trophy' : 'star', 20)), h('strong', null, n), h('small', null, d))));

    const played = Pia.Songs.all().filter((s) => st.songs[s.id] && (st.songs[s.id].plays || st.songs[s.id].stars)).sort((a, b) => st.songs[b.id].last - st.songs[a.id].last);
    const table = played.length ? h('div', { class: 'songlist' }, played.map((s) => h('a', { class: 'song-row compact', href: '#/song/' + enc(s.id) }, h('div', { class: 'song-t' }, h('strong', null, s.title), h('span', { class: 'song-m' }, ui.stars(st.songs[s.id].stars), h('span', { class: 'faint' }, 'Best ' + st.songs[s.id].best + '%, ' + F.plural(st.songs[s.id].plays, 'full run')))), h('span', { class: 'chev' }, icon('next', 18))))) : h('p', { class: 'note-line' }, 'Songs you finish will show up here.');

    Store.save();
    return { el: h('div', { class: 'page progress' },
      h('header', { class: 'page-h' }, h('h1', { tabindex: -1 }, 'Progress')),
      h('section', { class: 'streakband' },
        h('div', { class: 'streak-n' }, h('b', null, String(streak)), h('span', null, streak === 1 ? 'day streak' : 'day streak')),
        h('div', { class: 'streak-r' },
          ui.weekKeys(week),
          h('p', { class: 'note-line' }, ws.met + ' of ' + ws.goalDays + ' goal days this week. Goal: ' + ws.goalMin + ' minutes a day, ' + ws.goalDays + ' days a week.'))),
      h('div', { class: 'prog-cols' },
        h('section', null, h('h2', { class: 'sec' }, 'Octave journey'), oct,
          h('p', { class: 'note-line' }, wk >= 8 ? 'You completed an octave. Keep the weeks coming.' : wk === 0 ? 'Reach your weekly goal 8 weeks in a row to complete an octave.' : wk + ' of 8 weeks. ' + (8 - wk) + ' to go.')),
        h('section', null, h('h2', { class: 'sec' }, 'Last 14 days'), chart, h('p', { class: 'note-line' }, Math.round(total / 60) + ' minutes practiced in total.'))),
      h('section', null, h('h2', { class: 'sec' }, 'Badges'), shelf),
      h('section', null, h('h2', { class: 'sec' }, 'Your songs'), table)) };
  };

  /* ======================= settings ======================= */
  Pia.screens.settings = function () {
    const st = Store.get();
    const S = st.settings;
    const row = (label, control, hint) => h('div', { class: 'prow' }, h('div', { class: 'prow-l' }, h('label', null, label), hint ? h('small', null, hint) : null), h('div', { class: 'prow-c' }, control));
    const group = (title, ...rows) => h('section', { class: 'sgroup' }, h('h2', { class: 'sec' }, title), h('div', { class: 'srows' }, ...rows));

    const name = h('input', { type: 'text', class: 'field sm', value: st.profile.name, maxlength: 24, 'aria-label': 'Your name', onchange: () => Store.set('profile.name', name.value.trim()) });
    const mins = ui.seg([5, 10, 15, 20, 30].map((v) => ({ v, label: String(v) })), st.profile.goalMin, (v) => Store.set('profile.goalMin', +v), 'Minutes a day');
    const dayz = ui.seg([2, 3, 4, 5, 6, 7].map((v) => ({ v, label: String(v) })), st.profile.goalDays, (v) => Store.set('profile.goalDays', +v), 'Days a week');
    const theme = ui.seg([{ v: 'auto', label: 'Auto' }, { v: 'dark', label: 'Dark' }, { v: 'light', label: 'Light' }], S.theme, (v) => { Store.set('settings.theme', v); Pia.applyTheme(); }, 'Theme');
    const vol = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(S.volume * 100), 'aria-label': 'Volume', oninput: () => { Store.set('settings.volume', +vol.value / 100); Pia.audio.setVolume(+vol.value / 100); } });
    const test = h('button', { class: 'btn secondary small', type: 'button', onclick: () => Pia.audio.testChord() }, icon('speaker', 16), 'Play a test chord');
    const auditBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: () => Pia.audioCheck() }, icon('speaker', 16), 'Run the audio check');
    const lat = h('input', { type: 'range', min: 0, max: 300, step: 10, value: S.latency, 'aria-label': 'Timing offset in milliseconds', oninput: () => { Store.set('settings.latency', +lat.value); latV.textContent = lat.value + ' ms'; } });
    const latV = h('output', { class: 'val' }, S.latency + ' ms');
    const mic = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(S.micSens * 100), 'aria-label': 'Microphone sensitivity', oninput: () => { Store.set('settings.micSens', +mic.value / 100); } });

    const checkMic = h('button', { class: 'btn secondary small', type: 'button', disabled: !Pia.Mic.supported, onclick: () => Pia.micCheck() }, icon('mic', 16), 'Check');

    const midiLine = h('div', { class: 'note-line' });
    const showMidi = () => {
      midiLine.textContent = '';
      const I = Pia.Input;
      if (!I.midi.supported) midiLine.append('This browser cannot use MIDI keyboards. Chrome or Edge on a computer or Android phone can. On iPhone and iPad use the touch keys or the microphone.');
      else if (I.midi.devices.length) midiLine.append('Connected: ' + I.midi.devices.join(', ') + '.');
      else midiLine.append(h('button', { class: 'btn secondary small', type: 'button', onclick: async () => { const ok = await I.connectMidi(); if (ok) Store.set('settings.midiAuto', true); showMidi(); Pia.toast(I.midi.devices.length ? 'Keyboard connected.' : ok ? 'No keyboard found. Plug it in and try again.' : 'Permission was not given.'); } }, icon('midi', 16), 'Connect a MIDI keyboard'));
    };
    showMidi();
    const offMidi = Pia.bus.on('midi', showMidi);

    const key = h('input', { type: 'password', class: 'field sm', value: S.aiKey, placeholder: 'sk-ant-\u2026', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Anthropic API key', onchange: () => Store.set('settings.aiKey', key.value.trim()) });
    const model = h('input', { type: 'text', class: 'field sm', value: S.aiModel, 'aria-label': 'Model name', onchange: () => Store.set('settings.aiModel', model.value.trim() || 'claude-haiku-5-5') });

    const voice = voiceRows();
    const install = h('div', { class: 'note-line' });
    const showInstall = () => {
      install.textContent = '';
      const standalone = G.matchMedia && G.matchMedia('(display-mode: standalone)').matches || G.navigator.standalone;
      if (standalone) install.append('Installed. You are using the app version.');
      else if (Pia.installEvent) install.append(h('button', { class: 'btn secondary small', type: 'button', onclick: async () => { const e = Pia.installEvent; Pia.installEvent = null; e.prompt(); try { await e.userChoice; } catch (x) { /* ok */ } showInstall(); } }, icon('download', 16), 'Install ' + Pia.config.name));
      else if (/iphone|ipad|ipod/i.test(G.navigator.userAgent) || (G.navigator.platform === 'MacIntel' && G.navigator.maxTouchPoints > 1)) install.append('On iPhone and iPad: tap the Share button in Safari, then Add to Home Screen.');
      else install.append('Look for the install icon in your browser\u2019s address bar or menu, then choose Install.');
    };
    showInstall();
    const offInst = Pia.bus.on('installable', showInstall);

    const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', tabindex: -1, 'aria-hidden': 'true', onchange: () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      const r = new FileReader();
      r.onload = () => { try { Store.importJSON(String(r.result)); Pia.applyTheme(); Pia.audio.setVolume(Store.get().settings.volume); Pia.toast('Backup restored.'); G.location.hash = '#/'; } catch (e) { Pia.toast(e.message || 'That file could not be read.', 4000); } };
      r.readAsText(f);
    } });
    const exportBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: () => {
      const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'pia-backup-' + F.dayKey(Date.now()) + '.json' });
      G.document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    } }, icon('download', 16), 'Save a backup');

    const el = h('div', { class: 'page settings' },
      h('header', { class: 'page-h' }, h('h1', { tabindex: -1 }, 'Settings')),
      group('You', row('Your name', name), row('Minutes a day', mins), row('Days a week', dayz)),
      group('Look and sound', row('Theme', theme),
        row('Note names on keys', ui.toggle(S.names, (v) => Store.set('settings.names', v), 'Note names')),
        row('Finger numbers', ui.toggle(S.fingers, (v) => Store.set('settings.fingers', v), 'Finger numbers')),
        row('Volume', h('div', { class: 'range-wrap' }, vol)), row('Sound check', test),
        row('Audio check', auditBtn, 'If the piano, Pia\u2019s voice or the microphone is silent, this tests each one and tells you how to fix it.')),
      group('Keyboards and microphone', h('div', { class: 'prow col' }, midiLine),
        row('Hear my MIDI keyboard through the app', ui.toggle(S.midiSound, (v) => Store.set('settings.midiSound', v), 'MIDI sound'), 'Turn this off if your digital piano already makes its own sound.'),
        row('Timing offset', h('div', { class: 'range-wrap' }, lat, latV), 'If notes always feel late (Bluetooth keyboards or speakers), raise this a little.'),
        row('Microphone check', checkMic, Pia.Mic.supported ? 'See what Pia hears, how noisy the room is and how your piano is tuned.' : 'This browser cannot use the microphone.'),
        row('Microphone sensitivity', h('div', { class: 'range-wrap' }, mic), 'Raise it if quiet notes are missed. Lower it if the room is noisy.'),
        row('Count any octave on the microphone', ui.toggle(S.micOctave, (v) => Store.set('settings.micOctave', v), 'Count any octave'), 'Off: Pia wants the exact key. On: the right note in any octave counts, which helps on a small keyboard.'),
        h('div', { class: 'prow col' }, h('p', { class: 'note-line' }, 'Computer keyboard: the bottom row (Z to M) and the top row (Q to U) play like piano keys. The left and right arrow keys move the notes by an octave. Space pauses.'))),
      group(Pia.config.coach + '\u2019s voice',
        row('Speak tips and results aloud', ui.toggle(S.voice, (v) => { Store.set('settings.voice', v); if (!v) Pia.Coach.Speech.stop(); }, 'Spoken feedback')),
        ...voice.rows),
      group('Ask ' + Pia.config.coach,
        row('Anthropic API key', key, 'Optional. Lets ' + Pia.config.coach + ' answer any question. It stays in this browser and is sent only to api.anthropic.com.'),
        row('Model', model)),
      group('Install', h('div', { class: 'prow col' }, install)),
      group('Your data', h('div', { class: 'prow col' }, h('p', { class: 'note-line' }, 'Everything is stored on this device only. Save a backup to move to another device.'), h('div', { class: 'row wrap' }, exportBtn, h('button', { class: 'btn secondary small', type: 'button', onclick: () => file.click() }, icon('upload', 16), 'Restore a backup'), file,
        h('button', { class: 'btn ghost small danger-t', type: 'button', onclick: async () => { if (await ui.confirmBox('Erase all progress, imported songs and settings on this device?', 'Erase everything', true)) { Store.reset(); Pia.applyTheme(); G.location.hash = '#/welcome'; } } }, icon('trash', 16), 'Erase everything')))),
      h('p', { class: 'about' }, Pia.config.full + ', version ' + Pia.config.version + '. The built-in songs are traditional or public-domain tunes.'));
    return { el, destroy() { offMidi(); offInst(); voice.destroy(); } };
  };

  /* ======================= free play ======================= */
  Pia.screens.free = function () {
    const st = Store.get();
    let lo = 48, hi = 83, pedal = false;
    const held = {}, down = new Set();
    const label = h('div', { class: 'fp-note', 'aria-live': 'polite' }, h('b', null, 'Play any key'), h('span', null, 'Touch the keys, press Z to M and Q to U, or connect a keyboard.'));
    const kbRoot = h('div', { class: 'kb' });
    const el = h('div', { class: 'practice free', 'data-state': 'play' });
    const octDown = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Lower octave', onclick: () => shift(-12) }, icon('back', 20));
    const octUp = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Higher octave', onclick: () => shift(12) }, icon('next', 20));
    const range = h('span', { class: 'fp-range' }, '');
    const pedalBtn = h('button', { class: 'btn secondary small', type: 'button', 'aria-pressed': 'false', onclick: () => { pedal = !pedal; Pia.audio.setPedal(pedal); pedalBtn.setAttribute('aria-pressed', pedal ? 'true' : 'false'); pedalBtn.classList.toggle('on', pedal); } }, 'Sustain pedal');
    let names = st.settings.names;
    const namesSw = ui.toggle(names, (v) => { names = v; kb.setLabels(names, false); }, 'Note names');

    const roots = M.NAMES.map((n, i) => h('option', { value: i }, n));
    const TYPES = [['Major', [0, 4, 7]], ['Minor', [0, 3, 7]], ['Dominant 7th', [0, 4, 7, 10]], ['Major 7th', [0, 4, 7, 11]], ['Minor 7th', [0, 3, 7, 10]], ['Diminished', [0, 3, 6]], ['Suspended 4th', [0, 5, 7]]];
    const rootSel = h('select', { class: 'field sm', 'aria-label': 'Chord root', onchange: showChord }, h('option', { value: '' }, 'No chord'), roots);
    const typeSel = h('select', { class: 'field sm', 'aria-label': 'Chord type', onchange: showChord }, TYPES.map(([n], i) => h('option', { value: i }, n)));
    function showChord() {
      if (rootSel.value === '') { kb.setTargets([]); return; }
      const r = +rootSel.value, notes = TYPES[+typeSel.value][1].map((x) => 60 + r + x);
      kb.setTargets(notes.map((m, i) => ({ m, h: 'R', f: 0 })));
      label.firstChild.textContent = M.NAMES[r] + ' ' + TYPES[+typeSel.value][0].toLowerCase();
      label.lastChild.textContent = notes.map((m) => M.noteName(m, false)).join(', ');
    }

    function chordName(list) {
      const pcs = Array.from(new Set(list.map((m) => m % 12))).sort((a, b) => a - b);
      if (pcs.length < 3) return '';
      const T = { '0,4,7': '', '0,3,7': 'm', '0,3,6': 'dim', '0,4,8': 'aug', '0,2,7': 'sus2', '0,5,7': 'sus4', '0,4,7,10': '7', '0,4,7,11': 'maj7', '0,3,7,10': 'm7', '0,3,6,10': 'm7\u266d5', '0,3,6,9': 'dim7' };
      const lowest = Math.min.apply(null, list) % 12;
      const order = [lowest].concat(pcs.filter((p) => p !== lowest));
      for (const r of order) { const rel = pcs.map((p) => (p - r + 12) % 12).sort((a, b) => a - b).join(','); if (T[rel] != null) return M.NAMES[r] + T[rel]; }
      return '';
    }
    function describe() {
      const list = Array.from(down).sort((a, b) => a - b);
      if (!list.length) return;
      const cn = chordName(list);
      label.firstChild.textContent = cn || list.map((m) => M.noteName(m)).join('  ');
      label.lastChild.textContent = cn ? list.map((m) => M.noteName(m)).join(', ') : list.length === 1 ? 'Key ' + (list[0] - 20) + ' of 88' : '';
    }

    const kb = new Pia.Keyboard(kbRoot, { names, fingers: false, slide: true, onDown: (m, src, ts) => on(m, src, 0.72), onUp: (m, src) => off(m, src) });
    function on(m, src, vel) {
      const key = src + ':' + m;
      if (!(src === 'midi' && !st.settings.midiSound)) held[key] = Pia.audio.down(m, vel);
      if (src.charAt(0) !== 'p') kb.press(m);
      down.add(m); describe();
    }
    function off(m, src) {
      const key = src + ':' + m;
      if (held[key]) { Pia.audio.up(held[key]); delete held[key]; }
      if (src.charAt(0) !== 'p') kb.release(m);
      down.delete(m);
    }
    function shift(n) {
      if (lo + n < 24 || hi + n > 108) return;
      lo += n; hi += n; kb.pan = 0; kb.panTarget = 0; kb.setRange(lo, hi);
      range.textContent = M.noteName(lo) + ' to ' + M.noteName(hi);
      Pia.Input.setBases(Math.max(24, lo), Math.max(36, lo + 12));
    }
    el.append(
      h('div', { class: 'pr-top' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Leave free play', onclick: () => { G.location.hash = '#/'; } }, icon('close', 22)),
        h('div', { class: 'pr-title' }, h('strong', null, 'Free play')),
        octDown, range, octUp),
      h('div', { class: 'fp-mid' }, label,
        h('div', { class: 'fp-tools' }, h('label', { class: 'inline' }, 'Chord', rootSel, typeSel), pedalBtn, h('label', { class: 'inline' }, 'Note names', namesSw))),
      h('div', { class: 'pr-kbwrap' }, kbRoot));
    const ro = typeof G.ResizeObserver === 'function' ? new G.ResizeObserver(() => kb.resize()) : null;
    setTimeout(() => {
      Pia.Input.attach((m, src, ts, vel) => on(m, src, vel), (m, src) => off(m, src));
      kb.setRange(lo, hi); kb.setLabels(names, false);
      range.textContent = M.noteName(lo) + ' to ' + M.noteName(hi);
      Pia.Input.setBases(lo, lo + 12);
      if (ro) ro.observe(kbRoot);
    }, 0);
    const onVis = () => { if (!G.document.hidden) Pia.audio.unlock(); };
    G.document.addEventListener('visibilitychange', onVis);
    return { el, fullscreen: true, destroy() { Pia.Input.detach(); Pia.audio.setPedal(false); Pia.audio.stopAll(); if (ro) ro.disconnect(); G.document.removeEventListener('visibilitychange', onVis); kb.destroy(); } };
  };
})(typeof window !== 'undefined' ? window : globalThis);
