// Everything a document leads to, read before any question is asked. Answers
// and web pages are never searched for embeds, so the whole graph is known up
// front, and loops and missing files are found without spending anything.

import { parse, type Embed, type Part } from "./document.ts";

export type Resource =
  | { type: "text"; text: string }
  | { type: "image" | "pdf"; mediaType: string; data: string };

export type Read = (url: URL) => Promise<Resource>;

export type Node = {
  url: string;
  resource: Resource;
  parts: (Exclude<Part, Embed> | Reference)[];
};

export type Reference = Embed & {
  node: Node;
  /** Asks for what Claude makes of the document, not for what it says. */
  answer: boolean;
};

export async function load(root: URL, read: Read): Promise<Node> {
  const nodes = new Map<string, Node>();
  let found: Node[] = [];
  const start = nodeAt(root);

  while (found.length > 0) {
    const next = found;
    found = [];
    await Promise.all(next.map(fill));
  }
  assertNoLoops(start);
  return start;

  function nodeAt(url: URL): Node {
    let node = nodes.get(url.href);
    if (!node) {
      node = { url: url.href, resource: { type: "text", text: "" }, parts: [] };
      nodes.set(url.href, node);
      found.push(node);
    }
    return node;
  }

  async function fill(node: Node) {
    const url = new URL(node.url);
    node.resource = await read(url);
    if (node.resource.type !== "text") return;

    // Only your own documents can include things. If web pages could, they'd be
    // able to ask for your files.
    const { text } = node.resource;
    node.parts = isDocument(url)
      ? parse(text).map((part) => (part.type === "embed" ? refer(part, url) : part))
      : [{ type: "text", text }];
  }

  function refer(embed: Embed, base: URL): Reference {
    const url = new URL(embed.source, base);
    const answer = url.hash === "#answer";
    if (answer && !isDocument(url)) {
      throw new Error(`Only your own .md documents have answers, so not ${embed.source}`);
    }
    if (url.hash && !answer && isDocument(url)) {
      throw new Error(`Can't include part of a document yet: ${embed.source}`);
    }
    url.hash = "";
    return { ...embed, node: nodeAt(url), answer };
  }
}

function isDocument(url: URL): boolean {
  return url.protocol === "file:" && url.pathname.endsWith(".md");
}

function assertNoLoops(node: Node, path: Node[] = [], done = new Set<Node>()) {
  if (path.includes(node)) {
    const loop = [...path.slice(path.indexOf(node)), node].map(nameOf);
    throw new Error(`These documents include each other: ${loop.join(" -> ")}`);
  }
  if (done.has(node)) return;
  for (const { node: next } of references(node)) {
    assertNoLoops(next, [...path, node], done);
  }
  done.add(node);
}

export function references(node: Node): Reference[] {
  return node.parts.filter((part) => part.type === "embed");
}

export function nameOf(node: Node): string {
  const url = new URL(node.url);
  if (url.protocol !== "file:") return node.url;
  return decodeURIComponent(url.pathname.split("/").at(-1)!);
}
