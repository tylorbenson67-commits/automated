import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * A tiny JSON store for a single-process MVP. Writes are serialized and atomic.
 * Use a shared transactional database before running multiple app replicas.
 */
export class CallStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.calls = [];
    this.writeQueue = Promise.resolve();
    this.ready = this.load();
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const contents = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(contents);
      if (!Array.isArray(parsed)) throw new Error('Call data must be an array.');
      this.calls = parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await this.persist();
    }
  }

  async init() {
    await this.ready;
  }

  async list() {
    await this.ready;
    return this.calls
      .map((call) => ({ ...call }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async get(id) {
    await this.ready;
    const call = this.calls.find((item) => item.id === id || item.twilioSid === id);
    return call ? { ...call } : null;
  }

  async create(call) {
    await this.ready;
    this.calls.push(call);
    await this.persist();
    return { ...call };
  }

  async update(id, patch) {
    await this.ready;
    const index = this.calls.findIndex(
      (item) => item.id === id || item.twilioSid === id,
    );
    if (index === -1) return null;

    this.calls[index] = {
      ...this.calls[index],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return { ...this.calls[index] };
  }

  async persist() {
    const snapshot = JSON.stringify(this.calls, null, 2);
    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        const temporaryFile = `${this.filePath}.${process.pid}.tmp`;
        await fs.writeFile(temporaryFile, snapshot, 'utf8');
        await fs.rename(temporaryFile, this.filePath);
      });
    return this.writeQueue;
  }
}
