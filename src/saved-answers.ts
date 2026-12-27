// Keeps answers in a file, so that Claude isn't asked the same thing twice.

import { Database } from "bun:sqlite";
import type { Answers } from "./answer.ts";

export class SavedAnswers implements Answers {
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

  find(fingerprint: string): string | undefined {
    return this.#newest("fingerprint", fingerprint);
  }

  findLast(document: string): string | undefined {
    return this.#newest("document", shorten(document));
  }

  save(fingerprint: string, document: string, answer: string): void {
    this.#file
      .query("INSERT INTO saved_answers (fingerprint, document, answer) VALUES (?, ?, ?)")
      .run(fingerprint, shorten(document), answer);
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

/** Documents can be long, so a fingerprint of the document is kept instead. */
function shorten(document: string): string {
  return new Bun.CryptoHasher("sha256").update(document).digest("hex");
}
