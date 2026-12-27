import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchContents } from "../src/fetch.ts";

let folder: string;
beforeAll(async () => void (folder = await mkdtemp(join(tmpdir(), "monument-"))));
afterAll(() => rm(folder, { recursive: true }));

async function readFile(name: string, data: string | Uint8Array) {
  await Bun.write(join(folder, name), data);
  return await fetchContents(pathToFileURL(join(folder, name)));
}

test("fetches text, whatever the file is called", async () => {
  const expected = { type: "text" as const, text: "é, 日本, 🌙" };
  for (const name of ["a.md", "a.csv", "a.json", "a.odd", "no ending", "50% #1?.md"]) {
    expect(await readFile(name, expected.text)).toEqual(expected);
  }
  expect(await readFile("empty.md", "")).toEqual({ type: "text", text: "" });
});

test("fetches pictures and PDFs", async () => {
  const data = new Uint8Array([0, 1, 254, 255]);
  const same = { data: "AAH+/w==" };
  expect(await readFile("a.png", data)).toEqual({ type: "picture", format: "image/png", ...same });
  expect(await readFile("a.JPG", data)).toMatchObject({ type: "picture", format: "image/jpeg" });
  expect(await readFile("a.pdf", data)).toEqual({ type: "pdf", format: "application/pdf", ...same });
});

test("says what's wrong with a file", async () => {
  await expect(readFile("a.zip", new Uint8Array([80, 75, 0]))).rejects.toThrow("can't read this kind of file");
  await expect(readFile("old.txt", new Uint8Array([233, 116]))).rejects.toThrow("can't read this kind of file");
  await expect(fetchContents(pathToFileURL(join(folder, "not here.md")))).rejects.toThrow("not here.md");
  await expect(fetchContents(new URL("mailto:a@example.com"))).rejects.toThrow("Can't open this");
});

test("fetches web pages, without the parts people never see", async () => {
  using server = Bun.serve({
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname !== "/") return new Response("", { status: 404 });
      const page = "<h1>Hi</h1><!-- no --><script>no()</script><style>no{}</style><p>there</p>";
      return new Response(page, { headers: { "content-type": "text/html" } });
    },
  });
  expect(await fetchContents(server.url)).toEqual({ type: "text", text: "<h1>Hi</h1><p>there</p>" });
  await expect(fetchContents(new URL("/gone", server.url))).rejects.toThrow("(error 404)");
  const { url } = server;
  server.stop(true);
  await expect(fetchContents(url)).rejects.toThrow("Can't open this web page");
});
