/**
 * Largely inspired by Objective-S's storage combinators. This interface is
 * meant to wrap a hierarchial storage system in a way that mimics REST. Unlike
 * Objective-S, operations are async by default to help smooth over network
 * storage.
 */
import { type BunFile } from "bun";

type Ref = string;

export interface Storage<T> {
  get(ref: Ref): Promise<T | void>;
  put(ref: Ref, object: T): Promise<void>;
}

// ---

// Reads and writes take turns, as documents are resolved in parallel. This
// doesn't protect the file from other processes, but it's good enough for now.
export class FileStorage<T> implements Storage<T> {
  #file: BunFile;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {
    this.#file = Bun.file(path);
  }

  async create() {
    await Bun.write(this.path, JSON.stringify({}), { createPath: true });
  }

  async get(ref: Ref): Promise<T | void> {
    return this.#enqueue(async () => (await this.#read())[ref]);
  }

  async put(ref: Ref, object: T): Promise<void> {
    return this.#enqueue(async () => {
      const data = await this.#read();
      data[ref] = object;
      await Bun.write(this.path, JSON.stringify(data), { createPath: true });
    });
  }

  #enqueue<R>(fn: () => Promise<R>): Promise<R> {
    const result = this.#queue.then(fn);
    this.#queue = result.catch(() => {});
    return result;
  }

  async #read(): Promise<any> {
    const text = await this.#file.text();
    return JSON.parse(text);
  }
}

// ---

export class MemoryStorage<T> implements Storage<T> {
  #data = new Map<Ref, T>();

  async get(ref: Ref): Promise<T | void> {
    return this.#data.get(ref);
  }

  async put(ref: Ref, object: T): Promise<void> {
    this.#data.set(ref, object);
  }
}
