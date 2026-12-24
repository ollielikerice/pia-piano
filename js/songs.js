/* songs.js — the built-in song library (all public-domain tunes) and the song registry.
   Each song is a melody ("tune") plus one chord per bar ("chords"). The three difficulty
   levels for each hand are generated from those two lines — see music.js › arrange(). */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  const M = Pia.Music;

  /* Tune notation:  PITCH[:beats]  sticky duration · r = rest · | = bar line
     Chords:         one group per bar, several chords share the bar equally */
  const DEFS = [
    {
      id: 'twinkle', title: 'Twinkle, Twinkle, Little Star', composer: 'Traditional', cat: 'kids', diff: 1, bpm: 92,
      note: 'A great first song. The right hand barely leaves the C–G position.',
      tune: `C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2 |
             G4:1 G4 F4 F4 | E4 E4 D4:2 | G4:1 G4 F4 F4 | E4 E4 D4:2 |
             C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2`,
      chords: 'C | F C | F C | G C | C F | C G | C F | C G | C | F C | F C | G C',
    },
    {
      id: 'mary', title: 'Mary Had a Little Lamb', composer: 'Traditional', cat: 'kids', diff: 1, bpm: 100,
      note: 'Only three finger positions to learn: E, D and C, then a hop up to G.',
      tune: `E4:1 D4 C4 D4 | E4 E4 E4:2 | D4:1 D4 D4:2 | E4:1 G4 G4:2 |
             E4:1 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4`,
      chords: 'C | C | G | C | C | C | G | C',
    },
    {
      id: 'buns', title: 'Hot Cross Buns', composer: 'Traditional', cat: 'kids', diff: 1, bpm: 96,
      note: 'Three notes, one tidy rhythm. Good for a warm-up.',
      tune: `E4:1 D4 C4:2 | E4:1 D4 C4:2 | C4:.5 C4 C4 C4 D4 D4 D4 D4 | E4:1 D4 C4:2`,
      chords: 'C | C | C | C',
    },
    {
      id: 'rowboat', title: 'Row, Row, Row Your Boat', composer: 'Traditional', cat: 'kids', diff: 1, bpm: 92, ts: [6, 8],
      note: 'Your first song in 6/8: count two big beats per bar, each split in three.',
      tune: `C4:1.5 C4 | C4:1 D4:.5 E4:1.5 | E4:1 D4:.5 E4:1 F4:.5 | G4:3 |
             C5:.5 C5 C5 G4 G4 G4 | E4 E4 E4 C4 C4 C4 | G4:1 F4:.5 E4:1 D4:.5 | C4:3`,
      chords: 'C | C | C | C | C | C | G7 | C',
    },
    {
      id: 'jacques', title: 'Frère Jacques', composer: 'Traditional', cat: 'folk', diff: 1, bpm: 100,
      note: 'Each phrase is played twice. The last two bars dip below middle C.',
      tune: `C4:1 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4:1 F4 G4:2 |
             G4:.5 A4 G4 F4 E4:1 C4:1 | G4:.5 A4 G4 F4 E4:1 C4:1 | C4:1 G3 C4:2 | C4:1 G3 C4:2`,
      chords: 'C | C | C | C | G7 C | G7 C | C | C',
    },
    {
      id: 'clair', title: 'Au Clair de la Lune', composer: 'Traditional French', cat: 'folk', diff: 1, bpm: 92,
      note: 'Slow and singing. The middle section drops below middle C.',
      tune: `C4:1 C4 C4 D4 | E4:2 D4:2 | C4:1 E4 D4 D4 | C4:4 |
             C4:1 C4 C4 D4 | E4:2 D4:2 | C4:1 E4 D4 D4 | C4:4 |
             D4:1 D4 D4 D4 | A3:2 A3:2 | D4:1 C4 B3 A3 | G3:4 |
             C4:1 C4 C4 D4 | E4:2 D4:2 | C4:1 E4 D4 D4 | C4:4`,
      chords: 'C | C G | C G | C | C | C G | C G | C | G | Am | G | G | C | C G | C G | C',
    },
    {
      id: 'birthday', title: 'Happy Birthday to You', composer: 'Traditional', cat: 'kids', diff: 2, bpm: 104, ts: [3, 4], pickup: 1,
      note: 'The song starts on a pickup: two quick notes before bar 1.',
      tune: `G4:.75 G4:.25 | A4:1 G4 C5 | B4:2 G4:.75 G4:.25 | A4:1 G4 D5 | C5:2 G4:.75 G4:.25 |
             G5:1 E5 C5 | B4:1 A4 F5:.75 F5:.25 | E5:1 C5 D5 | C5:3`,
      chords: 'C | G7 | G7 | C | C | G7 | C | C',
    },
    {
      id: 'ode', title: 'Ode to Joy', composer: 'Ludwig van Beethoven', cat: 'classical', diff: 2, bpm: 100,
      note: 'From the Ninth Symphony. Watch the dotted rhythm at the end of lines 1 and 2.',
      tune: `E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 |
             E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2 |
             D4:1 D4 E4 C4 | D4 E4:.5 F4:.5 E4:1 C4:1 | D4:1 E4:.5 F4:.5 E4:1 D4:1 | C4:1 D4:1 G3:2 |
             E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2`,
      chords: 'C | C G7 | C | C G7 | C | C G7 | C | G7 C | G7 C | G7 C | G7 | C G7 | C | C G7 | C | G7 C',
    },
    {
      id: 'jingle', title: 'Jingle Bells', composer: 'James Lord Pierpont', cat: 'holiday', diff: 2, bpm: 112,
      note: 'The famous chorus. Bar 16 is a happy full stop.',
      tune: `E4:1 E4 E4:2 | E4:1 E4 E4:2 | E4:1 G4 C4:1.5 D4:.5 | E4:4 |
             F4:1 F4 F4:1.5 F4:.5 | F4:1 E4 E4 E4:.5 E4:.5 | E4:1 D4 D4 E4 | D4:2 G4:2 |
             E4:1 E4 E4:2 | E4:1 E4 E4:2 | E4:1 G4 C4:1.5 D4:.5 | E4:4 |
             F4:1 F4 F4:1.5 F4:.5 | F4:1 E4 E4 E4:.5 E4:.5 | G4:1 G4 F4 D4 | C4:4`,
      chords: 'C | C | C | C | F | C | C G7 | G7 | C | C | C | C | F | C | C G7 | C',
    },
    {
      id: 'canon', title: 'Canon in D (simple theme)', composer: 'Johann Pachelbel', cat: 'classical', diff: 2, bpm: 72,
      note: 'Two black keys, F♯ and C♯. The chords repeat every four bars, so the bass is easy to learn.',
      tune: `F#5:2 E5:2 | D5:2 C#5:2 | B4:2 A4:2 | B4:2 C#5:2 |
             D5:2 C#5:2 | B4:2 A4:2 | G4:2 F#4:2 | G4:2 E4:2 | D5:4`,
      chords: 'D A | Bm F#m | G D | G A | D A | Bm F#m | G D | G A | D',
    },
  ];

  const CATS = [
    { id: 'all', label: 'All' },
    { id: 'fav', label: 'Favorites' },
    { id: 'kids', label: 'Kids' },
    { id: 'folk', label: 'Folk' },
    { id: 'classical', label: 'Classical' },
    { id: 'holiday', label: 'Holiday' },
    { id: 'mine', label: 'My imports' },
  ];

  const built = DEFS.map((d) => {
    const meta = M.songMeta(d);
    return Object.assign({ built: true, ts: meta.ts, mb: meta.mb, pulse: meta.pulse, pickup: meta.pickup }, d);
  });

  let imported = [];
  const cache = {};

  function setImported(list) {
    imported = (list || []).map((s) => {
      const meta = M.songMeta(s);
      return Object.assign({ imported: true, cat: 'mine', diff: 2 }, s, { ts: meta.ts, mb: meta.mb, pulse: meta.pulse, pickup: meta.pickup });
    });
  }
  const all = () => built.concat(imported);
  const get = (id) => all().find((s) => s.id === id) || null;

  /* → { R, L, end, bars, lo, hi, song } — arrangement for the chosen levels */
  function arrangement(song, levels) {
    levels = Object.assign({ R: 'easy', L: 'easy' }, levels || {});
    const key = song.id + '|' + levels.R + '|' + levels.L;
    if (cache[key]) return cache[key];
    let R, L;
    if (song.imported) {
      R = song.notes.R.map((n) => Object.assign({}, n, { h: 'R' }));
      L = song.notes.L.map((n) => Object.assign({}, n, { h: 'L' }));
    } else {
      const a = M.arrange(song, levels);
      R = a.R;
      L = a.L;
    }
    let end = 0, lo = 127, hi = 0;
    for (const n of R.concat(L)) {
      end = Math.max(end, n.t + n.d);
      lo = Math.min(lo, n.m);
      hi = Math.max(hi, n.m);
    }
    if (lo > hi) { lo = 60; hi = 72; }
    const bars = Math.max(1, Math.ceil((end - song.pickup) / song.mb - 1e-6));
    return (cache[key] = { R, L, end, bars, lo, hi, song });
  }
  const clearCache = () => Object.keys(cache).forEach((k) => delete cache[k]);

  Pia.Songs = { DEFS, CATS, all, get, setImported, arrangement, clearCache };
})(typeof window !== 'undefined' ? window : globalThis);
