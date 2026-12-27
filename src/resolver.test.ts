import { test, expect } from "bun:test";
import { parseMarkdown } from "./html";
import { Resolver } from "./resolver";

function resolve(files: Record<string, string>, name: string) {
  const load = async (url: URL) =>
    new Blob([files[url.pathname.slice(1)]!], { type: "text/markdown" });
  return new Resolver({ load }, async () => {}).resolve(
    { url: `file:///${name}`, body: parseMarkdown(files[name]!) },
    new AbortController().signal,
  );
}

test(`${Resolver.name} fails on circular transclusions`, async () => {
  const files = { "a.md": "![](b.md)", "b.md": "![](a.md)" };
  await expect(resolve(files, "a.md")).rejects.toThrow(
    "Circular transclusion: file:///a.md -> file:///b.md -> file:///a.md",
  );
});

test(`${Resolver.name} can transclude the same document twice`, async () => {
  const files = { "a.md": "![](b.md) ![](b.md)", "b.md": "b" };
  const { body } = await resolve(files, "a.md");
  const text = await Promise.all(
    body.map((f) => (f.type === "blob" ? f.blob.text() : "")),
  );
  expect(text.join("")).toBe("b b");
});
