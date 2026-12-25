/* config.js — the app's name lives here. Change these strings to rename the app and its coach;
   also update "name" and "short_name" in manifest.webmanifest and the <title> in index.html. */
(function (G) {
  'use strict';
  const Pia = (G.Pia = G.Pia || {});
  Pia.config = {
    name: 'Pia',
    full: 'Pia: Piano Coach',
    coach: 'Pia',
    version: '1.1.1',
  };
})(typeof window !== 'undefined' ? window : globalThis);
