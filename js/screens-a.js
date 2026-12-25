/* screens-a.js — welcome, home, song list, song page and the MIDI import dialog. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  Pia.screens = Pia.screens || {};
  const h = Pia.h, icon = Pia.icon, ui = Pia.ui, Store = Pia.Store, F = Pia.fmt;
  const nm = () => Store.get().profile.name || '';

  const LEVELS = [{ v: 'easy', label: 'Easy' }, { v: 'medium', label: 'Medium' }, { v: 'hard', label: 'Hard' }];
  const LEVEL_TEXT = {
    R: { easy: 'Just the melody.', medium: 'The melody with a chord note underneath on the long notes.', hard: 'The melody with fuller chords.' },
    L: { easy: 'One bass note per chord.', medium: 'Bass and fifth, or oom-pah-pah in 3/4.', hard: 'A flowing pattern (Alberti, waltz or arpeggio).' },
  };

  /* what to learn next: unfinished songs, easiest first */
  function suggest(n, skipId) {
    const st = Store.get();
    const list = Pia.Songs.all().filter((s) => s.id !== skipId && (st.songs[s.id] ? st.songs[s.id].stars : 0) < 3);
    list.sort((a, b) => (a.diff - b.diff) || (st.songs[a.id] ? st.songs[a.id].plays : 0) - (st.songs[b.id] ? st.songs[b.id].plays : 0));
    return list.slice(0, n);
  }

  function songRow(s, o) {
    o = o || {};
    const r = Store.get().songs[s.id] || { stars: 0, best: 0, fav: false };
    const lv = (Store.get().songs[s.id] && Store.get().songs[s.id].levels) || { R: 'easy', L: 'easy' };
    return h('a', { class: 'song-row', href: '#/song/' + encodeURIComponent(s.id) },
      h('div', { class: 'art-box' }, ui.songArt(s, { w: 112, h: 60, levels: lv })),
      h('div', { class: 'song-t' },
        h('strong', null, s.title),
        h('span', { class: 'composer' }, s.composer),
        h('span', { class: 'song-m' }, ui.level(s.diff), r.stars ? ui.stars(r.stars) : h('span', { class: 'faint' }, r.best ? 'Best ' + r.best + '%' : 'Not played yet'))),
      r.fav ? h('span', { class: 'fav-on', 'aria-label': 'Favorite' }, icon('heart', 18)) : null,
      o.chevron === false ? null : h('span', { class: 'chev', 'aria-hidden': 'true' }, icon('next', 18)));
  }

  /* ======================= welcome ======================= */
  Pia.screens.onboarding = function () {
    const st = Store.get();
    let step = 0;
    const data = { name: st.profile.name || '', level: 'beginner', input: 'screen', plan: 'steady' };
    const root = h('div', { class: 'onb' });
    const PLANS = { light: [5, 2, 'Light: 5 minutes, 2 days a week'], steady: [10, 3, 'Steady: 10 minutes, 3 days a week'], keen: [15, 5, 'Keen: 15 minutes, 5 days a week'] };

    function choice(label, sub, on, click) {
      return h('button', { type: 'button', class: 'choice' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: click }, h('strong', null, label), sub ? h('span', null, sub) : null);
    }
    function finish() {
      const [min, days] = PLANS[data.plan];
      Store.get().profile = Object.assign(Store.get().profile, { name: data.name.trim() || 'friend', level: data.level, goalMin: min, goalDays: days, onboarded: true });
      Store.set('settings.input', data.input === 'mic' ? 'mic' : 'screen');
      if (data.input === 'midi' && Pia.Input.midi.supported) { Pia.Input.connectMidi().then((ok) => { if (ok) Store.set('settings.midiAuto', true); }); }
      const first = { beginner: 'twinkle', some: 'mary', returning: 'ode' }[data.level];
      const lv = { beginner: { R: 'easy', L: 'easy' }, some: { R: 'medium', L: 'easy' }, returning: { R: 'medium', L: 'medium' } }[data.level];
      Store.song(first).levels = lv;
      Store.save(true);
      G.location.hash = '#/learn/' + first;
    }
    function render() {
      root.textContent = '';
      const dots = h('div', { class: 'dots', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => h('i', { class: i === step ? 'on' : '' })));
      let body;
      if (step === 0) {
        const input = h('input', { type: 'text', class: 'field', placeholder: 'Your first name', value: data.name, autocomplete: 'given-name', maxlength: 24, 'aria-label': 'Your name', oninput: () => { data.name = input.value; }, onkeydown: (e) => { if (e.key === 'Enter') { step = 1; render(); } } });
        body = [
          h('div', { class: 'onb-mark' }, ui.mark(72)),
          h('h1', { tabindex: -1 }, 'Hi, I\u2019m ' + Pia.config.coach + '.'),
          h('p', { class: 'lede' }, 'I\u2019m your piano coach. I plan short lessons, listen while you play and keep track of your progress. What should I call you?'),
          input,
          h('div', { class: 'row-end' }, h('button', { class: 'btn primary big', type: 'button', onclick: () => { step = 1; render(); } }, 'Next')),
        ];
        setTimeout(() => input.focus(), 50);
      } else if (step === 1) {
        body = [
          h('h1', { tabindex: -1 }, 'How much piano have you played?'),
          h('p', { class: 'lede' }, 'This only decides where we start. You can change any level later.'),
          h('div', { class: 'choices' },
            choice('I\u2019m brand new', 'We start with the very first steps.', data.level === 'beginner', () => { data.level = 'beginner'; render(); }),
            choice('I know a little', 'I have played some notes before.', data.level === 'some', () => { data.level = 'some'; render(); }),
            choice('I\u2019m coming back', 'I played years ago and want to get going again.', data.level === 'returning', () => { data.level = 'returning'; render(); })),
          h('div', { class: 'row-between' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { step = 0; render(); } }, 'Back'), h('button', { class: 'btn primary big', type: 'button', onclick: () => { step = 2; render(); } }, 'Next')),
        ];
      } else {
        const planText = h('p', { class: 'note-line' }, PLANS[data.plan][2]);
        body = [
          h('h1', { tabindex: -1 }, 'How will you play?'),
          h('div', { class: 'choices' },
            choice('On this screen', 'Touch the keys, or use a computer keyboard.', data.input === 'screen', () => { data.input = 'screen'; render(); }),
            choice('A keyboard or digital piano', Pia.Input.midi.supported ? 'Connect it with a USB cable.' : 'Not available in this browser. Choose another option.', data.input === 'midi', () => { if (!Pia.Input.midi.supported) { Pia.toast('This browser cannot use MIDI keyboards.'); return; } data.input = 'midi'; render(); }),
            choice('My own piano, with the microphone', 'I listen to the sound. Beta: best one hand at a time.', data.input === 'mic', () => { data.input = 'mic'; render(); })),
          h('p', { class: 'lede small' }, 'Your weekly goal'),
          ui.seg(Object.keys(PLANS).map((k) => ({ v: k, label: k.charAt(0).toUpperCase() + k.slice(1) })), data.plan, (v) => { data.plan = v; planText.textContent = PLANS[v][2]; }, 'Weekly goal'),
          planText,
          h('div', { class: 'row-between' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { step = 1; render(); } }, 'Back'), h('button', { class: 'btn primary big', type: 'button', onclick: finish }, 'Start my first song')),
        ];
      }
      root.append(dots, ...body);
      const t = root.querySelector('h1'); if (t && step > 0) t.focus({ preventScroll: true });
    }
    render();
    return { el: h('div', { class: 'page onb-page' }, root), fullscreen: true };
  };

  /* ======================= home ======================= */
  Pia.screens.home = function () {
    const st = Store.get();
    const week = Store.week();
    const todayMin = Store.todaySeconds() / 60;
    const goal = st.profile.goalMin;
    const streak = Store.streak();
    const ws = Store.weekStats();
    const left = Math.max(0, goal - todayMin);
    const lastRec = st.sessions[0];
    const lastSong = lastRec ? Pia.Songs.get(lastRec.songId) : null;
    const next = suggest(4, lastSong && lastSong.id);
    const learnTarget = lastSong && (st.songs[lastSong.id] ? st.songs[lastSong.id].stars : 0) < 3 ? lastSong : next[0] || Pia.Songs.get('twinkle');

    const hero = h('section', { class: 'hero', 'aria-label': 'Today' },
      ui.ring(Math.min(1, todayMin / goal), 132, Math.floor(todayMin) + '', 'of ' + goal + ' min'),
      h('div', { class: 'hero-t' },
        h('h2', null, left <= 0 ? 'Today\u2019s goal is done.' : F.fmtMin(left * 60) + ' more ' + (Math.ceil(left) === 1 ? 'minute' : 'minutes') + ' for today.'),
        h('p', null, left <= 0 ? 'Anything you play now is a bonus.' : 'A short lesson is enough. Pia picks up where you left off.'),
        h('div', { class: 'row wrap' },
          h('a', { class: 'btn primary big', href: '#/learn/' + encodeURIComponent(learnTarget.id) }, icon('wand', 20), 'Learn with ' + Pia.config.coach),
          h('a', { class: 'btn secondary', href: '#/free' }, icon('keys', 18), 'Free play'))));

    const weekSec = h('section', { class: 'weeksec', 'aria-label': 'This week' },
      h('h2', { class: 'sec' }, 'This week'),
      ui.weekKeys(week),
      h('p', { class: 'note-line' }, ws.met + ' of ' + ws.goalDays + ' goal days so far. Each key pressed down is a day you practiced.'));

    const cont = lastSong ? h('section', { class: 'contsec', 'aria-label': 'Continue' },
      h('h2', { class: 'sec' }, 'Pick up where you left off'),
      songRow(lastSong)) : null;

    const nextSec = h('section', { 'aria-label': 'Next songs' },
      h('h2', { class: 'sec' }, lastSong ? 'Next up' : 'Good songs to start with'),
      h('div', { class: 'songlist' }, next.map((s) => songRow(s))),
      h('p', null, h('a', { class: 'link', href: '#/songs' }, 'See all songs')));

    const hello = h('header', { class: 'page-h' },
      h('h1', { tabindex: -1 }, F.greeting() + (nm() ? ', ' + nm() : '')),
      h('p', { class: 'lede' }, streak > 0 ? (streak === 1 ? '1 day streak. Come back tomorrow to make it 2.' : streak + ' days in a row. Keep it going.') : 'Play for a minute today to start a streak.'));

    return { el: h('div', { class: 'page home' }, hello, hero, h('div', { class: 'home-cols' }, h('div', null, weekSec, cont), h('div', null, nextSec))) };
  };

  /* ======================= song list ======================= */
  Pia.screens.songs = function (ctx) {
    let cat = (ctx.query && ctx.query.cat) || 'all';
    let text = '';
    const list = h('div', { class: 'songlist grid' });
    const empty = h('div', { class: 'empty' });
    const search = h('input', { type: 'search', class: 'field', placeholder: 'Search songs', 'aria-label': 'Search songs', oninput: () => { text = search.value.trim().toLowerCase(); render(); } });
    const chips = h('div', { class: 'chips', role: 'tablist', 'aria-label': 'Song categories' });
    const file = h('input', { type: 'file', accept: '.mid,.midi,audio/midi,audio/x-midi', class: 'visually-hidden', 'aria-hidden': 'true', tabindex: -1, onchange: () => { const f = file.files[0]; file.value = ''; if (f) importMidi(f); } });

    function drawChips() {
      chips.textContent = '';
      Pia.Songs.CATS.forEach((c) => {
        if (c.id === 'mine' && !Store.get().imported.length && cat !== 'mine') return;
        chips.appendChild(h('button', { type: 'button', role: 'tab', class: 'chip' + (cat === c.id ? ' on' : ''), 'aria-selected': cat === c.id ? 'true' : 'false', onclick: () => { cat = c.id; drawChips(); render(); } }, c.label));
      });
    }
    function render() {
      const st = Store.get();
      let songs = Pia.Songs.all();
      if (cat === 'fav') songs = songs.filter((s) => st.songs[s.id] && st.songs[s.id].fav);
      else if (cat !== 'all') songs = songs.filter((s) => s.cat === cat);
      if (text) songs = songs.filter((s) => (s.title + ' ' + s.composer).toLowerCase().indexOf(text) >= 0);
      list.textContent = '';
      songs.forEach((s) => list.appendChild(songRow(s)));
      empty.textContent = '';
      if (!songs.length) {
        if (text) empty.append(h('p', null, 'No song matches \u201c' + text + '\u201d.'));
        else if (cat === 'fav') empty.append(h('p', null, 'Tap the heart on a song page to keep it here.'));
        else if (cat === 'mine') empty.append(h('p', null, 'You have not imported a song yet.'), h('button', { class: 'btn secondary', type: 'button', onclick: () => file.click() }, icon('upload', 18), 'Import a MIDI file'));
        else empty.append(h('p', null, 'Nothing here yet.'));
      }
    }
    drawChips(); render();
    const head = h('header', { class: 'page-h row-between' },
      h('div', null, h('h1', { tabindex: -1 }, 'Songs'), h('p', { class: 'lede' }, Pia.Songs.all().length + ' songs. Every song has three levels for each hand.')),
      h('button', { class: 'btn secondary', type: 'button', onclick: () => file.click() }, icon('upload', 18), 'Import MIDI'));
    return { el: h('div', { class: 'page songs' }, head, search, chips, list, empty, file) };
  };

  /* ======================= MIDI import ======================= */
  function importMidi(f) {
    if (f.size > 4 * 1024 * 1024) { Pia.toast('That file is larger than 4 MB. Pick a smaller MIDI file.', 4000); return; }
    const reader = new FileReader();
    reader.onerror = () => Pia.toast('The file could not be read.');
    reader.onload = () => {
      let parsed, info;
      try { parsed = Pia.MidiImport.parse(reader.result); info = Pia.MidiImport.describe(parsed); } catch (e) { Pia.toast(e.message, 4500); return; }
      if (!info.length) { Pia.toast('This MIDI file has no notes.', 4000); return; }
      const plan = Pia.MidiImport.autoPlan(info);
      let title = Pia.MidiImport.titleFromFile(f.name);
      const body = h('form', { class: 'import', onsubmit: (e) => { e.preventDefault(); go(); } });
      const titleIn = h('input', { type: 'text', class: 'field', value: title, maxlength: 60, 'aria-label': 'Song title', oninput: () => { title = titleIn.value; } });
      body.append(h('label', { class: 'lbl' }, 'Title'), titleIn,
        h('p', { class: 'note-line' }, 'Choose which track is played by which hand. If everything is on one track, split it at middle C.'));
      const rows = h('div', { class: 'tracks' });
      info.forEach((t) => {
        const sel = h('select', { class: 'field sm', 'aria-label': 'Hand for ' + t.name, onchange: () => { plan[t.index] = sel.value; } },
          [['R', 'Right hand'], ['L', 'Left hand'], ['split', 'Split at middle C'], ['skip', 'Leave out']].map(([v, l]) => h('option', { value: v, selected: plan[t.index] === v }, l)));
        rows.appendChild(h('div', { class: 'track' }, h('div', null, h('strong', null, t.name), h('small', null, t.count + ' notes' + (t.drums ? ', drums' : '') + ', ' + Pia.Music.noteName(t.lo) + ' to ' + Pia.Music.noteName(t.hi))), sel));
      });
      body.append(rows, h('div', { class: 'row-end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'submit' }, 'Import song')));
      const m = ui.modal(body, { title: 'Import ' + f.name, cls: 'wide' });
      function go() {
        try {
          const song = Pia.MidiImport.build(parsed, plan, { title: title.trim() || 'Imported song' });
          Store.addImported(song);
          m.close();
          Pia.toast('Imported. ' + (song.notes.R.length + song.notes.L.length) + ' notes.');
          G.location.hash = '#/song/' + encodeURIComponent(song.id);
        } catch (e) { Pia.toast(e.message, 4500); }
      }
    };
    reader.readAsArrayBuffer(f);
  }

  /* ======================= song page ======================= */
  Pia.screens.song = function (ctx) {
    const id = decodeURIComponent(ctx.args[0]);
    const song = Pia.Songs.get(id);
    if (!song) { Pia.toast('That song is not here any more.'); G.location.hash = '#/songs'; return { el: h('div') }; }
    const rec = Store.song(id);
    const imported = !!song.imported;
    const artBox = h('div', { class: 'song-art' });
    const drawArt = () => { artBox.textContent = ''; artBox.appendChild(ui.songArt(song, { w: 560, h: 132, levels: rec.levels })); };
    const rText = h('p', { class: 'note-line' }), lText = h('p', { class: 'note-line' });
    const syncText = () => { rText.textContent = LEVEL_TEXT.R[rec.levels.R]; lText.textContent = LEVEL_TEXT.L[rec.levels.L]; };
    rec.levels = rec.levels || { R: 'easy', L: 'easy' };
    drawArt(); syncText();
    const arr = Pia.Songs.arrangement(song, rec.levels);
    const hasBoth = arr.R.length && arr.L.length;

    const favBtn = h('button', { class: 'icon-btn' + (rec.fav ? ' on' : ''), type: 'button', 'aria-label': 'Favorite', 'aria-pressed': rec.fav ? 'true' : 'false', onclick: () => { rec.fav = !rec.fav; Store.save(); favBtn.classList.toggle('on', rec.fav); favBtn.setAttribute('aria-pressed', rec.fav ? 'true' : 'false'); } }, icon('heart', 22));

    const weak = Object.keys(rec.weak || {}).map(Number).filter((b) => b > 0 && rec.weak[b] >= 0.34).sort((a, b) => rec.weak[b] - rec.weak[a] || a - b).slice(0, 4);
    const weakBox = weak.length ? h('div', { class: 'weak' },
      h('p', null, weak.length === 1 ? 'Bar ' + weak[0] + ' needs work.' : 'Bars ' + weak.slice().sort((a, b) => a - b).join(', ') + ' need work.'),
      h('a', { class: 'btn secondary small', href: '#/play/' + encodeURIComponent(id) + '?from=' + Math.min.apply(null, weak) + '&to=' + Math.min(arr.bars, Math.min.apply(null, weak) + 1) + '&wait=1&speed=0.7&loop=1' }, icon('loop', 16), 'Practice them')) : null;

    const levelBlock = imported ? h('p', { class: 'note-line' }, 'Imported songs play as they were written, so there are no easy or hard versions.') : h('div', { class: 'levels' },
      h('div', { class: 'lvl' }, h('h3', null, h('span', { class: 'dot r' }), 'Right hand'), ui.seg(LEVELS, rec.levels.R, (v) => { rec.levels.R = v; Store.save(); drawArt(); syncText(); }, 'Right hand level'), rText),
      h('div', { class: 'lvl' }, h('h3', null, h('span', { class: 'dot l' }), 'Left hand'), ui.seg(LEVELS, rec.levels.L, (v) => { rec.levels.L = v; Store.save(); drawArt(); syncText(); }, 'Left hand level'), lText));

    const handsSeg = hasBoth ? ui.seg([{ v: 'right', label: 'Right hand' }, { v: 'left', label: 'Left hand' }, { v: 'both', label: 'Both hands' }], rec.hands || 'both', (v) => { rec.hands = v; Store.save(); }, 'Hands') : null;

    const del = imported ? h('button', { class: 'btn ghost danger-t', type: 'button', onclick: async () => { if (await ui.confirmBox('Delete \u201c' + song.title + '\u201d and its scores?', 'Delete', true)) { Store.removeImported(id); G.location.hash = '#/songs'; } } }, icon('trash', 18), 'Delete song') : null;

    const ts = song.ts ? song.ts[0] + '/' + song.ts[1] : '4/4';
    return { el: h('div', { class: 'page songpage' },
      h('a', { class: 'back', href: '#/songs' }, icon('back', 18), 'Songs'),
      h('header', { class: 'song-h' }, artBox,
        h('div', { class: 'song-h-t' },
          h('h1', { tabindex: -1 }, song.title),
          h('p', { class: 'composer' }, song.composer),
          song.note ? h('p', { class: 'lede' }, song.note) : null,
          h('p', { class: 'facts' }, arr.bars + ' bars, ' + song.bpm + ' beats per minute, ' + ts + ' time'),
          h('div', { class: 'stat-row' },
            h('div', null, h('b', null, rec.best ? rec.best + '%' : 'None'), h('small', null, 'Best score')),
            h('div', null, ui.stars(rec.stars), h('small', null, 'Stars')),
            h('div', null, h('b', null, String(rec.plays)), h('small', null, rec.plays === 1 ? 'Full run' : 'Full runs'))))),
      h('div', { class: 'song-body' },
        levelBlock,
        handsSeg ? h('div', { class: 'lvl' }, h('h3', null, 'Hands'), handsSeg) : null,
        weakBox,
        h('div', { class: 'actions' },
          h('a', { class: 'btn primary big', href: '#/learn/' + encodeURIComponent(id) }, icon('wand', 20), 'Learn with ' + Pia.config.coach),
          h('a', { class: 'btn secondary', href: '#/play/' + encodeURIComponent(id) }, icon('play', 18), 'Practice on my own'),
          favBtn),
        del)) };
  };
})(typeof window !== 'undefined' ? window : globalThis);
