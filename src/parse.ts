// Parses a document into its text and the things it includes. An include is
// written the way Markdown adds a picture: ![name](address).

export type Text = { type: "text"; text: string };

export type Include = {
  type: "include";
  /** What's between the square brackets. */
  name: string;
  /** What's between the round brackets: a file or web page. */
  address: string;
  /** True if it's on a line of its own, and not part of a sentence. */
  ownLine: boolean;
};

export type Token = Text | Include;

/** The most letters that ![name](address) can have. Without a limit, a document
 * with thousands of unfinished ones would take minutes to look through. */
const longestInclude = 2000;

export function parse(document: string): Token[] {
  const text = document.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const tokens: Token[] = [];
  let textStart = 0;
  let at = 0;

  while (at < text.length) {
    const codeBlockEnd = isLineStart(text, at) ? findCodeBlockEnd(text, at) : undefined;
    if (codeBlockEnd !== undefined) {
      at = codeBlockEnd;
    } else if (text.startsWith("<!--", at)) {
      addText(at);
      at = findAfter(text, "-->", at + 4) ?? text.length;
      textStart = at;
    } else if (text[at] === "\\") {
      at += 2; // the next character is meant to be shown, not to do anything
    } else if (text[at] === "`") {
      at = findCodeEnd(text, at);
    } else {
      const found = text.startsWith("![", at)
        ? parseInclude(text.slice(at, at + longestInclude))
        : undefined;
      if (found) {
        addText(at);
        const end = at + found.length;
        const ownLine = isAloneOnLine(text, at, end);
        tokens.push({ type: "include", name: found.name, address: found.address, ownLine });
        at = end;
        textStart = at;
      } else {
        at += 1;
      }
    }
  }
  addText(text.length);
  return tokens;

  function addText(end: number) {
    if (end > textStart) {
      tokens.push({ type: "text", text: text.slice(textStart, end) });
    }
  }
}

// ---

/** Reads ![name](address) or ![name](address "title"), if the text starts with one. */
function parseInclude(text: string) {
  const nameStart = "![".length;
  const nameEnd = findNameEnd(text, nameStart);
  if (nameEnd === undefined || text[nameEnd + 1] !== "(") return undefined;

  const address = parseAddress(text, skipSpace(text, nameEnd + 2));
  if (!address) return undefined;

  const end = skipSpace(text, skipTitle(text, address.end));
  if (text[end] !== ")") return undefined;
  return { name: text.slice(nameStart, nameEnd), address: address.address, length: end + 1 };
}

/** The "]" that closes a name. A name can have more brackets inside it. */
function findNameEnd(text: string, start: number): number | undefined {
  let depth = 0;
  for (let at = start; at < text.length; at++) {
    if (text[at] === "\\") at += 1;
    else if (text.startsWith("\n\n", at)) return undefined;
    else if (text[at] === "[") depth += 1;
    else if (text[at] === "]") {
      if (depth === 0) return at;
      depth -= 1;
    }
  }
  return undefined;
}

/** An address is either <in these> and can have spaces, or it ends at a space. */
function parseAddress(text: string, start: number) {
  if (text[start] === "<") {
    const end = text.indexOf(">", start);
    const address = text.slice(start + 1, end);
    if (end === -1 || address === "" || address.includes("\n")) return undefined;
    return { address, end: end + 1 };
  }

  let depth = 0;
  let at = start;
  for (; at < text.length && !isSpace(text[at]); at++) {
    if (text[at] === "(") depth += 1;
    if (text[at] === ")") {
      if (depth === 0) break;
      depth -= 1;
    }
  }
  return at > start ? { address: text.slice(start, at), end: at } : undefined;
}

/** Markdown allows a "title" after the address. It isn't used for anything. */
function skipTitle(text: string, start: number): number {
  const at = skipSpace(text, start);
  const quote = text[at];
  if (at === start || (quote !== '"' && quote !== "'")) return start;
  return findAfter(text, quote, at + 1) ?? start;
}

// ---

/** Where `code` ends. Without a matching end, only the first marks are skipped. */
function findCodeEnd(text: string, start: number): number {
  const marks = countSame(text, start);
  for (let at = start + marks; at < text.length; at++) {
    if (text.startsWith("\n\n", at)) break;
    if (text[at] !== "`") continue;
    const more = countSame(text, at);
    if (more === marks) return at + marks;
    at += more - 1;
  }
  return start + marks;
}

/** Where a block of code between ``` or ~~~ lines ends, if one starts here. */
function findCodeBlockEnd(text: string, start: number): number | undefined {
  // A block can be inside a list or a quote, so skip what those start with.
  const fence = skipAny(text, start, " \t>*+-.0123456789");
  const mark = text[fence];
  if (mark !== "`" && mark !== "~") return undefined;
  const marks = countSame(text, fence);
  if (marks < 3) return undefined;

  let lineEnd = findLineEnd(text, fence);
  if (mark === "`" && text.slice(fence + marks, lineEnd).includes("`")) return undefined;

  while (lineEnd < text.length) {
    const at = skipAny(text, lineEnd + 1, " \t>");
    lineEnd = findLineEnd(text, lineEnd + 1);
    const isEnd =
      text[at] === mark &&
      countSame(text, at) >= marks &&
      text.slice(at + countSame(text, at), lineEnd).trim() === "";
    if (isEnd) return lineEnd;
  }
  return text.length;
}

// ---

function isLineStart(text: string, at: number): boolean {
  return at === 0 || text[at - 1] === "\n";
}

function isAloneOnLine(text: string, start: number, end: number): boolean {
  const lineStart = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  const before = text.slice(lineStart, start);
  const after = text.slice(end, findLineEnd(text, end));
  return before.trim() === "" && after.trim() === "";
}

function findLineEnd(text: string, start: number): number {
  const at = text.indexOf("\n", start);
  return at === -1 ? text.length : at;
}

function findAfter(text: string, wanted: string, start: number): number | undefined {
  const at = text.indexOf(wanted, start);
  return at === -1 ? undefined : at + wanted.length;
}

/** How many times the character here is repeated. */
function countSame(text: string, start: number): number {
  let at = start;
  while (at < text.length && text[at] === text[start]) at += 1;
  return at - start;
}

function skipAny(text: string, start: number, characters: string): number {
  let at = start;
  while (at < text.length && characters.includes(text[at]!)) at += 1;
  return at;
}

function skipSpace(text: string, start: number): number {
  return skipAny(text, start, " \t\n");
}

function isSpace(character: string | undefined): boolean {
  return character === " " || character === "\t" || character === "\n";
}
