// Draws the grand staff and the keyboard. Ports of StaffView.java and KeyboardView.java from the Android app.

const TEXT = '#f6f7fa', MUTED = '#a3a9b8', INK = '#0b0c11';
const PLAIN = 'Lab, system-ui, sans-serif';

/** Matches a canvas to its size on screen. Returns a context measured in CSS pixels. */
function ready(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(3, window.devicePixelRatio || 1);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

function pill(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.fill();
}

// Glyphs in the music font (SMuFL code points). One em is four staff spaces.
const BRACE = '\uE000', TREBLE = '\uE050', BASS = '\uE062', WHOLE = '\uE0A2', FLAT = '\uE260', NATURAL = '\uE261',
  SHARP = '\uE262';
// Staff positions count lines and spaces up from C0, so middle C is 28.
const TREBLE_BOTTOM = 30, BASS_BOTTOM = 18, MIDDLE_C = 28;
/** Where each sharp or flat of a key signature goes on the treble staff. The bass staff is two octaves down. */
const SHARPS = [38, 35, 39, 36, 33, 37, 34], FLATS = [34, 37, 33, 36, 32, 35, 31];
const BETWEEN = 4.5, ROWS = 20;

/** @param chord from nameChord. @param signature how many sharps, or flats if negative */
export function drawStaff(canvas, chord, signature, accent) {
  const { g, w, h } = ready(canvas);
  if (h < 84) return; // no room to be readable
  const space = Math.min(h / ROWS, 9), width = Math.min(w - 4 * space, 30 * space);
  const left = (w - width) / 2 + space, right = left + width;
  const trebleY = h / 2 - BETWEEN / 2 * space, bassY = trebleY + (BETWEEN + 4) * space; // each staff's bottom line
  const signs = Math.abs(signature), places = signature > 0 ? SHARPS : FLATS;
  const line = (x1, y1, x2, y2) => {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  };

  g.textAlign = 'left';
  g.strokeStyle = 'rgb(246 247 250 / 38%)';
  g.lineWidth = Math.max(1, space * 0.13);
  for (let i = 0; i < 5; i++) {
    line(left, trebleY - i * space, right, trebleY - i * space);
    line(left, bassY - i * space, right, bassY - i * space);
  }
  line(left, trebleY - 4 * space, left, bassY);
  line(right, trebleY - 4 * space, right, bassY);
  g.fillStyle = 'rgb(246 247 250 / 80%)';
  g.font = `${(BETWEEN + 8) * space}px LabMusic`;
  g.fillText(BRACE, left - 1.3 * space, bassY);
  g.font = `${4 * space}px LabMusic`;
  g.fillText(TREBLE, left + 0.8 * space, trebleY - space);
  g.fillText(BASS, left + 0.8 * space, bassY - 3 * space);
  for (let i = 0; i < signs; i++) {
    const x = left + (3.9 + i) * space, sign = signature > 0 ? SHARP : FLAT;
    g.fillText(sign, x, trebleY - (places[i] - TREBLE_BOTTOM) * space / 2);
    g.fillText(sign, x, bassY - (places[i] - 14 - BASS_BOTTOM) * space / 2);
  }

  const all = chord.notes.map((name, i) => ({ name, at: position(name), root: chord.roles[i] === 'root' }));
  hand(all.filter((n) => n.at >= MIDDLE_C), true);
  hand(all.filter((n) => n.at < MIDDLE_C), false);

  function hand(notes, treble) {
    if (!notes.length) return;
    const bottom = treble ? TREBLE_BOTTOM : BASS_BOTTOM, base = treble ? trebleY : bassY;
    // Very high or low notes are written an octave or two nearer, as in printed music.
    let octaves = 0;
    while (treble ? notes.at(-1).at - 7 * octaves > bottom + 14 : notes[0].at + 7 * octaves < bottom - 6) octaves++;
    for (const n of notes) n.at += treble ? -7 * octaves : 7 * octaves;
    if (octaves) {
      g.font = `${1.7 * space}px ${PLAIN}`;
      g.fillStyle = MUTED;
      const label = (octaves === 1 ? '8v' : '15m') + (treble ? 'a' : 'b');
      g.fillText(label, left + (5 + signs) * space, treble ? base - 5.2 * space : base + 2.6 * space);
    }

    const x = (left + right) / 2 + (1.5 + 0.4 * signs) * space, head = 1.69 * space;
    notes.forEach((n, i) => { n.shift = i > 0 && n.at - notes[i - 1].at <= 1 && !notes[i - 1].shift ? head : 0; });
    g.strokeStyle = 'rgb(246 247 250 / 60%)';
    g.lineWidth = Math.max(1, space * 0.16);
    for (const n of notes) {
      const ledger = (p) => {
        const y = base - (p - bottom) * space / 2;
        line(x - 0.45 * space, y, x + head + 0.45 * space + n.shift, y);
      };
      for (let p = bottom - 2; p >= n.at; p -= 2) ledger(p);
      for (let p = bottom + 10; p <= n.at; p += 2) ledger(p);
    }

    g.font = `${4 * space}px LabMusic`;
    const lowest = []; // in each column of accidentals
    for (const n of [...notes].reverse()) {
      const y = base - (n.at - bottom) * space / 2;
      g.fillStyle = n.root ? accent : TEXT;
      g.fillText(WHOLE, x + n.shift, y);
      const sign = accidental(n.name);
      if (!sign) continue;
      let column = 0;
      while (lowest[column] - n.at < 6) column++;
      lowest[column] = n.at;
      g.fillText(sign, x - (1.45 + 1.2 * column) * space, y);
    }
  }

  /** The sign a note needs, given the key signature, or "" for none. */
  function accidental(name) {
    const letter = 'CDEFGAB'.indexOf(name[0]), sign = /[♭♯]/.exec(name)?.[0] || '';
    const inKey = !places.slice(0, signs).some((p) => p % 7 === letter) ? '' : signature > 0 ? '♯' : '♭';
    return sign === inKey ? '' : sign === '' ? NATURAL : sign === '♭' ? FLAT : SHARP;
  }
}

/** Reads a name such as "E♭3". */
function position(name) {
  return +/-?\d+$/.exec(name)[0] * 7 + 'CDEFGAB'.indexOf(name[0]);
}

const LOW = 21, HIGH = 108; // all 88 keys
const FOOT = 20, RISE_PER_SECOND = 75;
const WHITES_BELOW = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const isBlack = (note) => [1, 3, 6, 8, 10].includes(note % 12);
/** White keys to the left of this one; for a black key, the white key just above it. */
const whiteIndex = (note) => Math.floor(note / 12) * 7 + WHITES_BELOW[note % 12];
const ALL = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i);
const KEYS = [...ALL.filter((n) => !isBlack(n)), ...ALL.filter(isBlack)]; // in drawing order

/**
 * All 88 keys, with light rising from each as it is played. Keys are narrow on a phone, so pressing shows the note's
 * name above the finger, sliding changes it, and lifting toggles it.
 */
export class Keyboard {
  chord = new Set();
  held = new Set(); // sounding right now on a connected piano
  accent = 'hsl(200 100% 75%)';
  pinned = false;   // the chord stays lit, and what is being played only sends up light
  enabled = true;
  #beams = [];
  #touching = -1;
  #pending = false;

  constructor(canvas, onToggle) {
    this.canvas = canvas;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled || !e.isPrimary || e.button || e.offsetY < this.#top()) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      this.#touch(this.#keyAt(e));
    });
    canvas.addEventListener('pointermove', (e) => { if (this.#touching >= 0 && e.isPrimary) this.#touch(this.#keyAt(e)); });
    canvas.addEventListener('pointerup', (e) => {
      const note = this.#touching;
      if (note < 0 || !e.isPrimary) return;
      this.#touch(-1);
      onToggle(note);
    });
    canvas.addEventListener('pointercancel', () => this.#touch(-1));
  }

  /** @param flash send up a short burst of light from each key */
  setChord(notes, accent, flash) {
    this.chord = new Set(notes);
    this.accent = accent;
    const now = performance.now();
    if (flash) for (const note of notes) this.#beams.push({ note, start: now, end: now + 450 });
    this.redraw();
  }

  setHeld(notes) {
    const now = performance.now(), next = new Set(notes);
    for (const note of next) if (!this.held.has(note)) this.#beams.push({ note, start: now, end: Infinity });
    for (const b of this.#beams) if (b.end === Infinity && !next.has(b.note)) b.end = now;
    this.held = next;
    this.redraw();
  }

  redraw() {
    if (this.#pending) return;
    this.#pending = true;
    requestAnimationFrame(() => {
      this.#pending = false;
      this.#draw();
    });
  }

  #touch(note) {
    this.#touching = note;
    this.redraw();
  }

  /** The space above the keys is for the light. */
  #top(h = this.canvas.clientHeight) { return Math.max(44, h * 0.36); }

  #black(h = this.canvas.clientHeight) { return this.#top(h) + (h - FOOT - this.#top(h)) * 0.62; }

  #white(w = this.canvas.clientWidth) { return w / (whiteIndex(HIGH) - whiteIndex(LOW) + 1); }

  #left(note, white) {
    return (whiteIndex(note) - whiteIndex(LOW)) * white - (isBlack(note) ? white * 0.3 : 0);
  }

  #keyAt(e) {
    const white = this.#white(), x = Math.max(0, Math.min(this.canvas.clientWidth - 1, e.offsetX));
    const under = (n) => x >= this.#left(n, white) && x < this.#left(n, white) + white * (isBlack(n) ? 0.6 : 1);
    return (e.offsetY < this.#black() ? ALL.find((n) => isBlack(n) && under(n)) : undefined)
      ?? ALL.find((n) => !isBlack(n) && under(n)) ?? -1;
  }

  #draw() {
    const { g, w, h } = ready(this.canvas);
    if (!w || !h) return;
    const top = this.#top(h), bottom = h - FOOT, black = this.#black(h), white = this.#white(w);
    const gap = Math.min(1, white * 0.1), r = Math.min(4, white / 3);
    const centre = (n) => this.#left(n, white) + white * (isBlack(n) ? 0.3 : 0.5);
    const fade = (y1, y2, from, to) => {
      const f = g.createLinearGradient(0, y1, 0, y2);
      f.addColorStop(0, from);
      f.addColorStop(1, to);
      return f;
    };
    this.#light(g, top, centre, Math.max(white * 0.6, 4), fade);

    const whites = fade(top, bottom, '#c9cdd8', '#ffffff'), blacks = fade(top, black, '#07080b', '#343947');
    const lit = this.pinned || !this.held.size ? this.chord : this.held;
    g.textAlign = 'center';
    for (const n of KEYS) {
      const x = this.#left(n, white), on = n === this.#touching || lit.has(n);
      if (isBlack(n)) {
        // A dark edge keeps a lit black key distinct from a lit white key beside it.
        g.fillStyle = INK;
        pill(g, x - gap, top, white * 0.6 + 2 * gap, black - top + gap, r);
        g.fillStyle = on ? this.accent : blacks;
        pill(g, x, top, white * 0.6, black - top, r);
        continue;
      }
      g.fillStyle = on ? this.accent : whites;
      pill(g, x + gap / 2, top, white - gap, bottom - top, r);
      if (n % 12 === 0) {
        g.fillStyle = MUTED;
        g.font = `11px ${PLAIN}`;
        g.fillText('C' + (n / 12 - 1), Math.min(centre(n), w - 9), h - 5);
      }
    }
    if (this.#touching >= 0) {
      const x = Math.max(28, Math.min(w - 28, centre(this.#touching))), y = top - 42;
      g.fillStyle = TEXT;
      pill(g, x - 28, y, 56, 34, 17);
      g.fillStyle = INK;
      g.font = `17px ${PLAIN}`;
      g.fillText(NAMES[this.#touching % 12] + (Math.floor(this.#touching / 12) - 1), x, y + 23);
    }
  }

  #light(g, floor, centre, width, fade) {
    const now = performance.now(), speed = RISE_PER_SECOND / 1000;
    let moving = false;
    g.fillStyle = fade(0, floor, this.accent.replace(')', ' / 0)'), this.accent);
    this.#beams = this.#beams.filter((b) => {
      const head = floor - (now - b.start) * speed, tail = b.end > now ? floor : floor - (now - b.end) * speed;
      if (tail <= 0) return false;
      // A long-held key's light has reached the top and stands still.
      if (head > 0 || b.end !== Infinity) moving = true;
      const y = Math.max(-width / 2, head);
      if (b.note >= LOW && b.note <= HIGH) pill(g, centre(b.note) - width / 2, y, width, tail - y, width / 2);
      return true;
    });
    if (moving) this.redraw();
  }
}
