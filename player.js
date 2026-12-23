// Plays a take: on the piano itself if one is connected, otherwise through the speaker.
import { OFF, ON, CONTROL } from './takes.js';
import { openSpeaker, session } from './audio.js';

const AHEAD_MS = 120, EVERY_MS = 30; // how far ahead notes are sent, and how often
const GET_READY_MS = 220;

/** Notes played by the piano or the speaker. Both have send(bytes, when) and silence(notes). */
class NotePlayer {
  #events;
  #to;
  #next = 0;
  #from;
  #begin;
  #timer;
  #down = new Set();
  #pedals = new Set();

  constructor(events, from, to, onEnd) {
    this.#events = events;
    this.#from = from;
    this.#to = to;
    this.#begin = performance.now() + GET_READY_MS;
    // Starting partway through: put the pedals where they were.
    const pedals = new Map();
    for (; this.#next < events.length && events[this.#next][0] < from; this.#next++) {
      const [, kind, a, b] = events[this.#next];
      if (kind === CONTROL) pedals.set(a, b);
    }
    for (const [pedal, value] of pedals) this.#send([0, CONTROL, pedal, value], GET_READY_MS / 2);
    const end = events.length ? events.at(-1)[0] : 0;
    this.#timer = setInterval(() => {
      for (; this.#next < events.length; this.#next++) {
        const wait = events[this.#next][0] - this.#now;
        if (wait > AHEAD_MS) break;
        this.#send(events[this.#next], Math.max(0, wait));
      }
      if (this.#now < end + 400) return;
      this.stop();
      onEnd();
    }, EVERY_MS);
  }

  get #now() { return this.#from + performance.now() - this.#begin; }

  get position() { return Math.max(this.#from, this.#now); }

  stop() {
    clearInterval(this.#timer);
    this.#to.silence(this.#down);
    for (const pedal of this.#pedals) this.#to.send([0xB0, pedal, 0], 0);
  }

  #send([, kind, a, b], wait) {
    if (kind === ON) this.#down.add(a);
    else if (kind === OFF) this.#down.delete(a);
    else if (b > 0) this.#pedals.add(a);
    else this.#pedals.delete(a);
    this.#to.send(kind === ON ? [0x90, a, b] : kind === OFF ? [0x80, a, 64] : [0xB0, a, b], wait);
  }
}

/** A microphone recording. */
class SoundPlayer {
  #audio;
  #link;

  constructor(audio, link) {
    this.#audio = audio;
    this.#link = link;
  }

  get position() { return this.#audio.currentTime * 1000; }

  stop() {
    this.#audio.onended = null;
    this.#audio.pause();
    URL.revokeObjectURL(this.#link);
  }
}

/** Both of these give back something with a position, in milliseconds, and stop(). Call them from a tap. */
export async function playEvents(events, from, piano, onEnd) {
  if (piano.canPlay) return new NotePlayer(events, from, piano, onEnd);
  const speaker = await openSpeaker(events.filter((e) => e[1] === ON).map((e) => e[2]));
  return new NotePlayer(events, from, speaker, onEnd);
}

export async function playSound(wav, from, onEnd) {
  session('playback');
  const link = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })), audio = new Audio(link);
  audio.currentTime = from / 1000;
  audio.onended = onEnd;
  await audio.play();
  return new SoundPlayer(audio, link);
}
