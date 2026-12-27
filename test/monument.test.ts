// Runs the real command, with a pretend Claude in place of the real one.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const command = resolve(import.meta.dir, "../src/monument.ts");

type Request = { model: string; messages: { content: any[] }[] };

let folder: string;
let claude: ReturnType<typeof startClaude>;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "monument-"));
  claude = startClaude();
});
afterEach(async () => {
  claude.server.stop(true);
  await rm(folder, { recursive: true });
});

/** Answers "answer 1", "answer 2" and so on, the way the real Claude sends it. */
function startClaude() {
  const requests: Request[] = [];
  const settings = { stopReason: "end_turn", status: 200 };
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { model, messages } = (await request.json()) as Request;
      requests.push({ model, messages });
      if (settings.status !== 200) {
        const error = { type: "authentication_error", message: "no" };
        return Response.json({ type: "error", error }, { status: settings.status });
      }
      const usage = { input_tokens: 1, output_tokens: 1 };
      const message = { id: "1", type: "message", role: "assistant", model, content: [], usage };
      const events = [
        { type: "message_start", message },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        ...["answer ", `${requests.length}`].map((text) => ({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text },
        })),
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: settings.stopReason }, usage },
        { type: "message_stop" },
      ];
      const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      return new Response(body.join(""), { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { requests, settings, server };
}

function start(options: string[], key: string | undefined = "test") {
  return Bun.spawn([process.execPath, command, ...options], {
    cwd: folder,
    env: {
      PATH: process.env.PATH,
      HOME: folder,
      ANTHROPIC_BASE_URL: claude.server.url.origin,
      ...(key && { ANTHROPIC_API_KEY: key }),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function run(...options: string[]) {
  const program = start(options);
  const [shown, problem] = await Promise.all([
    new Response(program.stdout).text(),
    new Response(program.stderr).text(),
  ]);
  return { shown, problem, worked: (await program.exited) === 0 };
}

const save = (name: string, words: string | Uint8Array) => Bun.write(join(folder, name), words);

test("answers, and remembers the answer", async () => {
  await save("a.md", "Use ![](b.md#answer)");
  await save("b.md", "b");
  expect(await run("a.md")).toEqual({ shown: "answer 2\n", problem: "", worked: true });
  expect(await run("a.md")).toEqual({ shown: "answer 2\n", problem: "", worked: true });
  expect(claude.requests).toHaveLength(2);
  expect(claude.requests[1]!.messages[0]!.content).toEqual([
    { type: "text", text: "Use answer 1" },
  ]);

  // Claude gets to see its last answer when something inside has changed.
  await save("b.md", "b2");
  await run("a.md");
  expect(claude.requests).toHaveLength(4);
  expect(claude.requests[3]!.messages[0]!.content[1].text).toContain("answer 2");

  await run("--fresh", "a.md");
  expect(claude.requests).toHaveLength(6);
  await run("--model=another", "b.md");
  expect(claude.requests.at(-1)!.model).toBe("another");
});

test("sends pictures and PDFs, and no empty words", async () => {
  await save("a.md", "![](my%20cat.png)\n\n![plan](<the plan.pdf>)\n");
  await save("my cat.png", "cat");
  await save("the plan.pdf", "plan");
  await run("a.md");
  expect(claude.requests[0]!.messages[0]!.content).toEqual([
    { type: "image", source: { type: "base64", media_type: "image/png", data: "Y2F0" } },
    { type: "text", text: "\n\nplan:" },
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "cGxhbg==" } },
  ]);
});

test("an empty document has an empty answer", async () => {
  await save("a.md", " \n");
  expect(await run("a.md")).toMatchObject({ problem: "", worked: true });
  expect(claude.requests).toEqual([]);
});

test("shows the plan and the contents without asking", async () => {
  await save("a.md", "Use ![](b.md#answer) and ![](b.md) and ![](c.png)");
  await save("b.md", "b");
  await save("c.png", "c");
  const { shown } = await run("--plan", "a.md");
  expect(shown).toBe(`a.md (waits for another answer)
├ b.md (its answer, will ask Claude)
├ b.md (its words)
└ c.png (picture)
`);
  expect((await run("--show", "a.md")).shown).toBe(
    "Use (the answer to b.md) and b and [a picture]\n",
  );
  expect(claude.requests).toEqual([]);
});

test("explains problems in plain words", async () => {
  await save("a.md", "a");
  expect(await run("b.md")).toMatchObject({ worked: false, shown: "" });
  expect((await run("b.md")).problem).toContain("Can't find this file");
  expect((await run("--nonsense", "a.md")).problem).toContain("Options:");
  expect((await run()).problem).toContain("Options:");
  expect((await run("--help")).shown).toContain("Options:");

  claude.settings.stopReason = "refusal";
  expect((await run("a.md")).problem).toBe("Claude chose not to answer this.\n");
  claude.settings.stopReason = "max_tokens";
  expect((await run("a.md")).problem).toBe("The answer was too long to finish.\n");
  claude.settings.status = 401;
  expect((await run("a.md")).problem).toBe(
    "Claude didn't accept your key. Check ANTHROPIC_API_KEY.\n",
  );
  const program = start(["a.md"], "");
  expect(await new Response(program.stderr).text()).toContain("Claude needs a key.");

  // None of those were saved as answers.
  Object.assign(claude.settings, { status: 200, stopReason: "end_turn" });
  expect((await run("a.md")).shown).toStartWith("answer ");
});

test("several can run at the same time", async () => {
  await Promise.all(["a", "b", "c", "d", "e"].map((name) => save(`${name}.md`, name)));
  const names = ["a.md", "b.md", "c.md", "d.md", "e.md"];
  const results = await Promise.all(names.map((name) => run(name)));
  expect(results.map((result) => result.problem).join("")).toBe("");
  await Promise.all(names.map((name) => run(name)));
  expect(claude.requests).toHaveLength(5);
});

test("answers again each time something is saved", async () => {
  await save("a.md", "Use ![](more/b.md)");
  await save("more/b.md", "one");
  const program = start(["--watch", "a.md"]);
  let shown = "";
  const reading = (async () => {
    const decoder = new TextDecoder();
    await Promise.all(
      [program.stdout, program.stderr].map((stream) =>
        stream.pipeTo(new WritableStream({ write: (part) => void (shown += decoder.decode(part)) })),
      ),
    );
  })();
  const waitFor = async (words: string) => {
    for (let i = 0; i < 100 && !shown.includes(words); i++) await Bun.sleep(50);
    expect(shown).toContain(words);
    await Bun.sleep(300); // time to start watching, and to show anything it shouldn't
  };

  await waitFor("answer 1\n");
  await save("more/b.md", "two");
  await waitFor("answer 2\n");

  // Nothing happens if the change doesn't matter.
  await save("more/other.md", "other");
  await Bun.sleep(400);
  expect(shown).toBe("answer 1\n\n---\n\nanswer 2\n");

  // It keeps going after a mistake, and when a file is swapped for a new one.
  await rm(join(folder, "more/b.md"));
  await waitFor("Can't find this file");
  await save("more/new", "three");
  await rename(join(folder, "more/new"), join(folder, "more/b.md"));
  await waitFor("answer 3\n");

  program.kill();
  await reading;
  expect(claude.requests).toHaveLength(3);
}, 20_000);
