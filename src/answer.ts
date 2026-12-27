// Works out the answer to a document. Each answer is cached under a hash of
// everything Claude was sent. If the same thing would be sent again, the
// cached answer is used, and Claude isn't asked.

import { hash, type Cache } from "./cache.ts";
import { includesIn, isWebPage, nameOf, type Contents, type Item } from "./load.ts";

export type Question = {
  /** The document, with everything it puts inside itself. */
  contents: Contents[];
  /** The last answer, if the document is the same but something inside it changed. */
  lastAnswer?: string;
};

export type AskClaude = (
  question: Question,
  onText?: (text: string) => void,
) => Promise<string>;

export type Options = {
  askClaude: AskClaude;
  cache: Cache;
  /** The model and the instructions. A change to either leads to new answers. */
  setup: string;
  /** Ask again, even if there's a saved answer. */
  askAgain?: boolean;
  /** Called with each bit of the final answer, as Claude writes it. */
  onText?: (text: string) => void;
};

export function answerDocument(document: Item, options: Options): Promise<string> {
  const { askClaude, cache, setup, askAgain, onText } = options;

  const { answerTo } = createEvaluator(async (item, contents) => {
    const key = cacheKey(setup, contents);
    const ownText = JSON.stringify([item.address, item.contents]);

    if (!askAgain) {
      const saved = cache.get(key);
      if (saved !== undefined) return saved;
    }

    const lastAnswer = askAgain ? undefined : cache.getLast(ownText);
    const answer = await askClaude(
      { contents, lastAnswer },
      item === document ? onText : undefined,
    );
    cache.set(key, ownText, answer.trim());
    return answer.trim();
  });
  return answerTo(document);
}

export type State = "saved" | "will ask Claude" | "waits for another answer";

/** Finds out what Claude would be asked, without asking. */
export async function planAnswers(
  document: Item,
  { cache, setup }: Pick<Options, "cache" | "setup">,
): Promise<{ states: Map<Item, State>; contents: Contents[] }> {
  const states = new Map<Item, State>();

  const { answerTo, contentsOf } = createEvaluator(async (item, contents) => {
    const saved = cache.get(cacheKey(setup, contents));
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
  return includesIn(item).flatMap((include) => {
    if (include.wantsAnswer) return [include.item];
    if (seen.has(include.item)) return [];
    seen.add(include.item);
    return answersNeededBy(include.item, seen);
  });
}

// ---

/**
 * An answer needs the contents of a document, and contents can need the answers
 * to other documents. This connects the two, and does each only once.
 */
function createEvaluator(answer: (item: Item, contents: Contents[]) => Promise<string>) {
  const answers = new Map<Item, Promise<string>>();
  const allContents = new Map<Item, Promise<Contents[]>>();
  return { answerTo, contentsOf };

  function answerTo(item: Item): Promise<string> {
    return doOnce(answers, item, async () => answer(item, await contentsOf(item)));
  }

  function contentsOf(item: Item): Promise<Contents[]> {
    return doOnce(allContents, item, async () => {
      const tokens = await Promise.all(
        item.tokens.map(async (token): Promise<Contents[]> => {
          if (token.type === "text") return [token];

          const { name, ownLine, wantsAnswer, item } = token;
          if (item.contents.type !== "text") {
            return [text(name && `${name}:`), item.contents];
          }
          if (isWebPage(item)) {
            const page = [text(escapeTag(item.contents.text.trim()))];
            return putInTag("web-page", item, ownLine, page);
          }
          const contents = wantsAnswer ? [text(await answerTo(item))] : await contentsOf(item);
          if (!ownLine) return contents;
          return putInTag(wantsAnswer ? "answer" : "document", item, ownLine, contents);
        }),
      );
      return trim(joinText(tokens.flat()));
    });
  }
}

/** The tags tell Claude where each thing starts, ends and came from. */
function putInTag(tag: string, item: Item, ownLine: boolean, contents: Contents[]): Contents[] {
  const newLine = ownLine ? "\n" : "";
  const from = JSON.stringify(nameOf(item));
  return [
    text(`<${tag} from=${from}>${newLine}`),
    ...contents,
    text(`${newLine}</${tag}>`),
  ];
}

/** Stops a web page from pretending that it has ended. */
function escapeTag(page: string): string {
  return page.replaceAll(/web-page/gi, "web page");
}

function text(text: string): Contents {
  return { type: "text", text };
}

function joinText(contents: Contents[]): Contents[] {
  const joined: Contents[] = [];
  for (const next of contents) {
    const last = joined.at(-1);
    if (next.type === "text" && last?.type === "text") {
      joined[joined.length - 1] = text(last.text + next.text);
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
  if (first?.type === "text") trimmed[0] = text(first.text.trimStart());
  const last = trimmed.at(-1);
  if (last?.type === "text") trimmed[trimmed.length - 1] = text(last.text.trimEnd());
  return trimmed;
}

function cacheKey(setup: string, contents: Contents[]): string {
  return hash(JSON.stringify([setup, contents]));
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
