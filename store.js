// Where takes live: this browser's own storage. Descriptions and contents are apart, so the list opens quickly.

const KEEP_RECENT_MS = 7 * 24 * 60 * 60 * 1000;

const finished = (request) => new Promise((done, fail) => {
  request.onsuccess = () => done(request.result);
  request.onerror = () => fail(request.error);
});

export class TakeStore {
  takes = []; // newest first
  #database;

  /** Reads the list, and forgets week-old takes that weren't kept. */
  async open() {
    const asked = indexedDB.open('pianolab', 1);
    asked.onupgradeneeded = () => {
      asked.result.createObjectStore('takes', { keyPath: 'id' });
      asked.result.createObjectStore('contents');
    };
    this.#database = await finished(asked);
    const found = await finished(this.#database.transaction('takes').objectStore('takes').getAll());
    const tooOld = Date.now() - KEEP_RECENT_MS;
    for (const take of found) {
      if (!take.kept && take.startedAt < tooOld) await this.#change((takes, contents) => {
        takes.delete(take.id);
        contents.delete(take.id);
      });
      else if (!this.takes.some((t) => t.id === take.id)) this.takes.push(take);
    }
    this.takes.sort((a, b) => b.startedAt - a.startedAt);
  }

  /** @param contents a piano take's events, or a recording as an ArrayBuffer */
  async add(take, contents) {
    this.takes.unshift(take);
    try {
      await this.#change((takes, all) => {
        takes.put(take);
        all.put(contents, take.id);
      });
    } catch (e) {
      this.takes = this.takes.filter((t) => t !== take);
      throw e;
    }
  }

  /** Call after changing a take's name, key or whether it is kept. */
  save(take) {
    return this.#change((takes) => takes.put(take));
  }

  delete(take) {
    this.takes = this.takes.filter((t) => t !== take);
    return this.#change((takes, contents) => {
      takes.delete(take.id);
      contents.delete(take.id);
    });
  }

  contents(take) {
    return finished(this.#database.transaction('contents').objectStore('contents').get(take.id));
  }

  /** Does everything or nothing. */
  #change(work) {
    return new Promise((done, fail) => {
      const change = this.#database.transaction(['takes', 'contents'], 'readwrite');
      change.oncomplete = done;
      change.onabort = change.onerror = () => fail(change.error);
      work(change.objectStore('takes'), change.objectStore('contents'));
    });
  }
}
