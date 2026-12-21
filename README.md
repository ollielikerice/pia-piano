# Pia: Piano Coach

A piano learning app for phones, iPads and computers. Songs fall toward an on-screen keyboard, you play them, and Pia listens, scores you and tells you what to practice next. It runs in the browser, works offline once installed, and needs no account, server or build step.

It is an independent project for personal use, inspired by apps like Artie. It shares no code, artwork, names or songs with them.

## What you get

- **Songs** with Easy, Medium and Hard versions for each hand. Ten public-domain songs are built in, and you can import your own MIDI files.
- **Falling notes** over a touch keyboard, with note names and finger numbers.
- **Wait Mode** (the notes wait for you), **In time** mode, section looping, tempo, hand selection, a metronome, and "Pia plays the other hand".
- **Learn with Pia**: short adaptive lessons. They start hands apart, move to hands together, and slow down or split a bar when you struggle.
- **Free Play** with chord detection.
- **Ways to play**: tap the on-screen keys, use a computer keyboard, plug in a MIDI keyboard, or use your microphone with a real piano.
- **A recap after every song**: score, stars, a bar-by-bar strip and spoken advice.
- **Ask Pia**: a practice Q&A. It works offline with built-in answers. Add your own Anthropic API key for open-ended answers (see "Ask Pia and your API key").
- Streak, weekly goal, favorites, light and dark themes.

## Put it on the web with GitHub Pages

Do this once, from a computer. After that you can open the app from any device.

1. Make a free account at github.com and sign in.
2. Click **+** (top right), then **New repository**. Name it, for example, `pia`. Choose **Public** and click **Create repository**. Free GitHub accounts can publish Pages only from public repositories.
3. Unzip this project. On the new repository's page, click **uploading an existing file**. Drag in everything inside the unzipped folder (`index.html`, `sw.js`, `manifest.webmanifest`, and the `css`, `js`, `fonts` and `icons` folders). `index.html` must end up at the top level of the repository, not inside another folder. Click **Commit changes**.
4. Open the repository's **Settings**, then **Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**. Choose the branch **main** and the folder **/ (root)**, then click **Save**.
5. Wait a minute or two and refresh that page. It shows your address, which looks like `https://YOUR-USERNAME.github.io/pia/`. Open it.

The app is plain files, so any static host works too (Netlify, Cloudflare Pages and similar). Upload the folder as it is; there is nothing to build.

## Install it like an app

Open your address, then:

- **iPhone or iPad (Safari):** tap the Share button, then **Add to Home Screen**.
- **Android (Chrome):** open the ⋮ menu, then **Install app** (or **Add to Home screen**).
- **Windows, Mac or Chromebook (Chrome or Edge):** click the install icon at the right end of the address bar, or use **Install Pia** in Pia's Settings.

Installed, it opens full screen and works with no internet. It also keeps your progress safer: Safari can clear a website's saved data if you haven't visited for about a week, but an app on the Home Screen is not affected.

On iPhone and iPad, the installed app can keep its own data, separate from Safari. Install first, then practice inside the installed app.

## Your data

Progress, settings and imported songs are saved in the browser on each device. They do not sync. To move to another device, open **Settings**, find **Your data**, tap **Save a backup**, send the file to the other device, and tap **Restore a backup** there. Saving a backup now and then is also a cheap safety net.

## Playing with a microphone, MIDI keyboard or computer keyboard

- **Microphone** (Practice settings, then **Play with**, then **Microphone**) listens to an acoustic piano or keyboard. It is a beta feature. It works best one hand at a time, in a quiet room, with the device close to the instrument. Fast passages and big chords can be missed.
- **MIDI keyboard** works over USB or Bluetooth in Chrome and Edge on computers, and in Chrome on Android. Safari on iPhone, iPad and Mac does not support Web MIDI, and every browser on iPhone and iPad uses Safari's engine. On those devices, use the on-screen keys or the microphone.
- **Computer keyboard:** the Z to M keys play the lower notes and the Q to U keys play the upper ones. The row above each (S, D, G, H, J and 2, 3, 5, 6, 7) plays the black keys.

## Ask Pia and your API key

Out of the box, Pia answers common practice questions with built-in answers and needs no key. For open-ended answers, open **Settings** and paste an Anthropic API key into **Anthropic API key**.

- The key is saved only in that browser's local storage, on that device. It is never part of these files, so there is nothing to commit.
- When you ask a question, your browser sends it straight to `api.anthropic.com`.
- Anyone who can use that browser profile can read the key. Make a key just for this, give it a low spend limit, and delete it if you lose the device.
- The **Model** field right below it sets which Claude model answers. The default is `claude-haiku-5-5`.

## Make it yours

**Rename the app.** Change the name in three places: `js/config.js` (`name`, `full` and `coach`), `manifest.webmanifest` (`name` and `short_name`), and the `<title>` and `apple-mobile-web-app-title` lines in `index.html`.

**Add songs.**
- Quick way: on the Songs screen, tap **Import MIDI**, choose a `.mid` file, pick which track is the right hand and which is the left, and import. Imported songs stay on that device and play as written, with no easy or hard versions. Files up to 4 MB or about 9,000 notes are accepted.
- Built-in way: add an entry to `DEFS` in `js/songs.js`. Each song is a melody (`tune`) and one chord per bar (`chords`); Pia builds the easy, medium and hard versions for each hand from those two lines. The existing songs show the notation.

Only public-domain songs are built in. A MIDI file you import is yours to use for your own practice.

**Colors.** The top of `css/app.css` defines the color and spacing variables for both themes.

## Updating

Edit a file on GitHub (open it, click the pencil, then commit), or upload the new version of the file. Then raise the version in `sw.js`, for example change `const CACHE = 'pia-v1.0.0'` to `'pia-v1.0.1'`, so installed copies download the change. The first time you open the app after an update it fetches the new version in the background, and the next time you open it you see it.

## Running it on your own computer

From the project folder, run `python3 -m http.server 8000` and open `http://localhost:8000`. Offline caching is switched off on localhost so your edits show up straight away. Add `?sw=1` to the address to test it.

## Troubleshooting

- **404 or a blank page on GitHub Pages:** check that the repository is public, that Pages is set to **main** and **/ (root)**, and that `index.html` is at the top level. A new site can take a couple of minutes.
- **No sound on iPhone or iPad:** raise the volume and tap the screen once. On older iOS versions the silent switch also mutes web audio.
- **The microphone does nothing:** allow microphone access for the site when the browser asks. It only works on `https` addresses and on localhost, which GitHub Pages and local servers are.
- **An old version keeps showing:** raise the version in `sw.js` (see Updating), then open the app twice.

## Project layout

```
index.html             page shell and the list of scripts
manifest.webmanifest   install information
sw.js                  offline cache
css/app.css            all styles
js/                    the app: music, audio, engine, practice screen, coach, screens
fonts/                 Lexend and Newsreader (SIL Open Font License, text included)
icons/                 app icons
tests/                 optional Node scripts: node tests/engine.test.js (also music, mic, midi, coach)
```
