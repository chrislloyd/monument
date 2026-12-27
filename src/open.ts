// Opens a document and everything inside it, before Claude is asked anything.
// That way, missing files and documents that need each other are found first,
// and cost nothing.

import { splitDocument, type Insert, type Words } from "./split.ts";

/** What was found in a file or on a web page. */
export type Contents =
  | { type: "words"; words: string }
  | { type: "picture" | "pdf"; format: string; data: string };

/** Something that has been opened: a document, a picture, a web page and so on. */
export type Item = {
  address: string;
  contents: Contents;
  pieces: (Words | OpenedInsert)[];
};

export type OpenedInsert = Insert & {
  item: Item;
  /** True for Claude's answer to the document, false for its own words. */
  wantsAnswer: boolean;
};

export type Read = (address: URL) => Promise<Contents>;

export async function openDocument(address: URL, read: Read): Promise<Item> {
  const items = new Map<string, Item>();
  let unopened: Item[] = [];
  const document = findItem(address);

  // Opening an item can lead to more items, so go on until there are none left.
  while (unopened.length > 0) {
    const items = unopened;
    unopened = [];
    await Promise.all(items.map(open));
  }

  checkForCircles(document);
  return document;

  function findItem(address: URL): Item {
    let item = items.get(address.href);
    if (!item) {
      item = { address: address.href, contents: { type: "words", words: "" }, pieces: [] };
      items.set(address.href, item);
      unopened.push(item);
    }
    return item;
  }

  async function open(item: Item) {
    const address = new URL(item.address);
    item.contents = await read(address);
    if (item.contents.type !== "words") return;

    // Only documents on your computer can put things inside themselves. If web
    // pages could, they'd be able to open your files.
    const { words } = item.contents;
    if (isYourDocument(address)) {
      item.pieces = splitDocument(words).map((piece) =>
        piece.type === "insert" ? openInsert(piece, address) : piece,
      );
    } else {
      item.pieces = [{ type: "words", words }];
    }
  }

  function openInsert(insert: Insert, from: URL): OpenedInsert {
    const address = URL.parse(insert.place, from);
    if (!address) throw new Error(`This isn't a place that can be opened: ${insert.place}`);

    const wantsAnswer = address.hash === "#answer";
    if (wantsAnswer && !isYourDocument(address)) {
      throw new Error(
        `Claude can only answer .md documents on your computer, and ${insert.place} isn't one.`,
      );
    }
    if (address.hash && !wantsAnswer && isYourDocument(address)) {
      throw new Error(
        `You can't use just part of a document yet. Remove everything from the # in ${insert.place}`,
      );
    }
    address.hash = "";
    return { ...insert, item: findItem(address), wantsAnswer };
  }
}

function isYourDocument(address: URL): boolean {
  return address.protocol === "file:" && address.pathname.endsWith(".md");
}

/** Documents that need each other can't be answered, as neither can go first. */
function checkForCircles(item: Item, path: Item[] = [], checked = new Set<Item>()) {
  if (path.includes(item)) {
    const circle = [...path.slice(path.indexOf(item)), item].map(nameOf);
    throw new Error(
      `These documents need each other, so none of them can go first: ${circle.join(" needs ")}`,
    );
  }
  if (checked.has(item)) return;
  for (const insert of insertsIn(item)) {
    checkForCircles(insert.item, [...path, item], checked);
  }
  checked.add(item);
}

export function insertsIn(item: Item): OpenedInsert[] {
  return item.pieces.filter((piece) => piece.type === "insert");
}

/** The name of a file, or the whole address of a web page. */
export function nameOf(item: Item): string {
  if (isWebPage(item)) return item.address;
  return decodeURIComponent(item.address.split("/").at(-1)!);
}

export function isWebPage(item: Item): boolean {
  return !item.address.startsWith("file:");
}
