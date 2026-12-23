// Runs on the browser's audio thread and passes the microphone's sound on in pieces.
registerProcessor('microphone', class extends AudioWorkletProcessor {
  #piece = new Float32Array(2048);
  #filled = 0;

  process([input]) {
    const sound = input[0];
    if (!sound) return true;
    this.#piece.set(sound, this.#filled);
    this.#filled += sound.length;
    if (this.#filled >= this.#piece.length) {
      this.port.postMessage(this.#piece, [this.#piece.buffer]);
      this.#piece = new Float32Array(2048);
      this.#filled = 0;
    }
    return true;
  }
});
