// The screen, and what happens when.
import { nameChord, isChord, MusicKey, MODES } from './theory.js';
import { drawStaff, Keyboard } from './draw.js';
import { listen, playNotes, keepRecording } from './audio.js';
import { playEvents, playSound } from './player.js';
import { TakeStore } from './store.js';
import { LiveKeys, Recorder, newTake, momentsOf, chordsOf, titleOf, midiFile, SUSTAIN, SILENCE_MS, LAND_MS, LIFT_MS,
  LASTING_MS } from './takes.js';
import { Piano, canPlugIn, canUseBluetooth } from './midi.js';

const HISTORY = 24;
const PLAY_MS = 2500, ROLL_MS = 140, VELOCITY = 76, LONG_PRESS_MS = 450;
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
let playingKey = null; // chosen for what is being played. Each visit starts with none
let accent = colourFor(0, false);
let message = null;

let stopListening = null;
let starting = false; // waiting for the microphone
let strike = 0;
let playing = null;      // the chord the Play button is playing: { notes, stop, timer }

const live = new LiveKeys(); // on a connected piano
const recorder = new Recorder();
const store = new TakeStore();
let lastTake = null;     // the one most recently finished on a connected piano
let taped = false;       // the microphone has heard something that could be kept

let open = null;         // the take being looked at: { take, contents, moments, position, replay, next }
let player = null;       // what is playing it, 'loading', or null

/** The key on screen: a take has its own. */
const currentKey = () => open ? MusicKey.load(open.take.key) : playingKey;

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
  const now = sorted(notes), key = currentKey(), chord = nameChord(now, key);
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
  const key = currentKey();
  const shown = open ? open.take.chords : history.map((then) => ({ notes: then }));
  $('past').replaceChildren(...shown.map(({ notes: then, time }) => {
    const chord = nameChord(then, key), b = element('button', chord.symbol);
    b.style.setProperty('--chord', colourFor(Math.max(0, chord.root), chord.minor));
    b.onclick = () => {
      if (open) {
        jump(time);
        return;
      }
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
  const key = currentKey(), busy = !!stopListening || starting, free = !busy && !open;
  keyboard.enabled = free || (frozen && !open);
  keyboard.pinned = frozen;
  keyboard.redraw();
  $('key').lastElementChild.textContent = key ? key.name : 'No key';
  $('key').setAttribute('aria-label', key ? 'Key: ' + key.name : 'Choose a key');
  $('key').classList.toggle('on', !!key);
  $('library').hidden = !!open;
  $('clear').hidden = !(free && (cleared || (touched && notes.size)));
  $('clear').textContent = cleared ? 'Undo' : 'Clear';
  $('play').hidden = !(free && notes.size && !live.sounding.length);
  $('play').classList.toggle('on', !!playing);
  $('listen').hidden = !!open;
  $('listen').classList.toggle('going', busy);
  $('listen').setAttribute('aria-label', busy ? 'Stop listening' : 'Start listening');
  $('connect').hidden = !!piano.name || !free;
  for (const id of ['seeking', 'back', 'run', 'more']) $(id).hidden = !open;
  $('run').classList.toggle('going', !!player);
  $('run').setAttribute('aria-label', player ? 'Pause' : 'Play');
  refreshKeep();
  $('status').textContent = message ?? hint();
}

/** True while Keep is about the microphone rather than a connected piano. */
const byMicrophone = () => !!stopListening || taped || !piano.name;

function refreshKeep() {
  let can, done = false;
  if (byMicrophone()) {
    can = taped;
  } else if (recorder.isRecording) {
    can = true;
    done = recorder.keeping;
  } else {
    can = !!lastTake;
    done = !!lastTake?.kept;
  }
  $('keep').hidden = !!open || !(can || stopListening || piano.name);
  $('keep').disabled = !can;
  $('keep').textContent = !done ? 'Keep' : recorder.isRecording ? 'Keeping ✓' : 'Kept ✓';
  $('keep').classList.toggle('on', can && !done);
}

function hint() {
  if (open) return titleOf(open.take, currentKey());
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
  if (!notes.size || open) return;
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
  keyboard.setHeld(live.sounding);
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
  finishTake();
  frozen = false;
  message = null;
  cleared = null;
  strike = 0;
  taped = false;
  starting = true;
  refresh();
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error('missing');
    stopListening = await listen({
      level: (level) => $('listen').style.setProperty('--level', 1 + Math.min(0.35, Math.sqrt(level) * 1.2)),
      chord(found, newStrike) {
        const isNew = newStrike !== strike;
        strike = newStrike;
        taped = true;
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
    finishTake();
    live.clear();
    pause();
    stopPlaying();
    keyboard.setHeld([]);
    say('The piano disconnected');
  },
  press(note, velocity, time) {
    if (player) return; // some pianos repeat back what they are sent
    if (playing) {
      if (playing.notes.includes(note)) return;
      stopPlaying(); // the player has started playing over it
    }
    if (stopListening) endListening();
    taped = false;
    recorder.press(note, velocity, time);
    live.press(note);
    message = null;
    active();
    liveChanged(LAND_MS);
  },
  release(note, time) {
    if (player) return;
    recorder.release(note, time);
    live.release(note);
    if (!playing) liveChanged(LIFT_MS);
  },
  control(pedal, value, time) {
    if (player) return;
    recorder.control(pedal, value, time);
    if (pedal !== SUSTAIN) return;
    live.pedal(value >= 64);
    if (!playing) liveChanged(LIFT_MS);
  },
  allOff(time) {
    if (player) return;
    for (const note of live.sounding) recorder.release(note, time);
    live.clear();
    if (!playing) liveChanged(LIFT_MS);
  },
});

let settling = 0, lasting = 0, splitting = 0;

function liveChanged(wait) {
  clearTimeout(splitting);
  if (recorder.isRecording && recorder.noKeysDown) splitting = setTimeout(finishTake, SILENCE_MS);
  if (open) return;
  keyboard.setHeld(live.sounding);
  refresh();
  clearTimeout(settling);
  settling = setTimeout(showLive, wait);
}

/** Names what is sounding. After the last key is lifted, the chord stays up to be read. */
function showLive() {
  const now = live.sounding;
  if (open || !now.length || (same(now, latest) && (frozen || same(now, notes)))) return;
  heard(now, false);
  clearTimeout(lasting);
  lasting = setTimeout(() => { if (!open && isChord([...latest])) remember(false); }, LASTING_MS);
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

// Remembering takes

function finishTake() {
  clearTimeout(splitting);
  const done = recorder.finish();
  if (!done) {
    refreshKeep();
    return;
  }
  lastTake = done.take;
  lastTake.key = playingKey?.save() ?? null;
  save(done.take, done.events);
  if (lastTake.kept && !open) message = 'Kept in Takes: ' + titleOf(lastTake, playingKey);
  refresh();
}

async function save(take, contents) {
  if (take.kept) askToPersist();
  try {
    await store.add(take, contents);
  } catch {
    if (lastTake === take) lastTake = null;
    say("That take couldn't be saved. The browser may be out of space, or in private mode");
  }
  showTakes();
}

/** Browsers clear out what sites have saved when space is short, unless asked not to. */
function askToPersist() {
  navigator.storage?.persist?.().catch(() => {});
}

/** Saves a change to a take. */
async function update(take) {
  try {
    await store.save(take);
  } catch {
    say("That change couldn't be saved");
  }
  showTakes();
  refresh();
}

$('keep').onclick = async () => {
  message = null;
  if (byMicrophone()) {
    taped = false;
    refresh();
    const kept = await keepRecording();
    if (!kept) return;
    const { wav, length, startedAt, moments } = kept;
    const take = newTake({ startedAt, length, kept: true, isSound: true, chords: chordsOf(moments, length) });
    take.key = playingKey?.save() ?? null;
    say('Kept in Takes: ' + titleOf(take, playingKey));
    await save(take, wav);
  } else if (recorder.isRecording) {
    recorder.keeping = !recorder.keeping;
    if (recorder.keeping) message = 'This take will be kept when you stop playing';
    refresh();
  } else if (lastTake) {
    lastTake.kept = !lastTake.kept;
    if (lastTake.kept) {
      askToPersist();
      message = 'Kept in Takes: ' + titleOf(lastTake, MusicKey.load(lastTake.key));
    }
    update(lastTake);
  }
};

// The list of takes. Opening it, and a take from it, are steps that the phone's own Back button undoes

let filter = null; // until one is picked, kept takes, or recent ones if none are kept yet

const time = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');

function when(take) {
  const at = new Date(take.startedAt), today = at.toDateString() === new Date().toDateString();
  return (today ? 'Today' : at.toLocaleDateString([], { month: 'short', day: 'numeric' })) + ' '
    + at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function showTakes() {
  const now = filter ?? (!store.takes.length || store.takes.some((t) => t.kept) ? 'kept' : 'recent');
  for (const b of document.querySelectorAll('[data-filter]')) {
    b.classList.toggle('on', b.dataset.filter === now);
    b.setAttribute('aria-pressed', b.dataset.filter === now);
  }
  const shown = store.takes.filter((t) => t.kept === (now === 'kept'));
  $('list').replaceChildren(...shown.map((take) => {
    const row = document.createElement('article'), b = document.createElement('button');
    const key = MusicKey.load(take.key), first = take.chords.length ? nameChord(take.chords[0].notes) : null;
    b.className = 'open';
    b.style.setProperty('--chord', first ? colourFor(Math.max(0, first.root), first.minor) : 'var(--muted)');
    b.append(element('b', titleOf(take, key)),
      element('small', [when(take), time(take.length), key?.name].filter(Boolean).join('  ·  ')));
    b.onclick = () => openTake(take);
    row.append(b);
    if (!take.kept) {
      const keepIt = element('button', 'Keep', 'on');
      keepIt.onclick = () => keepTake(take);
      row.append(keepIt);
    }
    return row;
  }));
  if (!shown.length) {
    $('list').append(element('p', now === 'kept' ? 'Play something you like, then tap Keep'
      : "Whatever you play on a connected piano shows up here for a week, even if you don't keep it"));
  }
  $('note').textContent = navigator.standalone === false
    ? 'Safari can erase takes after a week away. To keep them, add this page to your Home Screen from the Share menu, and use it from there.'
    : 'Takes stay in this browser, on this device. Export any you would hate to lose.';
}

function keepTake(take) {
  take.kept = true;
  askToPersist();
  update(take);
}

for (const b of document.querySelectorAll('[data-filter]')) {
  b.onclick = () => {
    filter = b.dataset.filter;
    showTakes();
  };
}

$('library').onclick = () => {
  endListening();
  stopPlaying();
  message = null;
  refresh();
  window.history.pushState('takes', '');
  showTakes();
  $('takes').hidden = false;
};
$('leave').onclick = $('back').onclick = () => window.history.back();
window.onpopstate = () => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if (open) {
    closeTake();
    showTakes();
    $('takes').hidden = false;
  } else {
    $('takes').hidden = true;
  }
};

// A take on screen

async function openTake(take) {
  let contents;
  try {
    contents = await store.contents(take);
  } catch { /* the same as finding nothing */ }
  if (!contents || open) return;
  open = { take, contents, moments: take.isSound ? take.chords : momentsOf(contents), position: 0, replay: new LiveKeys(), next: 0 };
  window.history.pushState('take', '');
  message = null;
  frozen = false;
  $('takes').hidden = true;
  $('seek').max = take.length;
  keyboard.setHeld([]);
  notes = new Set();
  showChord(false);
  showHistory();
  $('past').scrollLeft = 0;
  showAt(0);
}

function closeTake() {
  pause();
  open = null;
  notes = new Set();
  latest = new Set();
  touched = false;
  cleared = null;
  message = null;
  keyboard.setHeld(live.sounding);
  showChord(false);
  showHistory();
}

/** Shows the open take at a point in time, in milliseconds. */
function showAt(ms) {
  if (ms < open.position) {
    open.replay.clear();
    open.next = 0;
  }
  open.position = ms;
  $('seek').value = ms;
  $('clock').textContent = time(ms) + ' / ' + time(open.take.length);
  if (!open.take.isSound) {
    const before = open.next;
    for (; open.next < open.contents.length && open.contents[open.next][0] <= ms; open.next++) {
      open.replay.apply(open.contents[open.next]);
    }
    if (player && open.next !== before) keyboard.setHeld(open.replay.sounding);
  }
  const now = open.moments.filter((m) => m.time <= ms).at(-1)?.notes ?? [];
  if (!same(now, notes)) {
    notes = new Set(now);
    showChord(false);
  }
}

async function start() {
  finishTake(); // anything being played now is a separate idea
  live.clear();
  message = null;
  const { take, contents } = open, mine = open;
  if (open.position >= take.length - 100) showAt(0);
  player = 'loading';
  refresh();
  const ended = () => {
    if (open !== mine) return;
    pause();
    showAt(take.length);
  };
  try {
    const now = await (take.isSound ? playSound(contents, open.position, ended) : playEvents(contents, open.position, piano, ended));
    if (open !== mine || player !== 'loading') { // paused while it was loading
      now.stop();
      return;
    }
    player = now;
    active();
    tick();
  } catch {
    if (open !== mine || player !== 'loading') return;
    player = null;
    say("That can't be played. Check your connection and try again");
  }
}

function tick() {
  if (!open || !player?.stop) return;
  showAt(Math.min(open.take.length, Math.max(open.position, player.position)));
  requestAnimationFrame(tick);
}

function pause() {
  if (!player) return;
  const was = player;
  player = null;
  was.stop?.();
  keyboard.setHeld([]);
  refresh();
}

function jump(ms) {
  const going = !!player;
  pause();
  showAt(ms);
  if (going) start();
}

$('run').onclick = () => player ? pause() : start();
let resume = false;
$('seek').oninput = () => {
  resume ||= !!player;
  pause();
  showAt(+$('seek').value);
};
$('seek').onchange = () => {
  if (resume) start();
  resume = false;
};

$('more').onclick = () => {
  const { take } = open;
  $('menu').querySelector('h2').textContent = titleOf(take, currentKey());
  $('menu').querySelector('[data-does=keep]').hidden = take.kept;
  $('menu').querySelector('[data-does=export]').textContent = take.isSound ? 'Export sound file' : 'Export MIDI file';
  $('menu').showModal();
};

$('name').onkeydown = (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault(); // or it would also press whatever gets the focus next
  $('naming').querySelector('[data-does=named]').click();
};

/** What the buttons in the take's menus do. */
const actions = {
  keep: () => keepTake(open.take),
  rename() {
    $('name').value = open.take.name ?? '';
    $('naming').showModal();
  },
  named() {
    open.take.name = $('name').value.trim() || null;
    keepTake(open.take);
  },
  delete: () => $('deleting').showModal(),
  gone() {
    const { take } = open;
    if (lastTake === take) lastTake = null;
    store.delete(take).catch(() => say("That take couldn't be deleted"));
    window.history.back();
  },
  export: () => exportTake(open.take, open.contents),
};

async function exportTake(take, contents) {
  const at = new Date(take.startedAt), two = (n) => String(n).padStart(2, '0');
  const title = titleOf(take, MusicKey.load(take.key)).replaceAll('♭', 'b').replaceAll('♯', '#').replaceAll('–', '-')
    .replace(/[\\/:*?"<>|…]+/g, ' ').trim();
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}${two(at.getMinutes())}`;
  const [ending, type] = take.isSound ? ['.wav', 'audio/wav'] : ['.mid', 'audio/midi'];
  const file = new File([take.isSound ? contents : midiFile(contents)], `${title} ${day}${ending}`, { type });
  // On iPhones and iPads, the share sheet is the way to save a file or send it on.
  if ('standalone' in navigator && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// Choosing a key

const choice = { tonic: null, mode: 0 }; // no tonic means no key
const choices = (id, count, name) => Array.from({ length: count }, (_, i) => {
  const b = element('button', '');
  b.onclick = () => {
    choice[name] = i;
    if (name === 'mode') choice.tonic ??= 0;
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
  modes.forEach((b, i) => show(b, MODES[i], i === choice.mode && choice.tonic !== null));
  $('keys').querySelector('[data-does=none]').classList.toggle('on', choice.tonic === null);
  $('keys').querySelector('[data-does=done]').disabled = choice.tonic === null;
}

$('key').onclick = () => {
  const key = currentKey();
  Object.assign(choice, { tonic: key?.tonic ?? null, mode: key?.mode ?? 0 });
  showChoice();
  $('keys').showModal();
};

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.onclick = (e) => {
    const does = e.target.dataset?.does;
    if (does === 'done' || does === 'none') {
      const key = does === 'done' ? new MusicKey(choice.tonic, choice.mode) : null;
      if (open) {
        open.take.key = key?.save() ?? null;
        update(open.take);
      } else {
        playingKey = key;
      }
      showChord(false);
      showHistory();
    }
    if (does || e.target === dialog) dialog.close();
    if (does === 'bluetooth') byBluetooth();
    if (does === 'cable') byCable();
    if (open) actions[does]?.();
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
  if (lock && !lock.released || !navigator.wakeLock || !(stopListening || piano.name || player)) return;
  try { lock = await navigator.wakeLock.request('screen'); } catch { /* low battery, for one */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // Phones cut the microphone off in the background, so stop cleanly.
    if (stopListening) endListening();
    finishTake();
    pause();
    stopPlaying();
    refresh();
  } else if (piano.name) {
    active();
  }
});

// Starting up

window.history.replaceState(null, ''); // reloading always comes back to the main screen
store.open().then(showTakes).catch(() => {}); // with no storage, saving a take says so
const resized = new ResizeObserver(() => showChord(false));
resized.observe($('staff'));
resized.observe($('keyboard'));
showChord(false);
showHistory();
const music = new FontFace('LabMusic', 'url(fonts/music.otf)');
document.fonts.add(music);
Promise.allSettled([music.load(), document.fonts.load('600 20px Lab'), document.fonts.load('20px Lab')]).then(() => showChord(false));
if (canPlugIn && recall('connect')) piano.plugIn().catch(() => {}); // allowed before, so pick the piano up again
