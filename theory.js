// Names chords and says what they do in a key. A port of ChordNamer.java and MusicKey.java from the Android app.

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_ROOTS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_ROOTS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const INTERVALS = ['Octave', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Tritone',
  'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th'];
const INVERSIONS = ['', ', 1st inversion', ', 2nd inversion', ', 3rd inversion'];
/** Letters to count up for each size of interval: a third skips one letter, a sixth skips four. */
const LETTER_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

const mod = (a, n) => ((a % n) + n) % n;
const bits = (n) => { let c = 0; for (; n; n &= n - 1) c++; return c; };

/** Names a pitch by letter distance from the root; falls back to a simple name over double accidentals. */
function spellFrom(root, letterSteps, pc) {
  const letter = ('CDEFGAB'.indexOf(root[0]) + letterSteps) % 7;
  const shift = mod(pc - MAJOR_SCALE[letter] + 6, 12) - 6;
  if (shift === 0) return 'CDEFGAB'[letter];
  if (shift === 1) return 'CDEFGAB'[letter] + '♯';
  if (shift === -1) return 'CDEFGAB'[letter] + '♭';
  return MAJOR_ROOTS[pc];
}

// Keys

export const MODES = ['major', 'minor', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian'];
const MAJOR = 0, MINOR = 1, PHRYGIAN = 3, LYDIAN = 4, MIXOLYDIAN = 5, DORIAN = 2;
/** Where each mode starts within the major scale that has the same notes. */
const START = [0, 5, 1, 2, 3, 4];
const PARENTS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
/** For each distance above the tonic: which degree it is, and how it differs from the major scale. */
const DEGREE = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const SHIFT = ['', '♭', '', '♭', '', '', '♯', '', '♭', '', '♭', ''];

const parentOf = (tonic, mode) => mod(tonic - MAJOR_SCALE[START[mode]], 12);

function scaleMask(tonic, mode) {
  let mask = 0;
  for (const s of MAJOR_SCALE) mask |= 1 << (parentOf(tonic, mode) + s) % 12;
  return mask;
}

const within = (chord, scale) => (chord & ~scale) === 0;

export class MusicKey {
  constructor(tonic, mode) {
    this.tonic = tonic;
    this.mode = mode;
    const pc = parentOf(tonic, mode);
    this.parent = pc === 6 && (mode === MAJOR || mode === LYDIAN) ? 'F♯' : PARENTS[pc];
    this.scale = scaleMask(tonic, mode);
  }

  /** Reads what save() wrote, or null for no key. */
  static load(saved) {
    const m = /^(\d+):(\d)$/.exec(saved || '');
    return m && +m[1] < 12 && +m[2] < MODES.length ? new MusicKey(+m[1], +m[2]) : null;
  }

  save() { return this.tonic + ':' + this.mode; }

  get name() { return this.tonicName + ' ' + MODES[this.mode]; }

  get tonicName() { return spellFrom(this.parent, START[this.mode], this.tonic); }

  /** Sharps in the key signature, or flats if negative. A mode uses that of the major scale with the same notes. */
  get signature() {
    const fifths = parentOf(this.tonic, this.mode) * 7 % 12;
    return fifths > 6 || (fifths === 6 && this.parent === 'G♭') ? fifths - 12 : fifths;
  }

  has(pc) { return (this.scale & 1 << pc) !== 0; }

  spell(pc) {
    for (let i = 0; i < 7; i++) {
      if ((parentOf(this.tonic, this.mode) + MAJOR_SCALE[i]) % 12 === pc) return spellFrom(this.parent, i, pc);
    }
    return spellFrom(this.tonicName, DEGREE[mod(pc - this.tonic, 12)], pc);
  }

  /** Roman numeral, counted from the major scale on the tonic, so A♭ in C minor is ♭VI. */
  numeral(root, quality) {
    const distance = mod(root - this.tonic, 12);
    let roman = NUMERALS[DEGREE[distance]], rest = quality;
    if (quality === 'm7♭5') {
      roman = roman.toLowerCase();
      rest = 'ø7';
    } else if (quality.startsWith('dim')) {
      roman = roman.toLowerCase();
      rest = '°' + quality.slice(3);
    } else if (quality.startsWith('aug')) {
      rest = '+' + quality.slice(3);
    } else if (quality.startsWith('m') && !quality.startsWith('maj')) {
      roman = roman.toLowerCase();
      rest = quality.slice(1);
    }
    if (/^[a-z]/i.test(rest)) rest = '\u00A0' + rest;
    return SHIFT[distance] + roman + rest;
  }

  /** Where a chord outside the key comes from, or "" if it belongs to the key. */
  origin(chord, root, quality) {
    if (within(chord, this.scale)) return '';
    const { tonic, mode, scale } = this;
    if (['7', '9', '7♭9', '13'].includes(quality) && this.#leadsHome(root)) return this.#leadsTo(root);
    if (mode === MINOR && within(chord, scale & ~(1 << (tonic + 10) % 12) | 1 << (tonic + 11) % 12)) {
      return 'from harmonic minor';
    }
    // The parallel major or minor is the usual lender, then the gentler modes.
    for (const other of [mode === MAJOR ? MINOR : MAJOR, MINOR, MIXOLYDIAN, DORIAN]) {
      if (other !== mode && within(chord, scaleMask(tonic, other))) return this.#borrowed(other);
    }
    if (quality === '' && this.#leadsHome(root)) return this.#leadsTo(root);
    for (const other of [LYDIAN, PHRYGIAN]) {
      if (other !== mode && within(chord, scaleMask(tonic, other))) return this.#borrowed(other);
    }
    return 'outside the key';
  }

  #borrowed(other) { return 'borrowed from ' + this.tonicName + ' ' + MODES[other]; }

  /** True if a dominant on this root would resolve to a chord in the key other than the tonic. */
  #leadsHome(root) {
    const target = (root + 5) % 12;
    return target !== this.tonic && this.has(target) && this.has((target + 7) % 12);
  }

  #leadsTo(root) {
    const target = (root + 5) % 12;
    return 'V of ' + this.numeral(target, this.has((target + 3) % 12) ? 'm' : '');
  }
}

// Chords. Tones are written as degrees. A lower cost wins when several names fit the same notes.

const QUALITIES = [
  ['', 'major', '1 3 5', 0, false],
  ['m', 'minor', '1 b3 5', 0, false],
  ['dim', 'diminished', '1 b3 b5', 0.5, false],
  ['aug', 'augmented', '1 3 #5', 0.5, false],
  ['sus4', 'suspended 4th', '1 4 5', 0.8, false],
  ['sus2', 'suspended 2nd', '1 2 5', 1, false],
  ['7', 'dominant 7th', '1 3 5 b7', 1, true],
  ['maj7', 'major 7th', '1 3 5 7', 1, true],
  ['m7', 'minor 7th', '1 b3 5 b7', 1, true],
  ['m7♭5', 'half-diminished 7th', '1 b3 b5 b7', 1.2, false],
  ['dim7', 'diminished 7th', '1 b3 b5 bb7', 1.2, false],
  ['m(maj7)', 'minor, major 7th', '1 b3 5 7', 1.6, true],
  ['7sus4', '7th, suspended 4th', '1 4 5 b7', 1.6, true],
  ['aug7', 'augmented 7th', '1 3 #5 b7', 1.8, false],
  ['7♭5', '7th, flat 5', '1 3 b5 b7', 1.9, false],
  ['6', 'major 6th', '1 3 5 6', 2, true],
  ['m6', 'minor 6th', '1 b3 5 6', 2, true],
  ['add9', 'major, added 9th', '1 3 5 9', 2, true],
  ['m(add9)', 'minor, added 9th', '1 b3 5 9', 2, true],
  ['add11', 'major, added 11th', '1 3 5 11', 2.8, false],
  ['maj7♯5', 'major 7th, sharp 5', '1 3 #5 7', 2.5, false],
  ['maj7♭5', 'major 7th, flat 5', '1 3 b5 7', 2.6, false],
  ['6/9', 'major 6th, added 9th', '1 3 5 6 9', 2.4, true],
  ['m6/9', 'minor 6th, added 9th', '1 b3 5 6 9', 2.8, true],
  ['9', 'dominant 9th', '1 3 5 b7 9', 2, true],
  ['maj9', 'major 9th', '1 3 5 7 9', 2, true],
  ['m9', 'minor 9th', '1 b3 5 b7 9', 2, true],
  ['9sus4', '9th, suspended 4th', '1 4 5 b7 9', 2.4, true],
  ['7♭9', '7th, flat 9', '1 3 5 b7 b9', 2.4, true],
  ['7♯9', '7th, sharp 9', '1 3 5 b7 #9', 2.4, true],
  ['7♯11', '7th, sharp 11', '1 3 5 b7 #11', 2.6, false],
  ['maj7♯11', 'major 7th, sharp 11', '1 3 5 7 #11', 2.6, false],
  ['m11', 'minor 11th', '1 b3 5 b7 9 11', 3, true],
  ['m7(add11)', 'minor 7th, added 11th', '1 b3 5 b7 11', 2.8, true],
  ['11', 'dominant 11th', '1 3 5 b7 9 11', 3.2, true],
  ['maj9♯11', 'major 9th, sharp 11', '1 3 5 7 9 #11', 3.2, true],
  ['7(add13)', '7th, added 13th', '1 3 5 b7 13', 2.8, true],
  ['13', 'dominant 13th', '1 3 5 b7 9 13', 3, true],
  ['maj13', 'major 13th', '1 3 5 7 9 13', 3.2, true],
  ['maj7(add13)', 'major 7th, added 13th', '1 3 5 7 13', 3, true],
].map(([suffix, words, tones, cost, fifthOptional]) => {
  const q = { suffix, words, cost, fifthOptional, roles: [], semitones: [], letters: [] };
  tones.split(' ').forEach((tone, i) => {
    const [, signs, number] = /^([b#]*)(\d+)$/.exec(tone);
    const shift = [...signs].reduce((n, s) => n + (s === 'b' ? -1 : 1), 0);
    const letter = (number - 1) % 7;
    q.letters.push(letter);
    q.semitones.push(mod(MAJOR_SCALE[letter] + shift, 12));
    q.roles.push(i === 0 ? 'root' : tone.replaceAll('b', '♭').replaceAll('#', '♯'));
  });
  return q;
});

function chordMask(q, root, dropFifth) {
  let mask = 0;
  for (const s of q.semitones) if (!(dropFifth && s === 7)) mask |= 1 << (root + s) % 12;
  return mask;
}

/** Octave number for a spelled note; C♭ and B♯ belong to the neighbouring octave's number. */
function octave(note, name) {
  return Math.floor(note / 12) - 1 + (name === 'C♭' ? 1 : name === 'B♯' ? -1 : 0);
}

export const isChord = (notes) => new Set(notes.map((n) => n % 12)).size >= 3;

/**
 * @param notes MIDI note numbers, lowest first
 * @param key spells the notes and gives the chord's function, or null
 */
export function nameChord(notes, key = null) {
  const out = { symbol: '', description: '', notes: [], roles: [], root: -1, minor: false, function: '', origin: '',
    alternatives: [] };
  if (!notes.length) return out;
  let set = 0;
  for (const n of notes) set |= 1 << n % 12;
  const bass = notes[0] % 12;
  if (bits(set) <= 2) {
    nameSmall(out, notes, set, bass, key);
    return out;
  }

  let matches = exactMatches(set, bass, key);
  if (!matches.length) {
    // Nothing fits exactly: use the largest chord inside the notes and list what's left over.
    for (let root = 0; root < 12; root++) {
      for (const q of QUALITIES) {
        const full = chordMask(q, root, false);
        if (!within(full, set)) continue;
        const extras = set & ~full;
        matches.push({ q, key, root, bass, noFifth: false, foreignBass: !(full & 1 << bass), extras,
          cost: q.cost + 4 * bits(extras) + (root === bass ? 0 : 3) });
      }
    }
  }
  if (!matches.length) {
    out.symbol = '?';
    out.description = 'No standard chord name';
    out.root = bass;
    out.notes = notes.map((n) => MAJOR_ROOTS[n % 12] + octave(n, MAJOR_ROOTS[n % 12]));
    return out;
  }
  matches.sort((a, b) => a.cost - b.cost);

  const best = matches[0];
  out.symbol = symbol(best);
  out.description = describe(best);
  out.root = best.root;
  out.minor = best.q.semitones[1] === 3;
  if (key && !best.extras) {
    out.function = key.numeral(best.root, best.q.suffix);
    if (best.bass !== best.root) out.function += ' over ' + spell(best, best.bass);
    out.origin = key.origin(best.foreignBass ? set & ~(1 << bass) : set, best.root, best.q.suffix);
  }
  for (const n of notes) {
    const name = spell(best, n % 12);
    out.notes.push(name + octave(n, name));
    out.roles.push(role(best, n % 12));
  }
  if (!best.extras) {
    for (const m of matches) {
      const s = symbol(m);
      if (m !== best && m.cost <= best.cost + 4 && !m.foreignBass && !m.noFifth && !out.alternatives.includes(s)
          && out.alternatives.length < 2) out.alternatives.push(s);
    }
  }
  return out;
}

function exactMatches(set, bass, key) {
  const matches = [];
  for (let root = 0; root < 12; root++) {
    if (!(set & 1 << root)) continue;
    for (const q of QUALITIES) {
      const full = chordMask(q, root, false), inverted = root === bass ? 0 : 3;
      const add = (noFifth, foreignBass, cost) => matches.push({ q, key, root, bass, noFifth, foreignBass, cost, extras: 0 });
      if (full === set) add(false, false, q.cost + inverted);
      else if (q.fifthOptional && chordMask(q, root, true) === set) add(true, false, q.cost + 1.5 + inverted);
      // A 7th in the bass is an inverted 7th chord (G7/F); other added basses read as F/G.
      else if (root !== bass && full === (set & ~(1 << bass))) {
        add(false, true, (mod(bass - root, 12) >= 10 ? 4.5 : 3.5) + 2 * q.cost);
      }
    }
  }
  return matches;
}

function nameSmall(out, notes, set, bass, key) {
  out.root = bass;
  const rest = set & ~(1 << bass);
  if (!rest) {
    const name = key ? key.spell(bass) : MAJOR_ROOTS[bass];
    out.symbol = name;
    out.description = notes.length === 1 ? 'Single note' : 'Octaves';
    out.notes = notes.map((n) => name + octave(n, name));
    return;
  }
  const other = 31 - Math.clz32(rest), gap = mod(other - bass, 12);
  const plainLow = ([3, 8, 10, 1, 6].includes(gap) ? MINOR_ROOTS : MAJOR_ROOTS)[bass];
  let low = plainLow, high = spellFrom(low, LETTER_STEPS[gap], other);
  if (key) {
    const plainHigh = high;
    low = key.spell(bass);
    high = key.spell(other);
    // A note outside the key takes its name from the one inside, so C with E in A♭ major isn't C–F♭.
    // Either name suits a tritone.
    if (gap !== 6 && !(key.has(bass) && key.has(other))) {
      if (key.has(other)) low = spellFrom(high, 7 - LETTER_STEPS[gap], bass);
      else high = spellFrom(low, LETTER_STEPS[gap], other);
      // Where that would take a double flat or sharp, forget the key.
      if (mod('CDEFGAB'.indexOf(high[0]) - 'CDEFGAB'.indexOf(low[0]), 7) !== LETTER_STEPS[gap]) {
        low = plainLow;
        high = plainHigh;
      }
    }
  }
  if (gap === 7) {
    out.symbol = low + '5';
    out.description = 'Power chord (root and 5th)';
    if (key) out.function = key.numeral(bass, '5');
  } else if (gap === 5) {
    out.symbol = high + '5/' + low;
    out.root = other;
    if (key) out.function = key.numeral(other, '5') + ' over ' + low;
    out.description = 'Power chord, or a perfect 4th';
  } else {
    out.symbol = low + '–' + high;
    out.description = INTERVALS[gap];
  }
  for (const n of notes) {
    const name = n % 12 === bass ? low : high;
    out.notes.push(name + octave(n, name));
    out.roles.push(gap !== 5 && gap !== 7 ? '' : n % 12 === out.root ? 'root' : '5');
  }
}

function symbol(m) {
  let s = rootName(m) + m.q.suffix;
  if (m.noFifth) s += '(no5)';
  const shown = m.extras & ~(m.foreignBass ? 1 << m.bass : 0);
  for (let pc = 0; pc < 12; pc++) if (shown & 1 << pc) s += ' +' + spell(m, pc);
  if (m.bass !== m.root) s += '/' + spell(m, m.bass);
  return s;
}

function describe(m) {
  let s = rootName(m) + ' ' + m.q.words;
  if (m.noFifth) s += ', no 5th';
  if (m.bass !== m.root) {
    const position = m.q.semitones.map((x) => (m.root + x) % 12).lastIndexOf(m.bass);
    s += position > 0 && position < INVERSIONS.length && m.q.letters[position] % 2 === 0
      ? INVERSIONS[position] : ' over ' + spell(m, m.bass);
  }
  return m.extras ? 'Closest match: ' + s : s;
}

function role(m, pc) {
  const i = m.q.semitones.findIndex((s) => (m.root + s) % 12 === pc);
  return i >= 0 ? m.q.roles[i] : pc === m.bass ? 'bass' : '';
}

function rootName(m) {
  if (m.key) return m.key.spell(m.root);
  return (m.q.semitones[1] === 3 ? MINOR_ROOTS : MAJOR_ROOTS)[m.root];
}

function spell(m, pc) {
  const root = rootName(m);
  const i = m.q.semitones.findIndex((s) => (m.root + s) % 12 === pc);
  if (i >= 0) return spellFrom(root, m.q.letters[i], pc);
  if (m.key) return m.key.spell(pc);
  return (root.includes('♯') ? MINOR_ROOTS : MAJOR_ROOTS)[pc];
}
