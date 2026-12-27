import { Database } from "bun:sqlite";
import type { Memory } from "./evaluate.ts";

export class SqliteMemory implements Memory {
  #db: Database;

  constructor(path = ":memory:") {
    this.#db = new Database(path);
    this.#db.run("PRAGMA busy_timeout = 5000");
    this.#db.run("PRAGMA journal_mode = WAL");
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS answers (
        id INTEGER PRIMARY KEY,
        key TEXT NOT NULL,
        document TEXT NOT NULL,
        answer TEXT NOT NULL,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    this.#db.run("CREATE INDEX IF NOT EXISTS answers_key ON answers (key)");
    this.#db.run("CREATE INDEX IF NOT EXISTS answers_document ON answers (document)");
  }

  answer(key: string): string | undefined {
    return this.#last("key", key);
  }

  previous(document: string): string | undefined {
    return this.#last("document", hash(document));
  }

  remember(key: string, document: string, answer: string): void {
    this.#db
      .query("INSERT INTO answers (key, document, answer) VALUES (?, ?, ?)")
      .run(key, hash(document), answer);
  }

  #last(column: "key" | "document", value: string): string | undefined {
    return this.#db
      .query<{ answer: string }, [string]>(
        `SELECT answer FROM answers WHERE ${column} = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(value)?.answer;
  }
}

function hash(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}
