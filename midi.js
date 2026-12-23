// A piano connected by cable or Bluetooth, in browsers that allow it. Safari doesn't.

export const canConnect = 'requestMIDIAccess' in navigator;

const isReal = (port) => port.state !== 'disconnected' && !/through/i.test(port.name || '');

export class Piano {
  name = null;
  #access;
  #input;
  #output;
  #on;

  /** @param on { connected(name), gone(), press(note), release(note), pedal(down), allOff() } */
  constructor(on) {
    this.#on = on;
  }

  /** Asks permission the first time. Afterwards a piano is picked up whenever it appears. */
  async start() {
    if (!this.#access) {
      this.#access = await navigator.requestMIDIAccess();
      this.#access.onstatechange = () => this.#look();
    }
    this.#look();
    return this.name !== null;
  }

  get canPlay() { return !!this.#output; }

  /** @param when milliseconds from now */
  send(bytes, when = 0) {
    try {
      this.#output?.send(bytes, performance.now() + when);
    } catch { /* it was unplugged this moment, and gone() is on its way */ }
  }

  /** Drops anything waiting to be played and silences these notes. */
  silence(notes) {
    try {
      this.#output?.clear?.();
    } catch { /* not every browser has it, and the notes end by themselves */ }
    for (const note of notes) this.send([0x80, note, 64]);
  }

  #look() {
    const inputs = [], outputs = [];
    this.#access.inputs.forEach((port) => { if (isReal(port)) inputs.push(port); });
    this.#access.outputs.forEach((port) => { if (isReal(port)) outputs.push(port); });
    const next = inputs.find((port) => port.id === this.#input?.id) || inputs[0];
    this.#output = next && outputs.find((port) => port.name === next.name);
    if (next?.id === this.#input?.id) return;
    if (this.#input) this.#input.onmidimessage = null;
    this.#input = next;
    this.name = next ? next.name || 'Your piano' : null;
    if (!next) {
      this.#on.gone();
      return;
    }
    next.onmidimessage = ({ data }) => this.#heard(data);
    this.#on.connected(this.name);
  }

  #heard([status, a, b]) {
    const kind = status & 0xF0;
    if (kind === 0x90 && b > 0) this.#on.press(a);
    else if (kind === 0x80 || kind === 0x90) this.#on.release(a);
    else if (kind === 0xB0 && a === 64) this.#on.pedal(b >= 64);
    else if (kind === 0xB0 && (a === 120 || a === 123)) this.#on.allOff();
  }
}
