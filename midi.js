// A piano connected by cable or Bluetooth, in browsers that allow it. Safari allows neither.

/** By cable, or by Bluetooth where the computer itself has connected to the piano. */
export const canPlugIn = 'requestMIDIAccess' in navigator;
/** By Bluetooth, straight from this page. Android needs this: Chrome there never sees Bluetooth pianos otherwise. */
export const canUseBluetooth = 'bluetooth' in navigator;

const SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700', NOTES = '7772e5db-3868-4112-a1a9-f2669d106bf3';
const MOST_PER_PACKET = 4; // messages that fit in the smallest Bluetooth packet
const SLOW_MS = 15_000;

const isReal = (port) => port.state !== 'disconnected' && !/through/i.test(port.name || '');

export class Piano {
  name = null;
  #on;
  #access;
  #input;
  #output;
  #radio;           // the Bluetooth connection, or null: { device, notes }
  #outbox = [];
  #sending = false;
  #timers = new Set();

  /** @param on { connected(name), gone(), press(note), release(note), pedal(down), allOff() } */
  constructor(on) {
    this.#on = on;
  }

  get canPlay() { return !!(this.#radio || this.#output); }

  /** @param when milliseconds from now */
  send(bytes, when = 0) {
    if (this.#radio) {
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        this.#outbox.push(bytes);
        this.#transmit();
      }, when);
      this.#timers.add(timer);
      return;
    }
    try {
      this.#output?.send(bytes, performance.now() + when);
    } catch { /* it was unplugged this moment, and gone() is on its way */ }
  }

  /** Drops anything waiting to be played and silences these notes. */
  silence(notes) {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    this.#outbox = [];
    try {
      this.#output?.clear?.();
    } catch { /* not every browser has it, and the notes end by themselves */ }
    for (const note of notes) this.send([0x80, note, 64]);
  }

  // By cable

  /** Asks permission the first time. Afterwards a piano is picked up whenever it appears. */
  async plugIn() {
    if (!this.#access) {
      this.#access = await navigator.requestMIDIAccess();
      this.#access.onstatechange = () => this.#look();
    }
    this.#look();
    return this.name !== null;
  }

  #look() {
    if (this.#radio) return;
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

  // By Bluetooth

  /**
   * Shows the browser's list of pianos and connects to the one picked. Must be called from a tap.
   * @param chosen called with the piano's name once picked, as connecting takes a few seconds
   */
  async useBluetooth(chosen) {
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
    const name = device.name || 'Your piano';
    chosen(name);
    let late;
    const tooLate = new Promise((_, fail) => { late = setTimeout(() => fail(new Error('slow')), SLOW_MS); });
    try {
      const notes = await Promise.race([this.#reach(device), tooLate]);
      this.#radio = { device, notes };
    } catch (e) {
      device.gatt.disconnect();
      throw e;
    } finally {
      clearTimeout(late);
    }
    device.addEventListener('gattserverdisconnected', () => {
      if (this.#radio?.device !== device) return;
      this.#radio = null;
      this.silence([]);
      this.name = null;
      this.#on.gone();
      if (this.#access) this.#look();
    }, { once: true });
    if (this.#input) this.#input.onmidimessage = null;
    this.#input = this.#output = undefined;
    this.name = name;
    this.#on.connected(name);
  }

  async #reach(device) {
    const server = await device.gatt.connect();
    const notes = await (await server.getPrimaryService(SERVICE)).getCharacteristic(NOTES);
    // Some pianos send nothing until this has been read. The answer means nothing.
    await notes.readValue().catch(() => {});
    const unpack = unpacker((message) => this.#heard(message));
    notes.addEventListener('characteristicvaluechanged', ({ target: { value } }) => {
      unpack(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    });
    await notes.startNotifications();
    return notes;
  }

  /** Bluetooth takes one packet at a time. */
  async #transmit() {
    if (this.#sending) return;
    this.#sending = true;
    await null; // so a chord's notes travel together
    while (this.#radio && this.#outbox.length) {
      const time = Math.trunc(performance.now()) & 0x1FFF, packet = [0x80 | time >> 7];
      for (const bytes of this.#outbox.splice(0, MOST_PER_PACKET)) packet.push(0x80 | time & 0x7F, ...bytes);
      try {
        await this.#radio.notes.writeValueWithoutResponse(new Uint8Array(packet));
      } catch { /* out of range, and gone() is on its way */ }
    }
    this.#sending = false;
  }

  #heard([status, a, b]) {
    const kind = status & 0xF0;
    if (kind === 0x90 && b > 0) this.#on.press(a);
    else if (kind === 0x80 || kind === 0x90) this.#on.release(a);
    else if (kind === 0xB0 && a === 64) this.#on.pedal(b >= 64);
    else if (kind === 0xB0 && (a === 120 || a === 123)) this.#on.allOff();
  }
}

/**
 * Takes the MIDI messages out of Bluetooth packets, which mix in the time. A packet starts with a header, and each
 * message with a time, a status or both; a message with no status repeats the last one. Long system messages can run
 * over several packets, and are skipped.
 */
export function unpacker(onMessage) {
  let status = 0, system = false;
  return (packet) => {
    for (let i = 1; i < packet.length;) {
      if (packet[i] & 0x80) {
        i++; // the time
        if (packet[i] & 0x80) {
          const next = packet[i++];
          if (next >= 0xF8) continue; // clock ticks and the like can come in the middle of anything
          system = next === 0xF0;
          status = next < 0xF0 ? next : 0;
        }
      }
      if (i >= packet.length) break;
      if (packet[i] & 0x80) continue;
      const length = (status & 0xE0) === 0xC0 ? 1 : 2;
      if (system || !status || i + length > packet.length) {
        i++;
        continue;
      }
      onMessage([status, ...packet.subarray(i, i + length)]);
      i += length;
    }
  };
}
