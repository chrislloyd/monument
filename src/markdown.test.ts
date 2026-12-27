import { test, expect } from "bun:test";
import { parseMarkdown } from "./html";
import { contentFromDocument } from "./model";
import { partsFromMarkdown } from "./markdown";

const rich = `# Title with \`code\`

Use **bold**, *italics*, a [link](https://example.com) and \`inline\`.

- milk
  - oat
1. first

> quoted

| a | b |
|---|---|
| 1 | 2 |

\`\`\`js
let x = "![not](an-embed.md)";
\`\`\`
`;

test(`${partsFromMarkdown.name} keeps Markdown as written`, () => {
  expect(partsFromMarkdown(rich)).toEqual([{ type: "text", text: rich }]);
});

test(`${partsFromMarkdown.name} keeps the text around every embed`, () => {
  const md = `**a** ![one](one.md) b\r\n\r\n- c\n  - ![two](two.png) d\n\n| ![three](three.md) | e |\n|---|---|\n`;
  const parts = partsFromMarkdown(md);
  expect(parts.filter((p) => p.type === "embed").map((p) => p.url)).toEqual([
    "one.md",
    "two.png",
    "three.md",
  ]);
  const text = parts.map((p) => (p.type === "text" ? p.text : "@")).join("");
  expect(text).toBe(
    "**a** @ b\n\n- c\n  - @ d\n\n| @ | e |\n|---|---|\n",
  );
});

test(`${partsFromMarkdown.name} ignores embeds shown as code`, () => {
  const md =
    "- item\n\n  ```\n  ![x](x.md)\n  ```\n\n`![x](x.md)` then ![x](x.md) end";
  const parts = partsFromMarkdown(md);
  expect(parts.map((p) => p.type)).toEqual(["text", "embed", "text"]);
  expect(parts[2]).toEqual({ type: "text", text: " end" });
});

test(`${parseMarkdown.name} drops comments and finds HTML embeds`, () => {
  const doc = parseMarkdown(
    `a <!-- secret --> b\n\n<iframe src="c.md" title="c"></iframe>\n\n<img src="d.png" alt="d">\n`,
  );
  expect(JSON.stringify(doc)).not.toContain("secret");
  expect(doc.filter((f) => f.type !== "text")).toEqual([
    { type: "transclusion", url: "c.md", description: "c" },
    { type: "image", url: "d.png", description: "d" },
  ]);
});

// ---

test(`${contentFromDocument.name} sends images and no blank text`, async () => {
  const text = (s: string) => ({ type: "blob" as const, blob: new Blob([s], { type: "text/plain;charset=utf-8" }) });
  const png = { type: "blob" as const, blob: new Blob(["png"], { type: "image/png" }), description: "garden" };
  expect(await contentFromDocument({ body: [text("\n\n"), png, text("\n"), png, text(" "), text("hi")] })).toEqual([
    { type: "text", text: "garden:" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "cG5n" } },
    { type: "text", text: "garden:" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "cG5n" } },
    { type: "text", text: "hi" },
  ]);
});
