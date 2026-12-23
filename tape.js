// Holds what the microphone has heard since the last long silence, in case it's worth keeping. A port of MicTape.java.
import { SAMPLE_RATE, BLOCK } from './detector.js';
import { SILENCE_MS } from './takes.js';

const SILENCE = SAMPLE_RATE * SILENCE_MS / 1000;
const LONGEST = SAMPLE_RATE * 10 * 60; // about 50 MB
const NAMED_AFTER = 19400;             // samples between a chord being struck and named
const LEAD_IN = 12;                    // blocks kept from before the first note
const HEADER = 44;

export class MicTape {
  #blocks = null;
  #before = [];
  #chords = [];
  #lastSounding = 0;
  #lastStrike = 0;
  #startedAt = 0;

  get #samples() { return this.#blocks.length * BLOCK; }

  /** @param struck a new chord starts in this block */
  add(block, struck, sounding) {
    const copy = Int16Array.from(block, (s) => Math.max(-1, Math.min(1, s)) * 32767);
    if (struck && (!this.#blocks || this.#samples - this.#lastSounding > SILENCE || this.#samples > LONGEST)) this.#restart();
    // Past the limit, wait for the next chord to start afresh rather than fill the phone.
    if (this.#blocks && this.#samples < LONGEST + SAMPLE_RATE * 30) {
      this.#blocks.push(copy);
      if (sounding) this.#lastSounding = this.#samples;
    }
    this.#before.push(copy);
    if (this.#before.length > LEAD_IN) this.#before.shift();
  }

  /** @param strike the same number again replaces that chord with a better reading of it */
  chord(notes, strike) {
    if (!this.#blocks) return;
    let time = Math.trunc(Math.max(0, this.#samples - NAMED_AFTER) * 1000 / SAMPLE_RATE);
    if (strike === this.#lastStrike && this.#chords.length) ({ time } = this.#chords.pop());
    this.#lastStrike = strike;
    this.#chords.push({ time, notes });
  }

  /** Takes out what's here and starts afresh. @return { wav, length, startedAt, moments }, or null if there is nothing */
  keep() {
    if (!this.#blocks || !this.#chords.length) return null;
    const count = Math.min(this.#samples, this.#lastSounding + SAMPLE_RATE);
    const wav = new ArrayBuffer(HEADER + count * 2);
    header(new DataView(wav), count * 2);
    const sound = new Int16Array(wav, HEADER); // every phone and computer in use stores these the way a WAV does
    this.#blocks.forEach((block, i) => {
      if (i * BLOCK < count) sound.set(block.subarray(0, count - i * BLOCK), i * BLOCK);
    });
    const out = { wav, length: Math.trunc(count * 1000 / SAMPLE_RATE), startedAt: this.#startedAt, moments: this.#chords };
    this.#blocks = null;
    this.#chords = [];
    return out;
  }

  #restart() {
    this.#blocks = [...this.#before];
    this.#chords = [];
    this.#lastSounding = this.#samples;
    this.#startedAt = Date.now();
  }
}

function header(view, bytes) {
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
}
