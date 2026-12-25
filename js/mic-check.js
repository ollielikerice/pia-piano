/* mic-check.js — "Check my microphone". Shows what Pia hears while you play a key or two:
   the note, how noisy the room is, whether the volume is right, and how your piano is tuned.
   Opened from Settings and from the practice settings. It has its own listening session, and stops when it closes. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const h = Pia.h, ui = Pia.ui, M = Pia.Music;

  const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

  Pia.micCheck = function (o) {
    o = o || {};
    const store = Pia.Store, st = store.get(), mc = Pia.Mic;
    const seen = { at: 0, group: [], groupAt: 0, db: [], notes: 0 };

    const status = h('p', { class: 'mc-status', role: 'status' }, 'Starting the microphone\u2026 If your browser asks, choose Allow.');
    const note = h('div', { class: 'mc-note', 'aria-hidden': 'true' }, '\u2013');
    const sub = h('div', { class: 'mc-sub' }, 'Play any key on your piano.');
    const read = h('div', { class: 'mc-read' }, note, sub);
    const meter = h('div', { class: 'mc-meter', 'aria-hidden': 'true' }, h('i'));
    const row = (name) => {
      const dot = h('span', { class: 'mc-dot' }), text = h('small', null, 'Play a key to find out.');
      return { dot, text, el: h('li', { class: 'mc-row' }, dot, h('div', null, h('b', null, name), text)) };
    };
    const room = row('Room'), vol = row('Volume'), tune = row('Tuning');
    room.text.textContent = 'Measuring\u2026';
    const checks = h('ul', { class: 'mc-checks' }, room.el, vol.el, tune.el);
    const sens = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(st.settings.micSens * 100), 'aria-label': 'Microphone sensitivity', oninput: () => { store.set('settings.micSens', +sens.value / 100); mc.setSens(+sens.value / 100); } });
    const sensRow = h('div', { class: 'prow mc-sens' }, h('div', { class: 'prow-l' }, h('label', null, 'Sensitivity'), h('small', null, 'Raise it if quiet notes are missed. Lower it if the room is noisy.')), h('div', { class: 'prow-c' }, h('div', { class: 'range-wrap' }, sens)));
    const done = h('button', { class: 'btn primary', type: 'button', onclick: () => m.close() }, 'Done');
    const body = h('div', { class: 'mcheck' }, status, read, meter, checks, sensRow, h('div', { class: 'row-end' }, done));
    const m = ui.modal(body, { title: 'Microphone check', cls: 'mcheck-modal', onClose: () => {
      if (mc.tuningMass >= 12 && Math.abs(mc.tuning - (st.settings.micTune || 0)) >= 2) store.set('settings.micTune', mc.tuning);
      mc.stop();
      if (o.onClose) o.onClose();
    } });

    // a tap is what lets a phone restart its sound engine and reconnect the microphone
    const onTap = () => mc.wake();
    body.addEventListener('click', onTap);
    body.addEventListener('touchend', onTap, { passive: true });

    const set = (r, cls, text) => { r.dot.className = 'mc-dot ' + cls; if (r.text.textContent !== text) r.text.textContent = text; };

    // every note heard, grouped into "what was played together"
    function onNote(midi, t, info) {
      const now = G.performance.now();
      if (now - seen.groupAt > 300) seen.group = [];
      seen.group.push(midi);
      seen.groupAt = now;
      seen.at = now;
      if (info && info.lvl > 0) { seen.db.push(mc.db(info.lvl)); if (seen.db.length > 6) seen.db.shift(); }
      seen.notes++;
      return 'neutral';
    }

    function update() {
      const now = G.performance.now();
      if (mc.health === 'silent' || mc.health === 'muted') {
        status.className = 'mc-status bad';
        status.textContent = mc.health === 'muted' ? 'The phone has silenced the microphone. Tap the screen to reconnect it.' : 'The microphone is connected, but no sound is coming through. Tap the screen, or run the Audio check.';
      } else if (status.className.indexOf('bad') >= 0 && mc.running) { status.className = 'mc-status'; status.textContent = 'Listening. Stay quiet for a moment, then play a key.'; }
      meter.firstChild.style.transform = 'scaleX(' + mc.level.toFixed(2) + ')';
      // the note
      // the notes still ringing, plus what was just played together (a chord's notes fade at slightly different moments;
      // the readout keeps the whole chord on screen for a couple of seconds so there is time to read it)
      const ringing = mc.heard.map((n) => n.m);
      const recent = now - seen.at < 2500 ? seen.group : [];
      const all = Array.from(new Set(ringing.concat(recent))).sort((a, b) => a - b).map((x) => M.noteName(x));
      const live = ringing.length > 0;
      const shown = all.length ? all : null;
      const txt = shown ? (shown.length > 4 ? shown.slice(0, 4).join(' ') + ' +' + (shown.length - 4) : shown.join(' ')) : '\u2013';
      if (note.textContent !== txt) note.textContent = txt;
      read.className = 'mc-read' + (live ? ' live' : shown ? ' old' : '');
      const hint = seen.notes ? (live ? 'Pia hears this.' : 'Play another key.') : 'Play any key on your piano.';
      if (sub.textContent !== hint) sub.textContent = hint;

      // the room
      const noise = mc.noiseDb, typ = median(seen.db);
      if (noise == null) set(room, '', 'Measuring\u2026');
      else if (Number.isFinite(typ)) {
        const snr = typ - noise;
        if (snr >= 30) set(room, 'ok', 'Quiet. Pia hears your notes clearly.');
        else if (snr >= 20) set(room, 'warn', 'A little background noise. Very soft notes may be missed.');
        else set(room, 'bad', 'Noisy. Move closer to the piano or find a quieter spot.');
      } else if (noise < -62) set(room, 'ok', 'Quiet.');
      else if (noise < -50) set(room, 'warn', 'A little background noise.');
      else set(room, 'bad', 'Noisy. Try a quieter spot.');

      // the volume
      if (mc.clip) set(vol, 'bad', 'Too loud. Move the phone a little farther from the piano.');
      else if (!Number.isFinite(typ)) set(vol, '', 'Play a key to find out.');
      else if (typ < -58) set(vol, 'warn', 'Quiet. Move the phone closer to the piano.');
      else set(vol, 'ok', 'Good level.');

      // the tuning
      if (mc.tuningMass < 8) set(tune, '', seen.notes ? 'Play a few more notes to measure it.' : 'Play a few notes to measure it.');
      else if (Math.abs(mc.tuning) <= 5) set(tune, 'ok', 'In tune with standard pitch (A = 440).');
      else set(tune, 'ok', 'About ' + Math.abs(mc.tuning) + ' cents ' + (mc.tuning < 0 ? 'flat' : 'sharp') + ' of standard pitch. Pia adjusts to it automatically.');
    }

    (async () => {
      const ok = await mc.start({ lo: 36, hi: 96, sens: st.settings.micSens, tune: st.settings.micTune || 0, onNote, onFrame: update, onStop: (msg) => { status.className = 'mc-status bad'; status.textContent = msg; } });
      if (m.closed) { mc.stop(); return; }
      if (!ok) {
        status.className = 'mc-status bad';
        status.textContent = mc.error || 'The microphone could not be started.';
        if (mc.help && mc.help.length) body.insertBefore(h('ol', { class: 'ac-steps' }, mc.help.map((t) => h('li', null, t))), status.nextSibling);
        body.insertBefore(h('div', { class: 'row-end wrap' }, h('button', { class: 'btn secondary small', type: 'button', onclick: () => { m.close(); Pia.audioCheck(); } }, 'Run the audio check')), done.parentNode);
        body.classList.add('failed');
        return;
      }
      status.textContent = 'Listening. Stay quiet for a moment, then play a key.';
    })();
    return m;
  };
})(typeof window !== 'undefined' ? window : globalThis);
