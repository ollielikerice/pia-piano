/* input.js — every way of playing a note besides touching the screen:
   the computer keyboard (two rows laid out like piano keys) and Web MIDI keyboards. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});

  // physical key positions (KeyboardEvent.code), so it works on any keyboard layout
  const LOWER = { KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16 };
  const UPPER = { KeyQ: 0, Digit2: 1, KeyW: 2, Digit3: 3, KeyE: 4, KeyR: 5, Digit5: 6, KeyT: 7, Digit6: 8, KeyY: 9, Digit7: 10, KeyU: 11, KeyI: 12, Digit9: 13, KeyO: 14, Digit0: 15, KeyP: 16 };

  let handlers = { down: null, up: null };
  let attached = false;
  const pressed = {}; // e.code → midi, so a key lifts the note it started even if the octave changed
  const midiHeld = {};

  const typing = (t) => t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);

  function keyDown(e) {
    if (!attached || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      Input.shift(e.code === 'ArrowLeft' ? -12 : 12);
      e.preventDefault();
      return;
    }
    const off = LOWER[e.code] != null ? Input.bases.lower + LOWER[e.code] : UPPER[e.code] != null ? Input.bases.upper + UPPER[e.code] : null;
    if (off == null) return;
    e.preventDefault();
    if (e.repeat || pressed[e.code] != null) return;
    pressed[e.code] = off;
    if (handlers.down) handlers.down(off, 'kbd', e.timeStamp, 0.75);
  }
  function keyUp(e) {
    const m = pressed[e.code];
    if (m == null) return;
    delete pressed[e.code];
    if (handlers.up) handlers.up(m, 'kbd');
  }
  function releaseAll() {
    Object.keys(pressed).forEach((c) => { const m = pressed[c]; delete pressed[c]; if (handlers.up) handlers.up(m, 'kbd'); });
  }

  function onMidi(e) {
    const d = e.data;
    if (!d || d.length < 2) return;
    const cmd = d[0] & 0xf0;
    const note = d[1], vel = d.length > 2 ? d[2] : 0;
    if (cmd === 0x90 && vel > 0) {
      midiHeld[note] = true;
      if (handlers.down) handlers.down(note, 'midi', e.timeStamp, Math.max(0.2, vel / 127));
    } else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) {
      delete midiHeld[note];
      if (handlers.up) handlers.up(note, 'midi');
    } else if (cmd === 0xb0 && note === 64) {
      if (Pia.audio) Pia.audio.setPedal(vel >= 64);
    }
  }

  const Input = {
    bases: { lower: 48, upper: 60 },
    midi: { supported: !!(G.navigator && G.navigator.requestMIDIAccess), status: 'idle', devices: [] },

    /* the active screen says who should hear notes: down(midi, source, timeStamp, velocity) / up(midi, source) */
    attach(down, up) {
      handlers = { down, up };
      if (!attached) {
        attached = true;
        G.addEventListener('keydown', keyDown);
        G.addEventListener('keyup', keyUp);
        G.addEventListener('blur', releaseAll);
      }
    },
    detach() {
      releaseAll();
      handlers = { down: null, up: null };
      if (attached) {
        attached = false;
        G.removeEventListener('keydown', keyDown);
        G.removeEventListener('keyup', keyUp);
        G.removeEventListener('blur', releaseAll);
      }
    },
    setBases(lower, upper) {
      Input.bases.lower = Math.max(12, Math.min(96, lower));
      Input.bases.upper = Math.max(24, Math.min(108, upper));
    },
    shift(semis) {
      const lo = Input.bases.lower + semis, up = Input.bases.upper + semis;
      if (lo < 12 || up > 96) return;
      Input.bases.lower = lo; Input.bases.upper = up;
      Pia.bus.emit('kbd-shift', Input.bases);
    },
    // letters shown on keys: a map midi → letter for the current bases
    letters() {
      const out = {};
      const L = { KeyZ: 'Z', KeyS: 'S', KeyX: 'X', KeyD: 'D', KeyC: 'C', KeyV: 'V', KeyG: 'G', KeyB: 'B', KeyH: 'H', KeyN: 'N', KeyJ: 'J', KeyM: 'M', Comma: ',', KeyL: 'L', Period: '.', Semicolon: ';', Slash: '/' };
      const U = { KeyQ: 'Q', Digit2: '2', KeyW: 'W', Digit3: '3', KeyE: 'E', KeyR: 'R', Digit5: '5', KeyT: 'T', Digit6: '6', KeyY: 'Y', Digit7: '7', KeyU: 'U', KeyI: 'I', Digit9: '9', KeyO: 'O', Digit0: '0', KeyP: 'P' };
      for (const c in LOWER) out[Input.bases.lower + LOWER[c]] = L[c];
      for (const c in UPPER) out[Input.bases.upper + UPPER[c]] = U[c];
      return out;
    },

    /* ---- Web MIDI (Chrome, Edge and Android; not iPhone/iPad Safari) ---- */
    async connectMidi() {
      if (!Input.midi.supported) { Input.midi.status = 'unsupported'; Pia.bus.emit('midi', []); return false; }
      try {
        const access = await G.navigator.requestMIDIAccess({ sysex: false });
        const wire = () => {
          const names = [];
          access.inputs.forEach((inp) => { names.push(inp.name || 'MIDI keyboard'); inp.onmidimessage = onMidi; });
          Input.midi.devices = names;
          Input.midi.status = 'ready';
          Pia.bus.emit('midi', names);
        };
        access.onstatechange = wire;
        wire();
        return true;
      } catch (e) {
        Input.midi.status = 'denied';
        Pia.bus.emit('midi', []);
        return false;
      }
    },
  };

  Pia.Input = Input;
})(typeof window !== 'undefined' ? window : globalThis);
