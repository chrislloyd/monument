import { marked, type Token, type Tokens } from "marked";

const imageExtensions = [
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".svg",
  ".webp",
  ".avif",
  ".bmp",
  ".tiff",
];

export function isImageUrl(href: string): boolean {
  const path = href.split(/[?#]/)[0]!.toLowerCase();
  return imageExtensions.some((ext) => path.endsWith(ext));
}

// ---

export type MarkdownPart =
  | { type: "text"; text: string }
  | { type: "embed"; url: string; description?: string }
  | { type: "html"; html: string };

/**
 * Splits Markdown at its embeds (`![]()`) and embedded HTML. Everything else is
 * returned exactly as it was written, because the model reads Markdown and
 * syntax like links, lists and code carries meaning.
 */
export function partsFromMarkdown(content: string): MarkdownPart[] {
  // marked normalizes these before tokenizing, so `raw` only matches the
  // source if we do the same.
  const source = content.replace(/\r\n|\r/g, "\n");
  const parts: MarkdownPart[] = [];
  let start = 0; // of the text that hasn't been emitted yet
  let cursor = 0; // of the search for the next token

  function split(at: number, length: number, part?: MarkdownPart) {
    if (at > start) parts.push({ type: "text", text: source.slice(start, at) });
    if (part) parts.push(part);
    start = cursor = at + length;
  }

  for (const token of leaves(marked.lexer(source))) {
    // `raw` loses its indentation inside lists and quotes, so code is stepped
    // over line by line. Otherwise, an embed that is only shown as code could
    // be mistaken for a real one.
    if (token.type === "code" || token.type === "codespan") {
      for (const line of token.raw.split("\n")) {
        const at = source.indexOf(line, cursor);
        if (at !== -1) cursor = at + line.length;
      }
      continue;
    }

    const at = source.indexOf(token.raw, cursor);
    if (at === -1) continue;

    if (token.type === "image") {
      const { href, text } = token as Tokens.Image;
      split(at, token.raw.length, {
        type: "embed",
        url: href,
        description: text || undefined,
      });
    } else if (token.type === "html") {
      if (/<(iframe|img)\b/i.test(token.raw)) {
        split(at, token.raw.length, { type: "html", html: token.raw });
      } else if (/^\s*(<!--|<\/iframe)/i.test(token.raw)) {
        split(at, token.raw.length);
      } else {
        cursor = at + token.raw.length;
      }
    } else {
      cursor = at + token.raw.length;
    }
  }

  split(source.length, 0);
  return parts;
}

/** Tokens without children, in the order they appear in the source. */
function* leaves(tokens: Token[]): Generator<Token> {
  for (const token of tokens) {
    if (token.type === "image") {
      yield token;
    } else if (token.type === "table") {
      const { header, rows } = token as Tokens.Table;
      for (const cell of [header, ...rows].flat()) yield* leaves(cell.tokens);
    } else if (token.type === "list") {
      for (const item of (token as Tokens.List).items) {
        yield* leaves(item.tokens);
      }
    } else if ("tokens" in token && token.tokens?.length) {
      yield* leaves(token.tokens);
    } else if (token.type !== "space" && token.type !== "def") {
      yield token;
    }
  }
}
