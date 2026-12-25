/* audio-check.js — "Audio check". Tests the sound, Pia's voice and the microphone one step at a time on this device, says in
   plain words what is wrong and how to fix it, and shows the technical details that explain it (so they can be copied or screenshotted).
   Opened from Settings, from the practice panel and from microphone problems. It has its own listening session and stops when it closes.
   Also here: Pia.micProblem(), the small "the microphone did not start" card with the steps to fix it. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const h = Pia.h, ui = Pia.ui, icon = Pia.icon, M = Pia.Music;

  const stepsList = (list) => h('ol', { class: 'ac-steps' }, (list || []).map((t) => h('li', null, t)));

  /* the usual fixes, iPhone first */
  const ios = () => !!(Pia.env && Pia.env.ios);
  const SILENT = 'Look at the Ring/Silent switch on the left edge of the iPhone, above the volume buttons. If you can see orange, the phone is on silent: flip the switch toward the screen. (Some iPhones use the Action button or Control Center for this instead.)';
  const VOLUME = 'Press Volume Up on the side of the phone while a sound is playing, until the volume bar on the screen is high.';
  const OUTPUT = 'If Bluetooth headphones or a speaker are connected, the sound may be going there. Disconnect them or turn Bluetooth off.';
  const REOPEN = 'Close Safari completely (swipe up from the bottom of the screen, pause, flick Safari away), open this page again and run the check again.';
  const FIX = {
    sound: () => (ios() ? [SILENT, VOLUME, OUTPUT, REOPEN] : ['Turn up the volume on your device.', 'Check that the right speakers or headphones are chosen in your system sound settings.', 'Reload the page and try again.']),
    voice: () => (ios() ? [
      SILENT + ' iPhone mutes a web page\u2019s voice with this switch, even when other sounds still play.',
      VOLUME,
      'Tap the screen once, then tap Play Pia\u2019s voice again. iPhone only lets a page speak after a tap.',
      'Open the Settings app, then Accessibility, Spoken Content, Voices, and download an English voice. Then choose it in Pia\u2019s voice settings.',
      'Use Safari, not a browser inside another app.',
    ] : ['Turn up the volume on your device.', 'Open your system\u2019s speech or accessibility settings and make sure an English voice is installed.', 'Try another browser.']),
    micSilent: () => [
      'Tap the screen once. A tap lets the phone reconnect the microphone.',
      'Some iPhones silence the microphone while a voice is speaking. If you just played Pia\u2019s voice, wait a moment and tap again.',
      'Make a louder sound close to the phone, such as a clap. Quiet rooms can look silent.',
      'Check that nothing is covering the microphone, the tiny holes at the bottom edge of the iPhone.',
      'If you use headphones or AirPods, take them off or switch to the phone\u2019s own microphone.',
      'Close any app that may be using the microphone (a call, a recording, a video call).',
    ].concat(ios() ? [REOPEN, 'If it is still silent, restart the iPhone.'] : []),
  };

  /* one numbered test: a heading, what it does, buttons, a status line and the fixes */
  function stepCard(title, intro) {
    const dot = h('span', { class: 'ac-dot' });
    const status = h('p', { class: 'ac-status', role: 'status' });
    const out = h('div', { class: 'ac-out' });
    const actions = h('div', { class: 'ac-actions' });
    const el = h('section', { class: 'ac-step' }, h('div', { class: 'ac-head' }, dot, h('h3', null, title)), h('p', { class: 'ac-intro' }, intro), actions, status, out);
    return {
      el, out, actions,
      set(cls, text) { dot.className = 'ac-dot' + (cls ? ' ' + cls : ''); status.className = 'ac-status' + (cls ? ' ' + cls : ''); if (status.textContent !== text) status.textContent = text; },
      clear() { out.textContent = ''; },
    };
  }

  /* "Did you hear it?" with two answers */
  function ask(card, question, onYes, onNo) {
    card.clear();
    card.out.append(h('div', { class: 'ac-ask' }, h('span', null, question),
      h('button', { class: 'btn primary small', type: 'button', onclick: () => { card.clear(); onYes(); } }, 'Yes'),
      h('button', { class: 'btn secondary small', type: 'button', onclick: () => { card.clear(); onNo(); } }, 'No')));
  }

  Pia.audioCheck = function (o) {
    o = o || {};
    const store = Pia.Store, st = store.get(), mc = Pia.Mic, Sp = Pia.Coach.Speech, au = Pia.audio;
    let closed = false;
    let perm = 'unknown';
    try {
      const P = G.navigator.permissions;
      if (P && P.query) P.query({ name: 'microphone' }).then((r) => { perm = r.state; r.onchange = () => { perm = r.state; }; }, () => { /* not supported */ });
    } catch (e) { /* not supported */ }

    /* ---- 1. sound ---- */
    const snd = stepCard('Sound', 'Pia\u2019s piano and metronome. You should hear a short chord.');
    const sndBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: () => {
      snd.clear();
      snd.set('', 'Playing\u2026');
      au.testChord();
      G.setTimeout(() => {
        if (closed) return;
        const info = au.info();
        if (info.state !== 'running') {
          snd.set('bad', 'The phone has not started the sound engine (it says \u201c' + info.state + '\u201d). Tap Play a test chord again.');
          snd.out.append(stepsList(FIX.sound()));
          return;
        }
        snd.set('', 'Playing a chord now.');
        G.setTimeout(() => {
          if (closed) return;
          ask(snd, 'Did you hear a chord?',
            () => snd.set('ok', 'Sound works.'),
            () => { snd.set('bad', 'The sound engine is running, but you could not hear it. That is usually the phone\u2019s settings:'); snd.out.append(stepsList(FIX.sound())); });
        }, 700);
      }, 500);
    } }, icon('speaker', 16), 'Play a test chord');
    snd.actions.append(sndBtn);

    /* ---- 2. Pia's voice ---- */
    const voc = stepCard(Pia.config.coach + '\u2019s voice', 'The spoken tips and results. The phone reads a short sentence aloud.');
    let vocWaiting = false, vocFails = 0;
    const offSpeech = Pia.bus.on('speech', (e) => {
      if (closed || !vocWaiting) return;
      if (e.state === 'waiting') voc.set('', 'Asking the phone to speak\u2026');
      else if (e.state === 'speaking') voc.set('', 'The phone is speaking now.');
      else if (e.state === 'idle' && Sp.last !== 'the phone did not start speaking' && !Sp.trouble) {
        vocWaiting = false;
        ask(voc, 'Did you hear Pia speak?',
          () => voc.set('ok', 'The voice works.'),
          () => { voc.set('bad', 'The phone says it spoke, but you could not hear it. That is usually the silent switch or the volume:'); voc.out.append(stepsList(FIX.voice())); });
      } else if (e.state === 'stuck') {
        vocWaiting = false;
        voc.clear();
        vocFails++;
        if (e.trouble === 'blocked' && vocFails < 2) voc.set('bad', 'The phone ignored the voice. iPhone only lets a page speak after a tap, so tap Play ' + Pia.config.coach + '\u2019s voice once more.');
        else voc.set('bad', 'The phone still did not start speaking. The usual causes are below.');
        voc.out.append(stepsList(FIX.voice()));
      }
    });
    const vocBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: () => {
      voc.clear();
      if (!Sp.ok) { voc.set('bad', 'This browser has no speech voice.'); voc.out.append(stepsList(FIX.voice())); return; }
      vocWaiting = true;
      voc.set('', 'Asking the phone to speak\u2026');
      Sp.unlock();
      Sp.say('Hello, I am ' + Pia.config.coach + '. Can you hear me?', { force: true });
    } }, icon('speaker', 16), 'Play ' + Pia.config.coach + '\u2019s voice');
    voc.actions.append(vocBtn);

    /* ---- 3. microphone ---- */
    const mic = stepCard('Microphone', 'What Pia hears through the phone. Play a key on your piano, clap or whistle near the phone.');
    const meter = h('div', { class: 'mc-meter', 'aria-hidden': 'true' }, h('i'));
    const heard = h('p', { class: 'ac-heard' });
    const micBtnLabel = h('span', null, 'Start the microphone test');
    const micBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: () => toggleMic() }, icon('mic', 16), micBtnLabel);
    mic.actions.append(micBtn);
    mic.el.insertBefore(meter, mic.actions.nextSibling);
    mic.el.insertBefore(heard, meter.nextSibling);
    let micOn = false, micAt = 0, micLoud = 0, micTimer = 0, micDone = false;
    meter.hidden = true;
    // a tap is what lets a phone restart its sound engine and reconnect the microphone
    mic.el.addEventListener('click', () => { if (micOn) mc.wake(); });
    mic.el.addEventListener('touchend', () => { if (micOn) mc.wake(); }, { passive: true });

    function stopMic() {
      G.clearInterval(micTimer);
      micOn = false;
      mc.stop();
      micBtnLabel.textContent = 'Start the microphone test';
      meter.hidden = true;
      heard.textContent = '';
    }
    function tickMic() {
      if (closed || !micOn) return;
      meter.firstChild.style.transform = 'scaleX(' + mc.level.toFixed(2) + ')';
      const names = mc.heard.map((n) => M.noteName(n.m));
      heard.textContent = names.length ? 'Pia hears ' + names.slice(0, 4).join(' ') : '';
      if (mc.level > 0.3) micLoud++;
      const secs = (G.performance.now() - micAt) / 1000;
      if (mc.health === 'muted') {
        mic.set('bad', 'The phone has silenced the microphone.'); if (!micDone) { mic.clear(); mic.out.append(stepsList(FIX.micSilent())); micDone = true; }
      } else if (mc.health === 'silent') {
        mic.set('bad', 'The microphone is connected, but no sound is coming through.'); if (!micDone) { mic.clear(); mic.out.append(stepsList(FIX.micSilent())); micDone = true; }
      } else if (mc.status === 'paused') {
        mic.set('warn', 'The phone paused the sound engine. Tap the screen, or stop and start the test again.');
      } else if (micLoud >= 3) {
        mic.clear(); micDone = false;
        mic.set('ok', 'The microphone works. Pia can hear you' + (names.length ? ' and it hears ' + names.slice(0, 4).join(' ') : '') + '.');
      } else if (secs > 5) {
        mic.set('warn', 'Connected, but Pia has heard almost nothing yet. Play a key, clap or whistle close to the phone.');
      } else {
        micDone = false;
      }
    }
    async function toggleMic() {
      if (micOn) { stopMic(); mic.set('', 'Stopped.'); return; }
      mic.clear(); micDone = false; micLoud = 0;
      Sp.stop();
      mic.set('', 'Starting the microphone\u2026 If the phone asks, tap Allow.');
      micBtn.disabled = true;
      const ok = await mc.start({
        lo: 36, hi: 96, sens: st.settings.micSens, tune: st.settings.micTune || 0,
        onNote: () => 'neutral',
        onStop: (msg) => { if (!closed) { stopMic(); mic.set('bad', msg); } },
      });
      micBtn.disabled = false;
      if (closed) { mc.stop(); return; }
      if (!ok) {
        mic.set('bad', mc.error || 'The microphone could not be started.');
        mic.out.append(stepsList(mc.help));
        return;
      }
      micOn = true; micAt = G.performance.now();
      micBtnLabel.textContent = 'Stop the test';
      meter.hidden = false;
      mic.set('', 'Listening. Play a key, clap or whistle close to the phone.');
      micTimer = G.setInterval(tickMic, 250);
    }

    /* ---- details ---- */
    const text = () => {
      const env = Pia.env || {};
      const L = [];
      L.push(Pia.config.name + ' ' + Pia.config.version);
      L.push('Page: ' + G.location.origin + G.location.pathname + ' | secure: ' + (env.secure ? 'yes' : 'NO'));
      L.push('Device: ' + (env.ios ? (env.iphone ? 'iPhone' : 'iPad') : 'not an iPhone or iPad') + ' | opened as: ' + (env.standalone ? 'Home Screen app' : env.inApp ? 'inside another app' : 'browser tab'));
      L.push('Screen: ' + G.innerWidth + 'x' + G.innerHeight + ' at ' + (G.devicePixelRatio || 1) + 'x');
      L.push('Browser: ' + env.ua);
      const a = au.info();
      L.push('Sound: engine ' + a.state + (a.rate ? ' at ' + a.rate + ' Hz' : '') + ' | audio mode: ' + (a.sessionType || 'not offered') + (a.sessionState ? ' (' + a.sessionState + ')' : '') + (a.micMode ? ' [microphone mode]' : ''));
      const s = Sp.info();
      L.push('Voice: ' + (s.ok ? 'available' : 'NOT available') + ' | voices: ' + s.voices + ' (English: ' + s.english + ') | using: ' + s.picked + ' | allowed to speak: ' + (s.unlocked ? 'yes' : 'not yet') + (s.trouble ? ' | trouble: ' + s.trouble : '') + (s.last ? ' | last: ' + s.last : ''));
      const m = mc.info();
      L.push('Microphone: ' + (m.supported ? 'available' : 'NOT available') + ' | permission: ' + perm + ' | ' + m.status + ' | health: ' + m.health + (m.context ? ' | engine ' + m.context + ' at ' + m.rate + ' Hz' : '') + (m.track ? ' | track ' + m.track + (m.muted ? ' MUTED' : '') + (m.label ? ' \u201c' + m.label + '\u201d' : '') + (m.filters ? ' | phone filters on: ' + m.filters : '') : ''));
      if (mc.errorName) L.push('Last microphone error: ' + mc.errorName);
      const log = Pia.Diag.lines();
      if (log.length) { L.push(''); L.push('Log:'); log.forEach((x) => L.push(x)); }
      return L.join('\n');
    };
    const pre = h('pre', { class: 'ac-details', tabindex: 0 });
    const refresh = () => { if (!closed && det.open) pre.textContent = text(); };
    const det = h('details', { class: 'ac-more' }, h('summary', null, 'Technical details'),
      h('p', { class: 'note-line' }, 'If something still does not work, copy these details or take a screenshot of them.'),
      pre,
      h('div', { class: 'ac-actions' }, h('button', { class: 'btn secondary small', type: 'button', onclick: async () => {
        pre.textContent = text();
        try { await G.navigator.clipboard.writeText(pre.textContent); Pia.toast('Copied. Paste it into a message.'); }
        catch (e) {
          try { const r = G.document.createRange(); r.selectNodeContents(pre); const sel = G.getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch (x) { /* ok */ }
          Pia.toast('Selected. Press and hold the text, then choose Copy.');
        }
      } }, 'Copy details')));
    det.addEventListener('toggle', refresh);
    const timer = G.setInterval(refresh, 1000);

    const done = h('button', { class: 'btn primary', type: 'button', onclick: () => m.close() }, 'Done');
    const body = h('div', { class: 'acheck' },
      h('p', { class: 'ac-lede' }, 'Three quick tests, one at a time. If a test fails, the steps under it show how to fix it.'),
      snd.el, voc.el, mic.el, det, h('div', { class: 'row-end' }, done));
    const m = ui.modal(body, { title: 'Audio check', cls: 'acheck-modal', onClose: () => {
      closed = true;
      G.clearInterval(timer); G.clearInterval(micTimer);
      offSpeech();
      Sp.stop();
      mc.stop();
      if (o.onClose) o.onClose();
    } });
    return m;
  };

  /* the microphone did not start: say why, in steps, with a way into the Audio check */
  Pia.micProblem = function (o) {
    o = o || {};
    const mc = Pia.Mic;
    const body = h('div', { class: 'micprob' },
      h('p', { class: 'lead' }, mc.error || 'The microphone could not be started.'),
      mc.help && mc.help.length ? stepsList(mc.help) : null,
      h('div', { class: 'row-end wrap' },
        h('button', { class: 'btn secondary', type: 'button', onclick: () => { m.close(); Pia.audioCheck({ onClose: o.onClose }); } }, icon('mic', 18), 'Run the audio check'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => m.close() }, 'OK')));
    const m = ui.modal(body, { title: 'Microphone problem', cls: 'small', onClose: () => { if (o.onClose) o.onClose(); } });
    return m;
  };
})(typeof window !== 'undefined' ? window : globalThis);
