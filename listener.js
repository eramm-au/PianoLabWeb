// Names chords away from the main thread, so the screen stays smooth, and holds the sound in case it's worth keeping.
import { NoteDetector, ChordListener, Resampler } from './detector.js';
import { MicTape } from './tape.js';

const waiting = [], tape = new MicTape();
let resampler, listener;

const hear = (sound) => resampler.feed(sound, (block) => {
  listener.feed(block);
  postMessage({ level: listener.level });
});

onmessage = async ({ data }) => {
  if (data instanceof Float32Array) {
    if (listener) hear(data);
    else waiting.push(data);
    return;
  }
  if (data.keep) {
    const kept = tape.keep();
    postMessage({ kept }, kept ? [kept.wav] : []);
    return;
  }
  try {
    const model = await fetch('notes.bin');
    if (!model.ok) throw new Error(model.status);
    const detector = new NoteDetector(await model.arrayBuffer());
    resampler = new Resampler(data.rate);
    listener = new ChordListener(detector, (notes, strike) => {
      tape.chord(notes, strike);
      postMessage({ notes, strike });
    }, (block, struck, sounding) => tape.add(block, struck, sounding));
    waiting.splice(0).forEach(hear);
  } catch {
    postMessage({ failed: true });
  }
};
