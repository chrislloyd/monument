// A pretend folder of documents and a pretend Claude, for tests.

import { answerDocument, planAnswers, type Question } from "../src/answer.ts";
import { nameOf, loadDocument, type Contents } from "../src/load.ts";
import { Cache } from "../src/cache.ts";

export type Files = Record<string, string | Contents>;

/** By default, the pretend Claude repeats the question in brackets. */
type Reply = (text: string, question: Question) => string | Promise<string>;

export class Notebook {
  readonly cache = new Cache();
  /** What Claude was asked the last time something was answered. */
  asked: string[] = [];

  constructor(
    readonly files: Files,
    readonly reply: Reply = (text) => `(${text})`,
  ) {}

  async answer(name: string, options: { setup?: string; askAgain?: boolean } = {}) {
    this.asked = [];
    return await answerDocument(await this.#load(name), {
      cache: this.cache,
      setup: "",
      ...options,
      askClaude: async (question) => {
        const text = question.contents
          .map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
          .join("");
        this.asked.push(text);
        return await this.reply(text, question);
      },
    });
  }

  async plan(name: string) {
    const document = await this.#load(name);
    const { states } = await planAnswers(document, {
      cache: this.cache,
      setup: "",
    });
    return Object.fromEntries([...states].map(([item, state]) => [nameOf(item), state]));
  }

  #load(name: string) {
    return loadDocument(new URL(`file:///${name}`), async (address) => {
      const key = address.protocol === "file:" ? address.pathname.slice(1) : address.href;
      const file = this.files[key];
      if (file === undefined) throw new Error(`Can't find ${key}`);
      return typeof file === "string" ? { type: "text", text: file } : file;
    });
  }
}
