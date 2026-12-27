// A pretend folder of documents and a pretend Claude, for tests.

import { answerDocument, planAnswers, type Question } from "../src/answer.ts";
import { nameOf, openDocument, type Contents } from "../src/open.ts";
import { SavedAnswers } from "../src/saved-answers.ts";

export type Files = Record<string, string | Contents>;

/** By default, the pretend Claude repeats the question in brackets. */
type Reply = (words: string, question: Question) => string | Promise<string>;

export class Notebook {
  readonly savedAnswers = new SavedAnswers();
  /** What Claude was asked the last time something was answered. */
  asked: string[] = [];

  constructor(
    readonly files: Files,
    readonly reply: Reply = (words) => `(${words})`,
  ) {}

  async answer(name: string, options: { setup?: string; askAgain?: boolean } = {}) {
    this.asked = [];
    return await answerDocument(await this.#open(name), {
      savedAnswers: this.savedAnswers,
      setup: "",
      ...options,
      askClaude: async (question) => {
        const words = question.contents
          .map((part) => (part.type === "words" ? part.words : `[${part.type}]`))
          .join("");
        this.asked.push(words);
        return await this.reply(words, question);
      },
    });
  }

  async plan(name: string) {
    const document = await this.#open(name);
    const { states } = await planAnswers(document, {
      savedAnswers: this.savedAnswers,
      setup: "",
    });
    return Object.fromEntries([...states].map(([item, state]) => [nameOf(item), state]));
  }

  #open(name: string) {
    return openDocument(new URL(`file:///${name}`), async (address) => {
      const key = address.protocol === "file:" ? address.pathname.slice(1) : address.href;
      const file = this.files[key];
      if (file === undefined) throw new Error(`Can't find ${key}`);
      return typeof file === "string" ? { type: "words", words: file } : file;
    });
  }
}
