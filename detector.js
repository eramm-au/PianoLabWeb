// Works out which piano keys are sounding. A port of NoteDetector.java, ChordTracker.java and the loop in
// ChordListener.java from the Android app. The network in notes.bin was trained there; see its ml/ folder.

export const LOW = 28, HIGH = 100; // E1 to E7
export const SAMPLE_RATE = 44100;
export const WINDOW = 32768; // most samples used at once, about 0.74 s

const NOTES = HIGH - LOW + 1;
const FFT_SIZE = 65536;
const BIN_LOW = 27, BINS_PER_SEMITONE = 5, BINS = 471;
const HZ_PER_BIN = SAMPLE_RATE / FFT_SIZE;

const twiddles = new Map();

/** In-place fast Fourier transform. Lengths must be powers of two. */
function fft(re, im) {
  const n = re.length;
  if (!twiddles.has(n)) {
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      cos[k] = Math.cos(-2 * Math.PI * k / n);
      sin[k] = Math.sin(-2 * Math.PI * k / n);
    }
    twiddles.set(n, { cos, sin });
  }
  const { cos, sin } = twiddles.get(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len / 2, step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half, c = cos[k * step], s = sin[k * step];
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

export class NoteDetector {
  /** @param buffer the contents of notes.bin */
  constructor(buffer) {
    const view = new DataView(buffer);
    let at = 0;
    const int = () => view.getInt32((at += 4) - 4);
    const short = () => view.getInt16((at += 2) - 2);
    const read = (count) => {
      const scale = view.getFloat32((at += 4) - 4);
      return Float32Array.from({ length: count }, () => short() * scale);
    };
    const inputs = this.inputs = int(), hidden = this.hidden = int();
    const channels = this.channels = int(), kernel = this.kernel = int();
    this.index = Int16Array.from({ length: NOTES * inputs }, short);
    this.inW = read(hidden * inputs);
    this.inB = read(hidden);
    this.position = read(NOTES * hidden);
    this.conv1W = read(channels * hidden * kernel);
    this.conv1B = read(channels);
    this.conv2W = read(channels * channels * kernel);
    this.conv2B = read(channels);
    this.outW = read(channels + hidden);
    this.outB = read(1);
  }

  /** @return detected MIDI notes, lowest first */
  detect(audio) {
    const shape = picture(audio);
    if (!shape) return [];
    const out = [];
    this.network(shape).forEach((score, n) => { if (score > 0) out.push(LOW + n); });
    return out;
  }

  network(shape) {
    const { inputs, hidden, channels } = this;
    const h = new Float32Array(NOTES * hidden);
    for (let n = 0; n < NOTES; n++) {
      for (let j = 0; j < hidden; j++) {
        let s = this.inB[j] + this.position[n * hidden + j];
        for (let i = 0; i < inputs; i++) {
          const bin = this.index[n * inputs + i];
          if (bin < BINS) s += this.inW[j * inputs + i] * shape[bin];
        }
        h[n * hidden + j] = Math.max(0, s);
      }
    }
    const a = this.convolve(h, hidden, this.conv1W, this.conv1B);
    const b = this.convolve(a, channels, this.conv2W, this.conv2B);
    const out = new Float64Array(NOTES);
    for (let n = 0; n < NOTES; n++) {
      let s = this.outB[0];
      for (let c = 0; c < channels; c++) s += this.outW[c] * (a[n * channels + c] + b[n * channels + c]);
      for (let j = 0; j < hidden; j++) s += this.outW[channels + j] * h[n * hidden + j];
      out[n] = s;
    }
    return out;
  }

  convolve(x, width, w, bias) {
    const { channels, kernel } = this;
    const y = new Float32Array(NOTES * channels);
    for (let n = 0; n < NOTES; n++) {
      for (let c = 0; c < channels; c++) {
        let s = bias[c];
        for (let k = 0; k < kernel; k++) {
          const from = n + k - (kernel >> 1);
          if (from < 0 || from >= NOTES) continue;
          const row = (c * kernel + k) * width, col = from * width;
          for (let j = 0; j < width; j++) s += w[row + j] * x[col + j];
        }
        y[n * channels + c] = Math.max(0, s);
      }
    }
    return y;
  }
}

/** How loud each fifth of a semitone is, from 0 to 1. */
function picture(audio) {
  const n = Math.min(audio.length, WINDOW);
  if (n < 2048) return null;
  const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  for (let i = 0; i < n; i++) re[i] = audio[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  fft(re, im);
  const mag = new Float64Array(FFT_SIZE / 2);
  let max = 0;
  for (let i = 0; i < mag.length; i++) {
    mag[i] = Math.hypot(re[i], im[i]);
    max = Math.max(max, mag[i]);
  }
  if (max < 1e-6) return null;

  const tuned = tuning(mag), v = new Float64Array(BINS);
  let top = 0;
  for (let b = 0; b < BINS; b++) {
    const lo = hz(BIN_LOW + (b - 0.5) / BINS_PER_SEMITONE + tuned) / HZ_PER_BIN;
    const hi = hz(BIN_LOW + (b + 0.5) / BINS_PER_SEMITONE + tuned) / HZ_PER_BIN;
    let best = Math.max(between(mag, lo), between(mag, hi));
    for (let i = Math.ceil(lo); i < hi; i++) best = Math.max(best, mag[i]);
    v[b] = best;
    top = Math.max(top, best);
  }
  return Float32Array.from(v, (x) => Math.max(0, Math.min(1, 20 * Math.log10(x / top + 1e-9) / 60 + 1)));
}

/** How far the piano sits from A440, in semitones, judged from the strongest peaks. */
function tuning(mag) {
  const bin = (f) => Math.trunc(f / HZ_PER_BIN);
  let max = 0, x = 0, y = 0;
  for (let i = bin(50); i < bin(5000); i++) max = Math.max(max, mag[i]);
  for (let i = bin(180); i < bin(1600); i++) {
    if (mag[i] < 0.03 * max || mag[i] <= mag[i - 1] || mag[i] < mag[i + 1]) continue;
    const a = Math.log(mag[i - 1] + 1e-12), b = Math.log(mag[i] + 1e-12), c = Math.log(mag[i + 1] + 1e-12);
    const pitch = 69 + 12 * Math.log2((i + 0.5 * (a - c) / (a - 2 * b + c)) * HZ_PER_BIN / 440);
    const weight = Math.sqrt(mag[i] / max);
    x += weight * Math.cos(2 * Math.PI * pitch);
    y += weight * Math.sin(2 * Math.PI * pitch);
  }
  return Math.atan2(y, x) / (2 * Math.PI);
}

function between(mag, pos) {
  const i = Math.trunc(pos);
  return mag[i] * (1 - (pos - i)) + mag[i + 1] * (pos - i);
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

export const BLOCK = 1024;
const FRAME = 2048, RING = WINDOW;
const SKIP = SAMPLE_RATE / 10;          // step past the hammer thump
const LOOKS = [15000, 23000, RING];     // samples after SKIP
const RECHECK = 16384;                  // while a chord keeps ringing
const STRIKE = 0.22;                    // share of the sound that must be new to count as a strike
const QUIETEST = 0.0006;                // 1 is full volume

/**
 * Decides when there is a chord worth analysing. A chord being struck shows up as many frequencies getting louder
 * at once. After each strike it offers a quick look, then better ones as more of the chord has sounded.
 */
export class ChordTracker {
  ring = new Float32Array(RING);
  heard = 0;
  struckAt = -1;
  lastStrike = -RING;
  look = 0;
  nextRecheck = 0;
  previous = null;
  beforeThat = null;
  level = 0;
  background = -1;
  peak = 0;
  strikes = 0; // goes up by one for each new chord struck

  /** @return true if audio() should be analysed now */
  feed(block) {
    let sum = 0;
    for (const s of block) {
      this.ring[this.heard++ % RING] = s;
      sum += s * s;
    }
    this.level = Math.sqrt(sum / block.length);
    if (this.heard < SAMPLE_RATE / 4) return false; // microphones pop when switched on

    const { level } = this;
    if (this.background < 0) this.background = level;
    this.background = level < this.background ? level * 0.3 + this.background * 0.7 : this.background * 1.002;
    const loudEnough = level > Math.max(QUIETEST, this.background * 2.5);
    if (this.#isStrike() && loudEnough) {
      // Hammer blows close together are one rolled chord.
      if (this.heard - this.lastStrike > SAMPLE_RATE / 6) {
        this.strikes++;
        this.peak = 0;
      }
      this.lastStrike = this.struckAt = this.heard;
      this.look = 0;
    }
    if (this.struckAt < 0) return false;
    this.peak = Math.max(this.peak, level);
    if (level < this.peak * 0.03 || level < QUIETEST) {
      // The keys were let go. Use what there was if no look has happened yet.
      const usable = this.look === 0 && this.heard - this.struckAt - SKIP > 8000;
      this.struckAt = -1;
      return usable;
    }
    const sounded = this.heard - this.struckAt - SKIP;
    if (this.look < LOOKS.length && sounded >= LOOKS[this.look]) {
      this.look++;
      this.nextRecheck = this.heard + RECHECK;
      return true;
    }
    if (this.look === LOOKS.length && this.heard >= this.nextRecheck) {
      this.nextRecheck = this.heard + RECHECK;
      return true;
    }
    return false;
  }

  /** The current chord's sound so far, oldest first. */
  audio() {
    const available = Math.min(this.heard, RING);
    const wanted = this.struckAt < 0 ? available : this.heard - this.struckAt - SKIP;
    const n = Math.max(0, Math.min(available, wanted));
    return Float32Array.from({ length: n }, (_, i) => this.ring[(this.heard - n + i) % RING]);
  }

  /** True once the best look at the current chord has been offered, or it has stopped sounding. */
  get settled() { return this.struckAt < 0 || this.look === LOOKS.length; }

  #isStrike() {
    const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
    for (let i = 0; i < FRAME; i++) {
      re[i] = this.ring[(this.heard - FRAME + i) % RING] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / FRAME));
    }
    fft(re, im);
    const now = new Float32Array(240); // up to about 5 kHz
    let rise = 0, total = 1e-9;
    for (let i = 4; i < now.length; i++) {
      now[i] = Math.sqrt(Math.hypot(re[i], im[i]));
      total += now[i];
      if (this.beforeThat) rise += Math.max(0, now[i] - this.beforeThat[i]);
    }
    this.beforeThat = this.previous;
    this.previous = now;
    return rise / total > STRIKE;
  }
}

/** Names each new chord as sound arrives. */
export class ChordListener {
  #tracker = new ChordTracker();
  #detector;
  #onChord;
  #onBlock;
  #shown = [];
  #waiting = [];
  #shownStrike = 0;
  #settledBefore = false;

  /**
   * @param onChord given the notes and a number that stays the same for a better look at the same chord
   * @param onBlock given every block, whether a chord starts in it, and whether one is sounding
   */
  constructor(detector, onChord, onBlock = () => {}) {
    this.#detector = detector;
    this.#onChord = onChord;
    this.#onBlock = onBlock;
  }

  get level() { return this.#tracker.level; }

  /** @param block BLOCK samples at SAMPLE_RATE */
  feed(block) {
    const before = this.#tracker.strikes, look = this.#tracker.feed(block);
    this.#onBlock(block, this.#tracker.strikes > before, this.#tracker.struckAt >= 0);
    if (!look) return;
    const strike = this.#tracker.strikes, notes = this.#detector.detect(this.#tracker.audio());
    let show = notes.length > 0;
    if (strike === this.#shownStrike && this.#settledBefore) {
      // A held chord fades unevenly, so don't drop notes as it dies away. Only change it if a new note has
      // turned up twice running.
      show = String(notes) === String(this.#waiting) && notes.some((n) => !this.#shown.includes(n));
    }
    this.#waiting = notes;
    this.#settledBefore = this.#tracker.settled;
    if (!show) return;
    this.#shown = notes;
    this.#shownStrike = strike;
    this.#onChord(notes, strike);
  }
}

/** Turns sound at the microphone's own rate into blocks at SAMPLE_RATE. */
export class Resampler {
  #step;
  #kept = new Float32Array(3); // the last few samples, to join one piece of sound to the next
  #at = 1;
  #block = new Float32Array(BLOCK);
  #filled = 0;

  constructor(rate) {
    this.#step = rate / SAMPLE_RATE;
  }

  /** @param onBlock given each full block, which is reused afterwards */
  feed(samples, onBlock) {
    const x = new Float32Array(this.#kept.length + samples.length);
    x.set(this.#kept);
    x.set(samples, this.#kept.length);
    let at = this.#at;
    for (; at < x.length - 2; at += this.#step) {
      const i = Math.trunc(at), t = at - i, a = x[i - 1], b = x[i], c = x[i + 1], d = x[i + 2];
      // A smooth curve through the four nearest samples.
      this.#block[this.#filled++] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      if (this.#filled === BLOCK) {
        this.#filled = 0;
        onBlock(this.#block);
      }
    }
    this.#kept = x.slice(-3);
    this.#at = at - (x.length - 3);
  }
}
