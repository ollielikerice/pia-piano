/* store.js — everything the app remembers lives in this device's localStorage:
   profile, settings, per-song results, practice days and imported songs. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const KEY = 'pia.v1';
  const { dayKey, addDays } = Pia.fmt;

  const defaults = () => ({
    v: 1,
    profile: { name: '', level: 'beginner', goalMin: 10, goalDays: 3, onboarded: false, created: Date.now() },
    settings: {
      theme: 'auto', volume: 0.85, names: true, fingers: true, voice: true, midiSound: true,
      latency: 0, micSens: 0.5, micOctave: false, micTune: 0, aiKey: '', aiModel: 'claude-haiku-5-5', metronomeInPractice: false, midiAuto: false, input: 'screen',
      wait: true, voiceName: '', voicePace: 3, voiceExpr: 3,
    },
    songs: {},
    sessions: [],
    days: {},
    imported: [],
    chat: [],
  });

  function merge(base, extra) {
    for (const k in extra) {
      if (extra[k] && typeof extra[k] === 'object' && !Array.isArray(extra[k]) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) merge(base[k], extra[k]);
      else base[k] = extra[k];
    }
    return base;
  }

  let state = defaults();
  let memoryOnly = false;
  try {
    const raw = G.localStorage && G.localStorage.getItem(KEY);
    if (raw) state = merge(defaults(), JSON.parse(raw));
  } catch (e) { memoryOnly = true; }

  let timer = null;
  function save(now) {
    clearTimeout(timer);
    const write = () => {
      try { G.localStorage.setItem(KEY, JSON.stringify(state)); memoryOnly = false; }
      catch (e) { memoryOnly = true; Pia.bus.emit('storage-error', e); }
    };
    if (now) write(); else timer = setTimeout(write, 200);
  }
  if (G.addEventListener) G.addEventListener('pagehide', () => save(true));
  if (G.document) G.document.addEventListener('visibilitychange', () => { if (G.document.hidden) save(true); });

  const Store = {
    get: () => state,
    save,
    isMemoryOnly: () => memoryOnly,
    set(path, value) {
      const parts = path.split('.');
      let o = state;
      while (parts.length > 1) o = o[parts.shift()];
      o[parts[0]] = value;
      save();
      Pia.bus.emit('store', path);
    },
    song(id) {
      return state.songs[id] || (state.songs[id] = { plays: 0, best: 0, stars: 0, last: 0, fav: false, weak: {}, levels: { R: 'easy', L: 'easy' }, hands: 'both' });
    },

    /* a finished practice pass → history, song stats and the practice calendar */
    addSession(rec) {
      state.sessions.unshift(rec);
      if (state.sessions.length > 300) state.sessions.length = 300;
      const k = dayKey(rec.ts);
      state.days[k] = (state.days[k] || 0) + Math.round(rec.seconds);
      const s = Store.song(rec.songId);
      s.last = rec.ts;
      if (rec.full) { // only a pass through the whole song, with every hand, counts towards the record
        s.plays++;
        if (rec.overall >= s.best) s.best = Math.round(rec.overall);
        s.stars = Math.max(s.stars, rec.stars);
      }
      if (rec.perMeasure) {
        for (const m in rec.perMeasure) {
          const p = rec.perMeasure[m];
          if (!p.n) continue;
          const e = p.bad / p.n;
          s.weak[m] = s.weak[m] == null ? e : Math.round((s.weak[m] * 0.5 + e * 0.5) * 100) / 100;
        }
      }
      Store.noteStreak();
      save();
      Pia.bus.emit('store', 'sessions');
    },
    addSeconds(sec) {
      const k = dayKey(Date.now());
      state.days[k] = (state.days[k] || 0) + Math.round(sec);
      Store.noteStreak();
      save();
    },
    noteStreak() { state.maxStreak = Math.max(state.maxStreak || 0, Store.streak()); },

    /* ---- derived progress ---- */
    todaySeconds() { return state.days[dayKey(Date.now())] || 0; },
    counted(key) { return (state.days[key] || 0) >= 60; },
    streak() {
      let d = dayKey(Date.now());
      if (!Store.counted(d)) d = addDays(d, -1);
      let n = 0;
      while (Store.counted(d)) { n++; d = addDays(d, -1); }
      return n;
    },
    weekStartKey(ts) {
      const d = new Date(ts);
      const off = (d.getDay() + 6) % 7; // Monday = 0
      return addDays(dayKey(ts), -off);
    },
    week(ts) {
      const start = Store.weekStartKey(ts || Date.now());
      const today = dayKey(Date.now());
      const letters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
      return letters.map((l, i) => {
        const key = addDays(start, i);
        const sec = state.days[key] || 0;
        return { key, letter: l, sec, done: sec >= state.profile.goalMin * 60, played: sec >= 60, today: key === today, future: key > today };
      });
    },
    weekStats(ts) {
      const w = Store.week(ts);
      const goalDays = state.profile.goalDays;
      return { days: w, minutes: w.reduce((a, d) => a + d.sec, 0) / 60, met: w.filter((d) => d.done).length, goalDays, goalMin: state.profile.goalMin };
    },
    // consecutive weeks (ending this week or last week) that reached the weekly goal
    weekStreak() {
      let ts = Date.now();
      let n = 0;
      const cur = Store.weekStats(ts);
      if (cur.met >= cur.goalDays) n++;
      for (let i = 0; i < 52; i++) {
        ts -= 7 * 86400000;
        const w = Store.weekStats(ts);
        if (w.met >= w.goalDays) n++;
        else break;
      }
      return n;
    },
    totalSeconds() { return Object.values(state.days).reduce((a, b) => a + b, 0); },
    last14() {
      const out = [];
      let k = dayKey(Date.now());
      for (let i = 0; i < 14; i++) { out.unshift({ key: k, sec: state.days[k] || 0 }); k = addDays(k, -1); }
      return out;
    },

    /* ---- imported songs ---- */
    addImported(song) { state.imported.push(song); save(true); Pia.Songs.setImported(state.imported); Pia.Songs.clearCache(); },
    removeImported(id) {
      state.imported = state.imported.filter((s) => s.id !== id);
      delete state.songs[id];
      save(true);
      Pia.Songs.setImported(state.imported);
      Pia.Songs.clearCache();
    },

    /* ---- backup ---- */
    exportJSON() { return JSON.stringify(state); },
    importJSON(text) {
      const data = JSON.parse(text);
      if (!data || typeof data !== 'object' || !data.profile) throw new Error('This file is not a Pia backup.');
      state = merge(defaults(), data);
      save(true);
      Pia.Songs.setImported(state.imported);
      Pia.Songs.clearCache();
    },
    reset() { state = defaults(); save(true); Pia.Songs.setImported([]); Pia.Songs.clearCache(); },
  };

  Pia.Store = Store;
})(typeof window !== 'undefined' ? window : globalThis);
