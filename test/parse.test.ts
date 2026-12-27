import { expect, test } from "bun:test";
import { parse, type Token } from "../src/parse.ts";
import { tryMany, type Random } from "./random.ts";

function addressesIn(document: string): string[] {
  return parse(document).flatMap((token) =>
    token.type === "include" ? [token.address] : [],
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
  expect(parse(document)).toEqual([{ type: "text", text: document }]);
  expect(parse("")).toEqual([]);
});

test("knows if something is on its own line", () => {
  expect(parse("It is ![time](t.md) now.\n\n  ![notes](n.md) \n")).toEqual([
    { type: "text", text: "It is " },
    { type: "include", name: "time", address: "t.md", ownLine: false },
    { type: "text", text: " now.\n\n  " },
    { type: "include", name: "notes", address: "n.md", ownLine: true },
    { type: "text", text: " \n" },
  ]);
  expect(parse("![a](a.md)")).toMatchObject([{ ownLine: true }]);
  expect(parse("![a](a.md)![b](b.md)")).toMatchObject([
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
])("finds %j", (document, address) => {
  expect(addressesIn(document)).toEqual([address]);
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
  expect(addressesIn(document)).toEqual([]);
});

test("removes comments", () => {
  expect(parse("a <!-- b\n![c](c.md) --> d")).toEqual([
    { type: "text", text: "a " },
    { type: "text", text: " d" },
  ]);
});

test("treats the line endings of every computer the same", () => {
  const document = "a\n\n![b](b.md)\n```\n![c](c.md)\n```\n";
  for (const lineEnd of ["\r\n", "\r"]) {
    expect(parse(document.replaceAll("\n", lineEnd))).toEqual(parse(document));
  }
});

// ---

/** A bit of a document, with what should be found in it. */
type Bit = { document: string; tokens: Token[] };

function randomBit(random: Random): Bit {
  const address = random.pick(["a.md", "b.md#answer", "c_(1).png", "https://example.com/d?e=f"]);
  const name = random.pick(["", "name", "two words", "a [b] c", "`code`", "é 日本"]);
  const picture = `![${name}](${address})`;
  const text = (document: string): Bit => ({
    document,
    tokens: [{ type: "text", text: document }],
  });

  switch (random.below(7)) {
    case 0:
      return { document: `<!-- ${picture} -->`, tokens: [] };
    case 1:
      return text(`\`${picture}\``.replaceAll("`code`", "code"));
    case 2:
      return text(`\n\`\`\`\`md\n${picture}\n\`\`\`\n${picture}\n\`\`\`\`\n`);
    case 3:
      return text(`\\${picture}`.replaceAll("`code`", "code"));
    case 4:
      return text(random.pick(["\n\n", "\n", " and ", "**bold**", "- item\n", "[a](b.md)", "! [", "é日本🌙"]));
    default:
      return { document: picture, tokens: [{ type: "include", name, address, ownLine: false }] };
  }
}

/** Joins text that is next to each other, and forgets about whole lines. */
function simplify(tokens: Token[]): unknown[] {
  const simple: unknown[] = [];
  let text = "";
  for (const token of tokens) {
    if (token.type === "text") {
      text += token.text;
    } else {
      simple.push(text, [token.name, token.address]);
      text = "";
    }
  }
  return [...simple, text];
}

test("finds the right things in random documents", async () => {
  await tryMany(3000, (random) => {
    const bits = random.list(12, () => randomBit(random));
    const document = bits.map((bit) => bit.document).join("");
    const expected = bits.flatMap((bit) => bit.tokens);
    expect(simplify(parse(document))).toEqual(simplify(expected));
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
    const tokens = parse(document);
    const found = tokens.map((token) => (token.type === "text" ? token.text : token.address));
    expect(isPartOf(found.join(""), document)).toBe(true);

    const hasInserts = tokens.some((token) => token.type === "include");
    if (!hasInserts && !document.includes("<!--")) expect(found.join("")).toBe(document);
  });
});

test("is quick, whatever it's given", () => {
  const start = performance.now();
  for (const part of ["![", "[", "`", "``a`", "<!--", "```\n", "![a](", "![a](<", '![a](b "', "\\", "(", "\n"]) {
    parse(part.repeat(50_000));
  }
  expect(performance.now() - start).toBeLessThan(5000);
}, 20_000);
