import { expect, test } from "bun:test";
import { parse } from "../src/document.ts";

const sources = (markdown: string) =>
  parse(markdown).flatMap((part) => (part.type === "embed" ? [part.source] : []));

test("keeps everything but embeds and comments as written", () => {
  const text = "# `a`\n\n**b** [c](d)\n\n- e\n  - f\n\n| g |\n|---|\n\n```js\n![no](no.md)\n```\n";
  expect(parse(text)).toEqual([{ type: "text", text }]);
  expect(parse("a <!-- b\n![no](no.md) --> c")).toEqual([
    { type: "text", text: "a " },
    { type: "text", text: " c" },
  ]);
});

test("tells embeds in a sentence from embeds on their own line", () => {
  expect(parse("It is ![time](t.md) now.\n\n  ![notes](n.md)\n")).toMatchObject([
    { text: "It is " },
    { source: "t.md", label: "time", block: false },
    { text: " now.\n\n  " },
    { source: "n.md", label: "notes", block: true },
    { text: "\n" },
  ]);
});

test("finds embeds however they're written", () => {
  expect(sources('![](a_(b).png) ![x](<my file.md> "title") ![a [b] c](d.md)')).toEqual([
    "a_(b).png",
    "my file.md",
    "d.md",
  ]);
});

test("ignores embeds that are only shown", () => {
  expect(sources("`![](no)` \\![](no) ``a ` ![](no)`` ![](yes)")).toEqual(["yes"]);
  expect(sources("- a\n  ~~~\n  ![](no)\n  ~~~\n- ![](yes)")).toEqual(["yes"]);
  expect(sources("> ```\n> ![](no)\n> ```\n![](yes)")).toEqual(["yes"]);
  expect(sources("one ` tick\n\n![](yes) ` two")).toEqual(["yes"]);
});
