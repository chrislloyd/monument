import { expect, test } from "bun:test";
import { splitDocument, type Piece } from "../src/split.ts";
import { tryMany, type Random } from "./random.ts";

function placesIn(document: string): string[] {
  return splitDocument(document).flatMap((piece) =>
    piece.type === "insert" ? [piece.place] : [],
  );
}

test("leaves everything else exactly as it is", () => {
  const document = `# A \`title\`

**Bold**, *italic* and a [link](https://example.com).

- milk
  - oat

| a | b |
|---|---|
| 1 | 2 |

\`\`\`js
![not this](no.md)
\`\`\`
`;
  expect(splitDocument(document)).toEqual([{ type: "words", words: document }]);
  expect(splitDocument("")).toEqual([]);
});

test("knows if something is on its own line", () => {
  expect(splitDocument("It is ![time](t.md) now.\n\n  ![notes](n.md) \n")).toEqual([
    { type: "words", words: "It is " },
    { type: "insert", name: "time", place: "t.md", ownLine: false },
    { type: "words", words: " now.\n\n  " },
    { type: "insert", name: "notes", place: "n.md", ownLine: true },
    { type: "words", words: " \n" },
  ]);
  expect(splitDocument("![a](a.md)")).toMatchObject([{ ownLine: true }]);
  expect(splitDocument("![a](a.md)![b](b.md)")).toMatchObject([
    { ownLine: false },
    { ownLine: false },
  ]);
});

test.each([
  ["![](a.md)", "a.md"],
  ["![a](a.md#answer)", "a.md#answer"],
  ["![a]( a.md )", "a.md"],
  ["![a](a_(1).png)", "a_(1).png"],
  ["![a](<my notes.md>)", "my notes.md"],
  ['![a](a.md "title")', "a.md"],
  ["![a](a.md 'title (1)')", "a.md"],
  ["![a [b] c](a.md)", "a.md"],
  ["![a \\] b](a.md)", "a.md"],
  ["![two\nlines](a.md)", "a.md"],
  ["\\\\![a](a.md)", "a.md"],
  ["> - ![a](a.md)", "a.md"],
  ["`one mark ![a](a.md)", "a.md"],
  ["`a\n\n![a](a.md) b`", "a.md"],
  ["``\n![a](a.md)", "a.md"],
  ["``` not a block ``` ![a](a.md)", "a.md"],
])("finds %j", (document, place) => {
  expect(placesIn(document)).toEqual([place]);
});

test.each([
  "[a](a.md)",
  "![a]",
  "![a](",
  "![a]()",
  "![a](<>)",
  "![a](a.md",
  "![a](a b.md)",
  "![a](<a\nb.md>)",
  "![a] (a.md)",
  "![a\n\nb](a.md)",
  "\\![a](a.md)",
  "`![a](a.md)`",
  "`` ` ![a](a.md) ``",
  "` `` ![a](a.md) `",
  "<!-- ![a](a.md) -->",
  "<!-- ![a](a.md)",
  "```\n![a](a.md)\n```",
  "```\n![a](a.md)",
  "~~~\n```\n![a](a.md)\n~~~",
  "````\n```\n![a](a.md)\n````",
  "- list\n  ```\n  ![a](a.md)\n  ```",
  "1. ```\n   ![a](a.md)\n   ```",
  "> ```\n> ![a](a.md)\n> ```",
  "- ```\n\n  ![a](a.md)\n  ```",
])("finds nothing in %j", (document) => {
  expect(placesIn(document)).toEqual([]);
});

test("removes comments", () => {
  expect(splitDocument("a <!-- b\n![c](c.md) --> d")).toEqual([
    { type: "words", words: "a " },
    { type: "words", words: " d" },
  ]);
});

test("treats the line endings of every computer the same", () => {
  const document = "a\n\n![b](b.md)\n```\n![c](c.md)\n```\n";
  for (const lineEnd of ["\r\n", "\r"]) {
    expect(splitDocument(document.replaceAll("\n", lineEnd))).toEqual(splitDocument(document));
  }
});

// ---

/** A bit of a document, with what should be found in it. */
type Bit = { document: string; pieces: Piece[] };

function randomBit(random: Random): Bit {
  const place = random.pick(["a.md", "b.md#answer", "c_(1).png", "https://example.com/d?e=f"]);
  const name = random.pick(["", "name", "two words", "a [b] c", "`code`", "é 日本"]);
  const picture = `![${name}](${place})`;
  const words = (document: string): Bit => ({
    document,
    pieces: [{ type: "words", words: document }],
  });

  switch (random.below(7)) {
    case 0:
      return { document: `<!-- ${picture} -->`, pieces: [] };
    case 1:
      return words(`\`${picture}\``.replaceAll("`code`", "code"));
    case 2:
      return words(`\n\`\`\`\`md\n${picture}\n\`\`\`\n${picture}\n\`\`\`\`\n`);
    case 3:
      return words(`\\${picture}`.replaceAll("`code`", "code"));
    case 4:
      return words(random.pick(["\n\n", "\n", " and ", "**bold**", "- item\n", "[a](b.md)", "! [", "é日本🌙"]));
    default:
      return { document: picture, pieces: [{ type: "insert", name, place, ownLine: false }] };
  }
}

/** Joins words that are next to each other, and forgets about whole lines. */
function simplify(pieces: Piece[]): unknown[] {
  const simple: unknown[] = [];
  let words = "";
  for (const piece of pieces) {
    if (piece.type === "words") {
      words += piece.words;
    } else {
      simple.push(words, [piece.name, piece.place]);
      words = "";
    }
  }
  return [...simple, words];
}

test("finds the right things in random documents", async () => {
  await tryMany(3000, (random) => {
    const bits = random.list(12, () => randomBit(random));
    const document = bits.map((bit) => bit.document).join("");
    const expected = bits.flatMap((bit) => bit.pieces);
    expect(simplify(splitDocument(document))).toEqual(simplify(expected));
  });
});

/** True if the part is what's left of the whole after removing some letters. */
function isPartOf(part: string, whole: string): boolean {
  let found = 0;
  for (const letter of whole) if (letter === part[found]) found += 1;
  return found === part.length;
}

test("never makes up or loses words, even in nonsense", async () => {
  const symbols = "! [ ] ( ) < > ` ``` ~~~ \\ \" a - ![ ]( <!-- -->".split(" ").concat(" ", "\n");
  await tryMany(5000, (random) => {
    const document = random.list(40, () => random.pick(symbols)).join("");
    const pieces = splitDocument(document);
    const found = pieces.map((piece) => (piece.type === "words" ? piece.words : piece.place));
    expect(isPartOf(found.join(""), document)).toBe(true);

    const hasInserts = pieces.some((piece) => piece.type === "insert");
    if (!hasInserts && !document.includes("<!--")) expect(found.join("")).toBe(document);
  });
});

test("is quick, whatever it's given", () => {
  const start = performance.now();
  for (const part of ["![", "[", "`", "``a`", "<!--", "```\n", "![a](", "![a](<", '![a](b "', "\\", "(", "\n"]) {
    splitDocument(part.repeat(50_000));
  }
  expect(performance.now() - start).toBeLessThan(5000);
}, 20_000);
