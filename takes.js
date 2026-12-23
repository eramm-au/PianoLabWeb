// Takes: remembering what is played, working out its chords, and writing it as a MIDI file. Ports of TakeRecorder,
// Timeline, LiveKeys and MidiFile from the Android app.
//
// Notes are a list of events, each [milliseconds from the start, kind, a, b]: ON with a key and how hard it was struck,
// OFF with a key, or CONTROL with a pedal's number and position.
import { nameChord, isChord } from './theory.js';

export const OFF = 0, ON = 1, CONTROL = 2, SUSTAIN = 64;
/** This much quiet, with no key held, ends a take. */
export const SILENCE_MS = 8000;
/** Fingers land and lift a few hundredths of a second apart, so wait this long before naming. */
export const LAND_MS = 45, LIFT_MS = 220;
/** Shorter chords than this are passing notes. */
export const LASTING_MS = 300;
/** Fewer notes than this is a bumped key or a test, not worth remembering unless asked. */
const FEWEST_NOTES = 4;

const sorted = (notes) => [...notes].sort((a, b) => a - b);

/** Which keys are down, and which are still ringing because of the sustain pedal. */
export class LiveKeys {
  #down = new Set();
  #ringing = new Set();
  #pedal = false;

  press(note) {
    this.#down.add(note);
    this.#ringing.add(note);
  }

  release(note) {
    this.#down.delete(note);
    if (!this.#pedal) this.#ringing.delete(note);
  }

  pedal(isDown) {
    this.#pedal = isDown;
    if (!isDown) this.#ringing = new Set(this.#down);
  }

  clear() {
    this.#down.clear();
    this.#ringing.clear();
    this.#pedal = false;
  }

  apply([, kind, a, b]) {
    if (kind === ON) this.press(a);
    else if (kind === OFF) this.release(a);
    else if (a === SUSTAIN) this.pedal(b >= 64);
  }

  /** Everything sounding, lowest first: keys held by fingers or by the pedal. */
  get sounding() { return sorted(this.#ringing); }
}

/** Remembers everything played on a connected piano, one take at a time. */
export class Recorder {
  keeping = false;
  #pedals = new Map(); // where each pedal is now, even between takes
  #down = new Set();
  #events = null;
  #start = 0;
  #latest = 0;
  #startedAt = 0;

  get isRecording() { return this.#events !== null; }

  get noKeysDown() { return !this.#down.size; }

  press(note, velocity, time) {
    if (!this.#events) {
      this.#start = this.#latest = Math.round(time);
      this.#startedAt = Date.now();
      this.keeping = false;
      this.#events = [...this.#pedals].filter(([, value]) => value > 0).map(([pedal, value]) => [0, CONTROL, pedal, value]);
    }
    if (this.#down.has(note)) return; // layered voices send each key twice, so only the first counts
    this.#down.add(note);
    this.#events.push([this.#at(time), ON, note, velocity]);
  }

  release(note, time) {
    if (this.#down.delete(note)) this.#events?.push([this.#at(time), OFF, note, 0]);
  }

  control(pedal, value, time) {
    if ((this.#pedals.get(pedal) || 0) === value) return;
    this.#pedals.set(pedal, value);
    this.#events?.push([this.#at(time), CONTROL, pedal, value]);
  }

  /** Ends the take. @return { take, events }, or null if nothing worth remembering was played */
  finish() {
    const events = this.#events, kept = this.keeping;
    if (!events) return null;
    const end = this.#latest - this.#start;
    for (const note of this.#down) events.push([end, OFF, note, 0]);
    for (const [pedal, value] of this.#pedals) if (value > 0) events.push([end, CONTROL, pedal, 0]);
    this.#down.clear();
    this.#events = null;
    this.keeping = false;
    const struck = events.filter((e) => e[1] === ON).length;
    if (struck < FEWEST_NOTES && !kept) return null;
    return { take: newTake({ startedAt: this.#startedAt, length: end, struck, kept, chords: chordsOf(momentsOf(events), end) }),
      events };
  }

  #at(time) {
    this.#latest = Math.max(this.#latest, Math.round(time)); // never let a late message put the notes out of order
    return this.#latest - this.#start;
  }
}

/** A description of something that was played. What it sounds like is stored separately. */
export function newTake({ startedAt, length, struck = 0, kept, chords, isSound = false }) {
  return { id: `${startedAt}-${Math.random().toString(36).slice(2, 8)}`, startedAt, length: Math.round(length), struck, kept, chords, isSound, name: null,
    key: null };
}

/** Every change of notes, as { time, notes }. */
export function momentsOf(events) {
  const out = [], live = new LiveKeys();
  let last = '';
  events.forEach((event, i) => {
    live.apply(event);
    const settled = event[0] + (event[1] === ON ? LAND_MS : LIFT_MS);
    if (i + 1 < events.length && events[i + 1][0] < settled) return;
    const notes = live.sounding;
    if (!notes.length || String(notes) === last) return;
    out.push({ time: settled, notes });
    last = String(notes);
  });
  return out;
}

/** Just the chords worth listing: three or more different notes, held a while, no repeats. */
export function chordsOf(moments, length) {
  let last = '';
  return moments.filter((m, i) => {
    const until = moments[i + 1]?.time ?? Math.max(length, m.time + LASTING_MS);
    if (until - m.time < LASTING_MS || !isChord(m.notes)) return false;
    const name = nameChord(m.notes).symbol;
    if (name === last) return false;
    last = name;
    return true;
  });
}

/** The take's name, or its first few chords. @param key a MusicKey or null */
export function titleOf(take, key) {
  if (take.name) return take.name;
  const names = take.chords.slice(0, 4).map((m) => nameChord(m.notes, key).symbol);
  if (names.length) return names.join(' – ') + (take.chords.length > 4 ? '…' : '');
  return take.isSound ? 'Recording' : take.struck + (take.struck === 1 ? ' note' : ' notes');
}

/** A standard MIDI file. */
export function midiFile(events) {
  // 500 ticks to a beat of half a second makes each tick a millisecond.
  const track = [0, 0xFF, 0x51, 3, 0x07, 0xA1, 0x20];
  let last = 0;
  for (const [time, kind, a, b] of events) {
    const wait = time - last;
    last = time;
    for (let shift = 21; shift > 0; shift -= 7) if (wait >>> shift) track.push(wait >>> shift & 0x7F | 0x80);
    track.push(wait & 0x7F, kind === ON ? 0x90 : kind === OFF ? 0x80 : 0xB0, a, b);
  }
  track.push(0, 0xFF, 0x2F, 0);
  const n = track.length, text = (s) => [...s].map((c) => c.charCodeAt(0));
  return Uint8Array.from([...text('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 500 >> 8, 500 & 0xFF, ...text('MTrk'),
    n >>> 24, n >>> 16 & 0xFF, n >>> 8 & 0xFF, n & 0xFF, ...track]);
}
