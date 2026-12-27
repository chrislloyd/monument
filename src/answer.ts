// Works out the answer to a document. Each answer is saved with a fingerprint
// of everything Claude was sent. If the same thing would be sent again, the
// saved answer is used, and Claude isn't asked.

import { insertsIn, isWebPage, nameOf, type Contents, type Item } from "./open.ts";

export type Question = {
  /** The document, with everything it puts inside itself. */
  contents: Contents[];
  /** The last answer, if the document is the same but something inside it changed. */
  lastAnswer?: string;
};

export type AskClaude = (
  question: Question,
  onWords?: (words: string) => void,
) => Promise<string>;

export interface Answers {
  find(fingerprint: string): string | undefined;
  /** The last answer to this document, if its own words haven't changed. */
  findLast(document: string): string | undefined;
  save(fingerprint: string, document: string, answer: string): void;
}

export type Options = {
  askClaude: AskClaude;
  savedAnswers: Answers;
  /** The model and the instructions. A change to either leads to new answers. */
  setup: string;
  /** Ask again, even if there's a saved answer. */
  askAgain?: boolean;
  /** Called with each bit of the final answer, as Claude writes it. */
  onWords?: (words: string) => void;
};

export function answerDocument(document: Item, options: Options): Promise<string> {
  const { askClaude, savedAnswers, setup, askAgain, onWords } = options;

  const { answerTo } = connect(async (item, contents) => {
    const fingerprint = fingerprintOf(setup, contents);
    const ownWords = JSON.stringify([item.address, item.contents]);

    if (!askAgain) {
      const saved = savedAnswers.find(fingerprint);
      if (saved !== undefined) return saved;
    }

    const lastAnswer = askAgain ? undefined : savedAnswers.findLast(ownWords);
    const answer = await askClaude(
      { contents, lastAnswer },
      item === document ? onWords : undefined,
    );
    savedAnswers.save(fingerprint, ownWords, answer.trim());
    return answer.trim();
  });
  return answerTo(document);
}

export type State = "saved" | "will ask Claude" | "waits for another answer";

/** Finds out what Claude would be asked, without asking. */
export async function planAnswers(
  document: Item,
  { savedAnswers, setup }: Pick<Options, "savedAnswers" | "setup">,
): Promise<{ states: Map<Item, State>; contents: Contents[] }> {
  const states = new Map<Item, State>();

  const { answerTo, contentsOf } = connect(async (item, contents) => {
    const saved = savedAnswers.find(fingerprintOf(setup, contents));
    const ready = answersNeededBy(item).every((needed) => states.get(needed) === "saved");

    if (!ready) states.set(item, "waits for another answer");
    else if (saved === undefined) states.set(item, "will ask Claude");
    else states.set(item, "saved");

    return ready && saved !== undefined ? saved : `(the answer to ${nameOf(item)})`;
  });

  await answerTo(document);
  return { states, contents: await contentsOf(document) };
}

/** Every document whose answer is needed first. */
function answersNeededBy(item: Item, seen = new Set<Item>()): Item[] {
  return insertsIn(item).flatMap((insert) => {
    if (insert.wantsAnswer) return [insert.item];
    if (seen.has(insert.item)) return [];
    seen.add(insert.item);
    return answersNeededBy(insert.item, seen);
  });
}

// ---

/**
 * An answer needs the contents of a document, and contents can need the answers
 * to other documents. This connects the two, and does each only once.
 */
function connect(answer: (item: Item, contents: Contents[]) => Promise<string>) {
  const answers = new Map<Item, Promise<string>>();
  const allContents = new Map<Item, Promise<Contents[]>>();
  return { answerTo, contentsOf };

  function answerTo(item: Item): Promise<string> {
    return doOnce(answers, item, async () => answer(item, await contentsOf(item)));
  }

  function contentsOf(item: Item): Promise<Contents[]> {
    return doOnce(allContents, item, async () => {
      const pieces = await Promise.all(
        item.pieces.map(async (piece): Promise<Contents[]> => {
          if (piece.type === "words") return [piece];

          const { name, ownLine, wantsAnswer, item } = piece;
          if (item.contents.type !== "words") {
            return [words(name && `${name}:`), item.contents];
          }
          if (isWebPage(item)) {
            const page = [words(hideTag(item.contents.words.trim()))];
            return putInTag("web-page", item, ownLine, page);
          }
          const contents = wantsAnswer ? [words(await answerTo(item))] : await contentsOf(item);
          if (!ownLine) return contents;
          return putInTag(wantsAnswer ? "answer" : "document", item, ownLine, contents);
        }),
      );
      return trim(joinWords(pieces.flat()));
    });
  }
}

/** The tags tell Claude where each thing starts, ends and came from. */
function putInTag(tag: string, item: Item, ownLine: boolean, contents: Contents[]): Contents[] {
  const newLine = ownLine ? "\n" : "";
  const from = JSON.stringify(nameOf(item));
  return [
    words(`<${tag} from=${from}>${newLine}`),
    ...contents,
    words(`${newLine}</${tag}>`),
  ];
}

/** Stops a web page from pretending that it has ended. */
function hideTag(page: string): string {
  return page.replaceAll(/web-page/gi, "web page");
}

function words(words: string): Contents {
  return { type: "words", words };
}

function joinWords(contents: Contents[]): Contents[] {
  const joined: Contents[] = [];
  for (const next of contents) {
    const last = joined.at(-1);
    if (next.type === "words" && last?.type === "words") {
      joined[joined.length - 1] = words(last.words + next.words);
    } else {
      joined.push(next);
    }
  }
  return joined;
}

/** Removes empty space from the very start and the very end. */
function trim(contents: Contents[]): Contents[] {
  const trimmed = [...contents];
  const first = trimmed.at(0);
  if (first?.type === "words") trimmed[0] = words(first.words.trimStart());
  const last = trimmed.at(-1);
  if (last?.type === "words") trimmed[trimmed.length - 1] = words(last.words.trimEnd());
  return trimmed;
}

function fingerprintOf(setup: string, contents: Contents[]): string {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([setup, contents]))
    .digest("hex");
}

function doOnce<Key, Result>(
  results: Map<Key, Promise<Result>>,
  key: Key,
  work: () => Promise<Result>,
): Promise<Result> {
  let result = results.get(key);
  if (!result) {
    result = work();
    results.set(key, result);
  }
  return result;
}
