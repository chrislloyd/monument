import { type Clock, type Instant } from "./clock";
import { type Storage } from "./storage";

// A monotonically increasing identifier for each build run
type RunId = Instant;

type Id = string;

type Value = unknown;

// The result of a build, along with the full list of dependencies. built and
// changed help to determine if the result is still valid.
type Result = {
  value: Value; // This has to be runtime typechecked and serializable.
  built: Instant;
  changed: Instant;
  depends: Id[][];
};

export enum StatusType {
  LOADED,
  RUNNING,
  FAILED,
  READY,
}

// The current status of a key.
export type Status =
  | { type: StatusType.LOADED; result: Result }
  | { type: StatusType.RUNNING }
  | { type: StatusType.FAILED; error: unknown }
  | { type: StatusType.READY; result: Result };

export type ActionContext = {
  out: URL;
  need(dep: URL): Promise<void>;
  needN(deps: URL[]): Promise<void>;
  signal: AbortSignal;
};

export type Action = (context: ActionContext) => Promise<unknown>;

// Whether a value from an earlier run still describes the outside world, like
// the contents of a file.
export type Check = (url: URL, value: Value) => Promise<boolean>;

// --

function idFromUrl(url: URL): Id {
  return url.href;
}

export class Run {
  private readonly id: RunId;
  #action: Action;
  #database: Storage<Status>;
  #signal: AbortSignal;
  #check: Check;
  // Every key is brought up to date at most once per run.
  #needed: Map<Id, Promise<Value>> = new Map();
  // Which keys each key is waiting for, to find cycles before they deadlock.
  #waiting: Map<Id, Set<Id>> = new Map();

  constructor(
    clock: Clock,
    action: Action,
    database: Storage<Status>,
    signal: AbortSignal,
    check: Check = async () => true,
  ) {
    this.id = clock.now();
    this.#action = action;
    this.#database = database;
    this.#signal = signal;
    this.#check = check;
  }

  async need(url: URL): Promise<Value> {
    const id = idFromUrl(url);
    let promise = this.#needed.get(id);
    if (!promise) {
      promise = this.#bringUpToDate(url);
      this.#needed.set(id, promise);
    }
    return await promise;
  }

  async needN(keys: URL[]): Promise<Value[]> {
    return await Promise.all(keys.map((key) => this.need(key)));
  }

  async #bringUpToDate(url: URL): Promise<Value> {
    const status = await this.#database.get(idFromUrl(url));
    // Anything else is left over from a run that failed or was interrupted.
    if (status?.type === StatusType.READY && (await this.#isValid(url, status))) {
      return status.result.value;
    }
    return await this.#build(url, status ?? undefined);
  }

  async #needFrom(id: Id, dep: URL): Promise<Value> {
    const depId = idFromUrl(dep);
    if (id === depId) {
      throw new Error(`Self-dependency: ${id} depends on itself`);
    }
    const path = this.#waitingPath(depId, id);
    if (path) {
      throw new Error(`Circular dependency: ${[id, ...path].join(" -> ")}`);
    }

    const waiting = this.#waiting.get(id) ?? new Set();
    this.#waiting.set(id, waiting.add(depId));
    try {
      return await this.need(dep);
    } finally {
      waiting.delete(depId);
    }
  }

  // How `from` ends up waiting for `to`, if it does.
  #waitingPath(from: Id, to: Id, seen = new Set<Id>()): Id[] | undefined {
    if (from === to) return [to];
    if (seen.has(from)) return undefined;
    seen.add(from);
    for (const next of this.#waiting.get(from) ?? []) {
      const path = this.#waitingPath(next, to, seen);
      if (path) return [from, ...path];
    }
    return undefined;
  }

  async #build(url: URL, prevStatus: Status | undefined): Promise<Value> {
    const id = idFromUrl(url);
    try {
      // Before
      const depends: Id[][] = [];
      const context: ActionContext = {
        out: url,
        need: async (dep: URL) => {
          depends.push([idFromUrl(dep)]);
          await this.#needFrom(id, dep);
        },
        needN: async (deps: URL[]) => {
          depends.push(deps.map(idFromUrl));
          await Promise.all(deps.map((dep) => this.#needFrom(id, dep)));
        },
        signal: this.#signal,
      };

      await this.#database.put(id, { type: StatusType.RUNNING });

      // Run

      const value = await this.#action(context);

      // After

      let changed = this.id;
      if (
        prevStatus &&
        prevStatus.type === StatusType.READY &&
        !Run.#hasChanged(prevStatus.result.value, value)
      ) {
        changed = prevStatus.result.changed;
      }
      const result = {
        value,
        built: this.id,
        changed,
        depends,
      };
      await this.#database.put(id, { type: StatusType.READY, result });
      return value;
    } catch (error) {
      await this.#database.put(id, { type: StatusType.FAILED, error });
      throw error;
    }
  }

  static #hasChanged(prev: Value, next: Value): boolean {
    return JSON.stringify(prev) !== JSON.stringify(next);
  }

  async #isValid(
    url: URL,
    { result }: Status & { type: StatusType.READY },
  ): Promise<boolean> {
    const id = idFromUrl(url);

    // Dependencies are checked in the order they were needed. An earlier change
    // can mean that a later one isn't needed any more, so stop at the first.
    for (const deps of result.depends) {
      const unchanged = await Promise.all(
        deps.map(async (depId) => {
          try {
            await this.#needFrom(id, new URL(depId));
          } catch {
            return false; // if it's still needed, building will say why
          }
          const dep = await this.#database.get(depId);
          return (
            dep?.type === StatusType.READY &&
            dep.result.changed.epochMilliseconds <=
              result.built.epochMilliseconds
          );
        }),
      );
      if (!unchanged.every(Boolean)) return false;
    }

    return await this.#check(url, result.value);
  }
}
