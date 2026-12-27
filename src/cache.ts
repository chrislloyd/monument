// Keeps answers in a file, so that Claude isn't asked the same thing twice.

import { Database } from "bun:sqlite";

export class Cache {
  #file: Database;

  /** Without a path, answers are forgotten when the program ends. */
  constructor(path = ":memory:") {
    this.#file = new Database(path);
    // Lets several Monuments use the same file: wait your turn for 5 seconds,
    // and let others read while one is saving.
    this.#file.run("PRAGMA busy_timeout = 5000");
    this.#file.run("PRAGMA journal_mode = WAL");
    this.#file.run(`
      CREATE TABLE IF NOT EXISTS saved_answers (
        number INTEGER PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        document TEXT NOT NULL,
        answer TEXT NOT NULL,
        saved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    this.#file.run("CREATE INDEX IF NOT EXISTS by_fingerprint ON saved_answers (fingerprint)");
    this.#file.run("CREATE INDEX IF NOT EXISTS by_document ON saved_answers (document)");
  }

  get(key: string): string | undefined {
    return this.#newest("fingerprint", key);
  }

  /** The last answer to this document, if its own text hasn't changed. */
  getLast(document: string): string | undefined {
    return this.#newest("document", hash(document));
  }

  set(key: string, document: string, answer: string): void {
    this.#file
      .query("INSERT INTO saved_answers (fingerprint, document, answer) VALUES (?, ?, ?)")
      .run(key, hash(document), answer);
  }

  #newest(column: "fingerprint" | "document", value: string): string | undefined {
    const row = this.#file
      .query<{ answer: string }, [string]>(
        `SELECT answer FROM saved_answers WHERE ${column} = ? ORDER BY number DESC LIMIT 1`,
      )
      .get(value);
    return row?.answer;
  }
}

/** A short code that stands for a long text. The same text always gives the same one. */
export function hash(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}
