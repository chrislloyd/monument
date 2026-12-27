// Loads a document and everything inside it, before Claude is asked anything.
// That way, missing files and documents that need each other are found first,
// and cost nothing.

import { parse, type Include, type Text } from "./parse.ts";

/** What was found in a file or on a web page. */
export type Contents =
  | { type: "text"; text: string }
  | { type: "picture" | "pdf"; format: string; data: string };

/** Something that has been loaded: a document, a picture, a web page and so on. */
export type Item = {
  address: string;
  contents: Contents;
  tokens: (Text | LoadedInclude)[];
};

export type LoadedInclude = Include & {
  item: Item;
  /** True for Claude's answer to the document, false for its own text. */
  wantsAnswer: boolean;
};

export type FetchContents = (address: URL) => Promise<Contents>;

export async function loadDocument(address: URL, fetchContents: FetchContents): Promise<Item> {
  const items = new Map<string, Item>();
  let unloaded: Item[] = [];
  const document = findItem(address);

  // Loading an item can lead to more items, so go on until there are none left.
  while (unloaded.length > 0) {
    const items = unloaded;
    unloaded = [];
    await Promise.all(items.map(load));
  }

  checkForCycles(document);
  return document;

  function findItem(address: URL): Item {
    let item = items.get(address.href);
    if (!item) {
      item = { address: address.href, contents: { type: "text", text: "" }, tokens: [] };
      items.set(address.href, item);
      unloaded.push(item);
    }
    return item;
  }

  async function load(item: Item) {
    const address = new URL(item.address);
    item.contents = await fetchContents(address);
    if (item.contents.type !== "text") return;

    // Only documents on your computer can put things inside themselves. If web
    // pages could, they'd be able to open your files.
    const { text } = item.contents;
    if (isYourDocument(address)) {
      item.tokens = parse(text).map((token) =>
        token.type === "include" ? loadInclude(token, address) : token,
      );
    } else {
      item.tokens = [{ type: "text", text }];
    }
  }

  function loadInclude(include: Include, from: URL): LoadedInclude {
    const address = URL.parse(include.address, from);
    if (!address) throw new Error(`This isn't a place that can be opened: ${include.address}`);

    const wantsAnswer = address.hash === "#answer";
    if (wantsAnswer && !isYourDocument(address)) {
      throw new Error(
        `Claude can only answer .md documents on your computer, and ${include.address} isn't one.`,
      );
    }
    if (address.hash && !wantsAnswer && isYourDocument(address)) {
      throw new Error(
        `You can't use just part of a document yet. Remove everything from the # in ${include.address}`,
      );
    }
    address.hash = "";
    return { ...include, item: findItem(address), wantsAnswer };
  }
}

function isYourDocument(address: URL): boolean {
  return address.protocol === "file:" && address.pathname.endsWith(".md");
}

/** Documents that need each other can't be answered, as neither can go first. */
function checkForCycles(item: Item, path: Item[] = [], checked = new Set<Item>()) {
  if (path.includes(item)) {
    const cycle = [...path.slice(path.indexOf(item)), item].map(nameOf);
    throw new Error(
      `These documents need each other, so none of them can go first: ${cycle.join(" needs ")}`,
    );
  }
  if (checked.has(item)) return;
  for (const include of includesIn(item)) {
    checkForCycles(include.item, [...path, item], checked);
  }
  checked.add(item);
}

export function includesIn(item: Item): LoadedInclude[] {
  return item.tokens.filter((token) => token.type === "include");
}

/** The name of a file, or the whole address of a web page. */
export function nameOf(item: Item): string {
  if (isWebPage(item)) return item.address;
  return decodeURIComponent(item.address.split("/").at(-1)!);
}

export function isWebPage(item: Item): boolean {
  return !item.address.startsWith("file:");
}
