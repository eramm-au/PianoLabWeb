// Playing chords through the speaker, and listening through the microphone.

let context;

/** Must first be called from a tap, or the browser keeps it silent. */
function audio() {
  context ??= new (window.AudioContext || window.webkitAudioContext)();
  if (context.state !== 'running') context.resume();
  return context;
}

/** Tells an iPhone what the sound is for. Without this, its silent switch mutes the piano. */
function session(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch { /* only some browsers have it */ }
}

// The piano: a recording every six keys from C1 to F♯7, sped up or slowed down for the ones between.

const recordings = new Map();

function recording(note) {
  const near = Math.max(24, Math.min(102, Math.round(note / 6) * 6));
  if (!recordings.has(near)) {
    const loading = fetch(`piano/${near}.mp3`).then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.arrayBuffer();
    }).then((data) => new Promise((done, fail) => context.decodeAudioData(data, done, fail)));
    loading.catch(() => recordings.delete(near)); // so it can be tried again
    recordings.set(near, loading);
  }
  return recordings.get(near).then((buffer) => ({ buffer, rate: 2 ** ((note - near) / 12) }));
}

/**
 * Plays notes for a while.
 * @param starts when each note starts, in seconds
 * @return a function that stops them early
 */
export async function playNotes(notes, starts, seconds) {
  session('playback');
  const at = audio();
  const sounds = await Promise.all(notes.map(recording));
  const out = at.createGain(), begin = at.currentTime + 0.03, last = Math.max(...starts);
  out.gain.value = 0.9 / Math.sqrt(notes.length + 1);
  out.connect(at.destination);
  sounds.forEach(({ buffer, rate }, i) => {
    const source = at.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(out);
    source.start(begin + starts[i]);
  });
  const quiet = (when) => {
    out.gain.setValueAtTime(out.gain.value, when);
    out.gain.linearRampToValueAtTime(0, when + 0.15);
    setTimeout(() => out.disconnect(), Math.max(0, when - at.currentTime) * 1000 + 300);
  };
  const ending = setTimeout(() => quiet(at.currentTime), (last + seconds) * 1000);
  return () => {
    clearTimeout(ending);
    quiet(at.currentTime);
  };
}

/**
 * Listens until stopped. Nothing is recorded or sent anywhere.
 * @param on { chord(notes, strike), level(level), ended() }
 * @return a function that stops listening
 */
export async function listen(on) {
  const at = audio();
  session('play-and-record');
  // Call-style clean-up treats a held chord as noise, so ask for the sound as it is.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  let worker, source, tap, stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    source?.disconnect();
    tap?.disconnect();
    worker?.terminate();
    for (const track of stream.getTracks()) track.stop();
    session('playback');
  };
  try {
    await at.audioWorklet.addModule('microphone.js');
    if (at.state !== 'running') await at.resume();
    worker = new Worker('listener.js', { type: 'module' });
    const fail = () => {
      if (stopped) return;
      stop();
      on.ended();
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (stopped) return;
      if (data.failed) fail();
      else if (data.notes) on.chord(data.notes, data.strike);
      else on.level(data.level);
    };
    worker.postMessage({ rate: at.sampleRate });
    source = at.createMediaStreamSource(stream);
    tap = new AudioWorkletNode(at, 'microphone', { numberOfOutputs: 1 });
    tap.port.onmessage = ({ data }) => worker.postMessage(data, [data.buffer]);
    source.connect(tap);
    tap.connect(at.destination); // silent, but some browsers only run what is connected
    stream.getAudioTracks()[0].onended = fail; // another app took the microphone
  } catch (e) {
    stop();
    throw e;
  }
  return stop;
}
