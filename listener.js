// Names chords away from the main thread, so the screen stays smooth.
import { NoteDetector, ChordListener, Resampler } from './detector.js';

const waiting = [];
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
  try {
    const model = await fetch('notes.bin');
    if (!model.ok) throw new Error(model.status);
    const detector = new NoteDetector(await model.arrayBuffer());
    resampler = new Resampler(data.rate);
    listener = new ChordListener(detector, (notes, strike) => postMessage({ notes, strike }));
    waiting.splice(0).forEach(hear);
  } catch {
    postMessage({ failed: true });
  }
};
