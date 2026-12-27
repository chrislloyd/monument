import { expect, test } from "bun:test";
import { evaluate, plan, type Question } from "../src/evaluate.ts";
import { load, nameOf, type Resource } from "../src/graph.ts";
import { SqliteMemory } from "../src/memory.ts";

type Reply = (text: string, question: Question) => string;

function notebook(files: Record<string, string | Resource>, reply: Reply = (text) => `(${text})`) {
  const memory = new SqliteMemory();
  const asked: string[] = [];
  const read = async (url: URL): Promise<Resource> => {
    const file = files[url.protocol === "file:" ? url.pathname.slice(1) : url.href];
    if (file === undefined) throw new Error(`missing ${url}`);
    return typeof file === "string" ? { type: "text", text: file } : file;
  };
  const open = (name: string) => load(new URL(`file:///${name}`), read);

  return {
    files,
    asked,
    async answer(name: string, options: { salt?: string; fresh?: boolean } = {}) {
      asked.length = 0;
      return evaluate(await open(name), {
        memory,
        salt: "",
        ...options,
        async ask(question) {
          const text = question.content
            .map((piece) => (piece.type === "text" ? piece.text : `[${piece.type}]`))
            .join("");
          asked.push(text);
          await Bun.sleep(0);
          return reply(text, question);
        },
      });
    },
    async plan(name: string) {
      const { statuses } = await plan(await open(name), { memory, salt: "" });
      return Object.fromEntries([...statuses].map(([node, status]) => [nameOf(node), status]));
    },
  };
}

test("includes what a document says, or what it comes to", async () => {
  const { answer } = notebook({
    "a.md": "1 ![](b.md) 2 ![](b.md#answer) 3",
    "b.md": "bee\n",
  });
  expect(await answer("a.md")).toBe("(1 bee 2 (bee) 3)");
});

test("marks where things start and end, and which come from the web", async () => {
  const { answer } = notebook({
    "a.md": "![](b.md)\n\n![](b.md#answer)\n\nIt is ![](https://x.test/time).",
    "b.md": "bee",
    "https://x.test/time": "noon ![](file:///secret.md)",
    "secret.md": "secret",
  });
  expect(await answer("a.md")).toBe(
    '(<document from="b.md">\nbee\n</document>\n\n<answer from="b.md">\n(bee)\n</answer>\n\n' +
      'It is <web-page from="https://x.test/time">noon ![](file:///secret.md)</web-page>.)',
  );
});

test("never includes what an answer asks for", async () => {
  const files = { "a.md": "![](b.md#answer)!", "b.md": "b", "secret.md": "secret" };
  const { answer } = notebook(files, (text) => (text === "b" ? "![](secret.md)" : text));
  expect(await answer("a.md")).toBe("![](secret.md)!");
});

test("only asks what changed", async () => {
  const { files, asked, answer, plan } = notebook({
    "a.md": "![](b.md#answer) ![](c.md#answer)",
    "b.md": "b",
    "c.md": "c",
  });
  const first = await answer("a.md");
  expect(asked).toHaveLength(3);
  expect(await answer("a.md")).toBe(first);
  expect(asked).toEqual([]);

  files["b.md"] = "b2";
  expect(await plan("a.md")).toEqual({
    "a.md": "depends on an answer",
    "b.md": "would ask",
    "c.md": "remembered",
  });
  await answer("a.md");
  expect(asked).toEqual(["b2", "(b2) (c)"]);

  // Undoing a change costs nothing
  files["b.md"] = "b";
  expect(await answer("a.md")).toBe(first);
  expect(asked).toEqual([]);

  await answer("a.md", { salt: "another model" });
  expect(asked).toHaveLength(3);
  await answer("a.md", { fresh: true });
  expect(asked).toHaveLength(3);
});

test("stops asking where an answer still holds", async () => {
  const { files, asked, answer } = notebook(
    { "a.md": "a ![](b.md#answer)", "b.md": "Warm or cold? ![](t.md)", "t.md": "19c" },
    (text, { previous }) => (text.startsWith("Warm") ? (previous ?? `warm, ${text}`) : text),
  );
  const first = await answer("a.md");
  files["t.md"] = "20c";
  expect(await answer("a.md")).toBe(first);
  expect(asked).toEqual(["Warm or cold? 20c"]);

  // The last answer is no guide to a different question
  files["b.md"] = "Warm or hot? ![](t.md)";
  expect(await answer("a.md")).toContain("hot");
});

test("asks once for an answer that's used twice", async () => {
  const { asked, answer } = notebook({
    "a.md": "![](b.md#answer) ![](c.md) ![](b.md#answer)",
    "b.md": "b",
    "c.md": "c ![](b.md#answer)",
  });
  expect(await answer("a.md")).toBe("((b) c (b) (b))");
  expect(asked).toHaveLength(2);
});

test("finds problems before asking anything", async () => {
  const { asked, answer } = notebook({
    "loop.md": "![](ok.md#answer) ![](x.md)",
    "x.md": "![](y.md#answer)",
    "y.md": "![](x.md)",
    "ok.md": "ok",
    "self.md": "![](self.md#answer)",
    "gone.md": "![](ok.md#answer) ![](nothing.md)",
    "part.md": "![](ok.md#heading)",
    "web.md": "![](https://x.test/a.md#answer)",
  });
  expect(answer("loop.md")).rejects.toThrow("x.md -> y.md -> x.md");
  expect(answer("self.md")).rejects.toThrow("self.md -> self.md");
  expect(answer("gone.md")).rejects.toThrow("missing");
  expect(answer("part.md")).rejects.toThrow("part of a document");
  expect(answer("web.md")).rejects.toThrow("Only your own");
  await Bun.sleep(5);
  expect(asked).toEqual([]);
});

test("a changed picture is a changed question", async () => {
  const picture = (data: string): Resource => ({ type: "image", mediaType: "image/png", data });
  const { files, asked, answer } = notebook({ "a.md": "![garden](g.png)", "g.png": picture("1") });
  expect(await answer("a.md")).toBe("(garden:[image])");
  files["g.png"] = picture("2");
  await answer("a.md");
  expect(asked).toHaveLength(1);
});
