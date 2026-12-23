// The screen, and what happens when.
import { nameChord, isChord, MusicKey, MODES } from './theory.js';
import { drawStaff, Keyboard } from './draw.js';
import { listen, playNotes } from './audio.js';
import { Piano, canPlugIn, canUseBluetooth } from './midi.js';

const HISTORY = 24;
const PLAY_MS = 2500, ROLL_MS = 140, VELOCITY = 76, LONG_PRESS_MS = 450;
/** Fingers land and lift a few hundredths of a second apart, so wait this long before naming. */
const LAND_MS = 45, LIFT_MS = 220;
/** Shorter chords than this are passing notes. */
const LASTING_MS = 300;
const SLEEP_AFTER_MS = 600_000;

const $ = (id) => document.getElementById(id);
const sorted = (notes) => [...notes].sort((a, b) => a - b);
const same = (a, b) => String(sorted(a)) === String(sorted(b));

let notes = new Set();   // on screen
let latest = new Set();  // most recently played, which differs while a chord is held on screen
let frozen = false;      // the chord on screen stays while playing on
let touched = false;     // it was put there or changed by touching keys
let cleared = null;      // what Clear removed, while it can be undone: { notes, frozen }
let history = [];
let key = MusicKey.load(recall('key'));
let accent = colourFor(0, false);
let message = null;

let stopListening = null;
let starting = false; // waiting for the microphone
let strike = 0;
let playing = null;      // the chord the Play button is playing: { notes, stop, timer }

const down = new Set(), ringing = new Set(); // on a connected piano. Ringing includes the sustain pedal
let pedal = false;

// Things kept between visits. Some browsers refuse, and that's fine.

function recall(name) {
  try { return localStorage.getItem('pianolab ' + name); } catch { return null; }
}

function keep(name, value) {
  try { localStorage.setItem('pianolab ' + name, value); } catch { /* it won't be remembered */ }
}

/** Each root has its own colour. Keys a fifth apart, which sound related, sit next to each other. */
function colourFor(root, minor) {
  const hue = (root * 7 % 12 * 30 + 200) % 360, s = minor ? 0.62 : 0.5, v = minor ? 0.94 : 1;
  const l = v * (1 - s / 2); // the same colour as the app's, which counts brightness differently
  return `hsl(${hue} ${100 * (v - l) / Math.min(l, 1 - l)}% ${100 * l}%)`;
}

// Showing chords

const keyboard = new Keyboard($('keyboard'), (note) => {
  stopPlaying();
  if (!notes.delete(note)) notes.add(note);
  touched = true;
  cleared = null;
  message = null;
  showChord(false);
});

function element(tag, text, className) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

function showChord(flash) {
  const now = sorted(notes), chord = nameChord(now, key);
  if (chord.root >= 0) accent = colourFor(chord.root, chord.minor);
  document.body.style.setProperty('--accent', accent);
  showName(chord.symbol);
  $('description').className = chord.function ? 'job' : '';
  $('description').textContent = chord.function
    ? [chord.function, chord.origin].filter(Boolean).join('  ·  ')
    : [chord.description, chord.alternatives.length && 'Also ' + chord.alternatives.join(', ')].filter(Boolean).join('  ·  ');
  $('chips').replaceChildren(...chord.notes.map((name, i) => {
    const chip = element('div', name, chord.roles[i] === 'root' ? 'root' : '');
    if (chord.roles[i]) chip.append(element('span', chord.roles[i]));
    return chip;
  }));
  drawStaff($('staff'), chord, key ? key.signature : 0, accent);
  $('staff').setAttribute('aria-label', 'Staff notation: ' + (chord.notes.join(', ') || 'empty'));
  keyboard.setChord(notes, accent, flash);
  $('keyboard').setAttribute('aria-label', 'Piano keyboard. Highlighted keys: ' + (chord.notes.join(', ') || 'none'));
  refresh();
}

/** The way charts write it: big root, smaller raised quality, bass after a slash. */
function showName(symbol) {
  const name = element('span', symbol);
  // Pairs of notes ("C–E") and "?" are shown whole.
  if (symbol && !symbol.includes('–') && symbol !== '?') {
    const [, root, quality, bass] = /^([A-G][♭♯]?)(.*?)(\/[A-G][♭♯]?)?$/.exec(symbol);
    name.replaceChildren(root, element('small', quality), element('em', bass || ''));
  }
  $('symbol').replaceChildren(name);
  $('symbol').disabled = !symbol;
  const room = $('symbol').clientWidth / Math.max(1, name.offsetWidth);
  if (room < 1) name.style.fontSize = parseFloat(getComputedStyle(name).fontSize) * room * 0.98 + 'px';
}

/** A new chord was played. It goes on screen unless another is being held there. */
function heard(now, flash) {
  latest = new Set(now);
  if (frozen) return;
  notes = new Set(now);
  touched = false;
  cleared = null;
  showChord(flash);
}

/** @param replaceLast true when this is a better look at the chord just added */
function remember(replaceLast) {
  if (replaceLast) history.pop();
  const now = sorted(latest);
  if (!history.length || nameChord(history.at(-1)).symbol !== nameChord(now).symbol) history.push(now);
  history = history.slice(-HISTORY);
  showHistory();
  $('past').scrollLeft = $('past').scrollWidth;
}

function showHistory() {
  $('past').replaceChildren(...history.map((then) => {
    const chord = nameChord(then, key), b = element('button', chord.symbol);
    b.style.setProperty('--chord', colourFor(Math.max(0, chord.root), chord.minor));
    b.onclick = () => {
      stopPlaying();
      notes = new Set(then);
      touched = false;
      cleared = null;
      showChord(true);
    };
    return b;
  }));
}

/** Matches buttons and words to what's going on. */
function refresh() {
  const free = !stopListening && !starting;
  keyboard.enabled = free || frozen;
  keyboard.pinned = frozen;
  keyboard.redraw();
  $('key').textContent = key ? key.name : 'Key';
  $('clear').hidden = !(free && (cleared || (touched && notes.size)));
  $('clear').textContent = cleared ? 'Undo' : 'Clear';
  $('play').hidden = !(free && notes.size && !ringing.size);
  $('play').classList.toggle('on', !!playing);
  $('listen').classList.toggle('going', !free);
  $('listen').setAttribute('aria-label', free ? 'Start listening' : 'Stop listening');
  $('connect').hidden = !!piano.name || !free;
  $('status').textContent = message ?? hint();
}

function hint() {
  if (frozen) return 'Held. Tap the chord to let go';
  if (starting) return 'Starting the microphone…';
  if (stopListening) return 'Listening. Play something';
  if (piano.name) return piano.name + ' connected. Play anything';
  return notes.size ? 'Wrong note? Touch a key to fix it' : 'Tap the mic and play, or touch the keys';
}

function say(text) {
  message = text;
  refresh();
}

$('symbol').onclick = () => {
  if (!notes.size) return;
  frozen = !frozen;
  message = null;
  if (!frozen && latest.size) heard(latest, false);
  else refresh();
};

$('clear').onclick = () => {
  stopPlaying();
  if (cleared) {
    ({ notes, frozen } = cleared);
    cleared = null;
  } else {
    cleared = { notes, frozen };
    notes = new Set();
    frozen = false;
  }
  message = null;
  showChord(false);
};

// Playing the chord on screen: a tap plays it at once, a long press rolls it

let pressing = 0, rolled = false;
$('play').onpointerdown = () => {
  rolled = false;
  pressing = setTimeout(() => {
    rolled = true;
    playChord(true);
  }, LONG_PRESS_MS);
};
$('play').onpointerup = $('play').onpointercancel = $('play').onpointerleave = () => clearTimeout(pressing);
$('play').oncontextmenu = (e) => e.preventDefault();
$('play').onclick = () => {
  if (!rolled) playChord(false);
  rolled = false;
};

async function playChord(roll) {
  if (playing) {
    stopPlaying();
    return;
  }
  const now = sorted(notes), starts = now.map((_, i) => roll ? i * ROLL_MS : 0);
  const length = PLAY_MS + starts.at(-1), mine = playing = { notes: now, stop: null, timer: 0 };
  keyboard.setHeld(now);
  if (piano.canPlay) {
    now.forEach((note, i) => piano.send([0x90, note, VELOCITY], starts[i]));
    now.forEach((note) => piano.send([0x80, note, 64], length));
    mine.stop = () => piano.silence(now);
  } else {
    refresh();
    try {
      const stop = await playNotes(now, starts.map((ms) => ms / 1000), PLAY_MS / 1000);
      if (playing !== mine) { // stopped while the sound was loading
        stop();
        return;
      }
      mine.stop = stop;
    } catch {
      if (playing !== mine) return;
      stopPlaying();
      say("The piano sound didn't load. Check your connection and try again");
      return;
    }
  }
  mine.timer = setTimeout(() => {
    mine.stop = null; // it has ended by itself
    stopPlaying();
  }, length + 150);
  refresh();
}

function stopPlaying() {
  if (!playing) return;
  clearTimeout(playing.timer);
  playing.stop?.();
  playing = null;
  keyboard.setHeld(ringing);
  refresh();
}

// The microphone

$('listen').onclick = async () => {
  if (starting) return;
  if (stopListening) {
    endListening();
    refresh();
    return;
  }
  stopPlaying();
  frozen = false;
  message = null;
  cleared = null;
  strike = 0;
  starting = true;
  refresh();
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error('missing');
    stopListening = await listen({
      level: (level) => $('listen').style.setProperty('--level', 1 + Math.min(0.6, Math.sqrt(level) * 1.6)),
      chord(found, newStrike) {
        const isNew = newStrike !== strike;
        strike = newStrike;
        heard(found, isNew);
        if (isNew || history.length) remember(!isNew);
        active();
      },
      ended() {
        endListening();
        say('The microphone stopped. Tap it to start again');
      },
    });
  } catch (e) {
    message = e.name === 'NotAllowedError' ? 'Piano Lab needs the microphone to hear your piano. Allow it in the browser, then try again'
      : e.message === 'missing' ? "This browser can't use the microphone here. You can still touch the keys"
      : "The microphone isn't available. Close other apps that are using it and try again";
  }
  starting = false;
  if (stopListening && document.hidden) endListening();
  active();
  refresh();
};

function endListening() {
  stopListening?.();
  stopListening = null;
  $('listen').style.removeProperty('--level');
}

// A connected piano

const piano = new Piano({
  connected() {
    endListening();
    message = null;
    active();
    refresh();
  },
  gone() {
    down.clear();
    ringing.clear();
    pedal = false;
    stopPlaying();
    keyboard.setHeld([]);
    say('The piano disconnected');
  },
  press(note) {
    if (playing) {
      if (playing.notes.includes(note)) return; // some pianos repeat back what they are sent
      stopPlaying(); // the player has started playing over it
    }
    if (stopListening) endListening();
    down.add(note);
    ringing.add(note);
    message = null;
    active();
    liveChanged(LAND_MS);
  },
  release(note) {
    down.delete(note);
    if (!pedal) ringing.delete(note);
    if (!playing) liveChanged(LIFT_MS);
  },
  pedal(isDown) {
    pedal = isDown;
    if (!isDown) for (const note of [...ringing]) if (!down.has(note)) ringing.delete(note);
    if (!playing) liveChanged(LIFT_MS);
  },
  allOff() {
    down.clear();
    ringing.clear();
    if (!playing) liveChanged(LIFT_MS);
  },
});

let settling = 0, lasting = 0;

function liveChanged(wait) {
  keyboard.setHeld(ringing);
  refresh();
  clearTimeout(settling);
  settling = setTimeout(showLive, wait);
}

/** Names what is sounding. After the last key is lifted, the chord stays up to be read. */
function showLive() {
  if (!ringing.size || (same(ringing, latest) && (frozen || same(ringing, notes)))) return;
  heard(ringing, false);
  clearTimeout(lasting);
  lasting = setTimeout(() => { if (isChord([...latest])) remember(false); }, LASTING_MS);
}

$('connect').onclick = () => {
  if (canPlugIn && canUseBluetooth) $('how').showModal();
  else if (canPlugIn) byCable();
  else if (canUseBluetooth) byBluetooth();
  else $('help').showModal();
};

async function byCable() {
  try {
    if (await piano.plugIn()) keep('connect', 'yes');
    else say("No piano found yet. Plug a USB cable into its USB TO HOST port, and it'll be picked up");
  } catch {
    say('Piano Lab needs permission to use your piano. Allow MIDI devices in the browser, then try again');
  }
}

async function byBluetooth() {
  let name = null;
  try {
    await piano.useBluetooth((chosen) => {
      name = chosen;
      say(`Connecting to ${name}…`);
    });
  } catch (e) {
    if (name) say(`${name} didn't connect. Close any other app that's using it, then try again`);
    else if (e.name === 'NotFoundError') {
      say("No piano chosen. If yours wasn't listed, check that it's on and no other app is connected to it");
    } else say('Bluetooth is off or blocked for this browser. Turn it on, then try again');
  }
}

// Choosing a key

const choice = { tonic: 0, mode: 0 };
const choices = (id, count, name) => Array.from({ length: count }, (_, i) => {
  const b = element('button', '');
  b.onclick = () => {
    choice[name] = i;
    showChoice();
  };
  $(id).append(b);
  return b;
});
const tonics = choices('tonics', 12, 'tonic'), modes = choices('modes', MODES.length, 'mode');

function showChoice() {
  const show = (b, text, on) => {
    b.textContent = text;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  };
  tonics.forEach((b, i) => show(b, new MusicKey(i, choice.mode).tonicName, i === choice.tonic)); // C♯ minor, but D♭ major
  modes.forEach((b, i) => show(b, MODES[i], i === choice.mode));
}

$('key').onclick = () => {
  Object.assign(choice, { tonic: key?.tonic ?? 0, mode: key?.mode ?? 0 });
  showChoice();
  $('keys').showModal();
};

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.onclick = (e) => {
    const does = e.target.dataset?.does;
    if (does === 'done' || does === 'none') {
      key = does === 'done' ? new MusicKey(choice.tonic, choice.mode) : null;
      keep('key', key ? key.save() : '');
      showChord(false);
      showHistory();
    }
    if (does || e.target === dialog) dialog.close();
    if (does === 'bluetooth') byBluetooth();
    if (does === 'cable') byCable();
  };
}

// Keeping the screen on while playing

let lock = null, sleeping = 0;

async function active() {
  clearTimeout(sleeping);
  sleeping = setTimeout(() => {
    lock?.release();
    lock = null;
  }, SLEEP_AFTER_MS);
  if (lock && !lock.released || !navigator.wakeLock || !(stopListening || piano.name)) return;
  try { lock = await navigator.wakeLock.request('screen'); } catch { /* low battery, for one */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // Phones cut the microphone off in the background, so stop cleanly.
    if (stopListening) endListening();
    stopPlaying();
    refresh();
  } else if (piano.name) {
    active();
  }
});

// Starting up

const resized = new ResizeObserver(() => showChord(false));
resized.observe($('staff'));
resized.observe($('keyboard'));
showChord(false);
showHistory();
const music = new FontFace('LabMusic', 'url(fonts/music.otf)');
document.fonts.add(music);
Promise.allSettled([music.load(), document.fonts.load('600 20px Lab'), document.fonts.load('20px Lab')]).then(() => showChord(false));
if (canPlugIn && recall('connect')) piano.plugIn().catch(() => {}); // allowed before, so pick the piano up again
