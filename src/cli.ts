#!/usr/bin/env bun
import { existsSync, watch } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { claude, defaultModel, saltFor } from "./claude.ts";
import { evaluate, plan, type Content } from "./evaluate.ts";
import { load, nameOf, references, type Node } from "./graph.ts";
import { SqliteMemory } from "./memory.ts";
import { read } from "./read.ts";

const usage = `Usage: monument [options] <document.md>

Prints what Claude makes of a document.

  --watch    keep going, and answer again when something changes
  --plan     show what would be asked, without asking
  --show     show the document as Claude would get it, without asking
  --fresh    ask again, even if nothing changed
  --model    use another model than ${defaultModel}`;

async function main() {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      watch: { type: "boolean" },
      plan: { type: "boolean" },
      show: { type: "boolean" },
      fresh: { type: "boolean" },
      model: { type: "string", default: defaultModel },
      help: { type: "boolean", short: "h" },
    },
  });
  if (options.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);

  const path = resolve(positionals[0]!);
  const root = pathToFileURL(path);
  const salt = saltFor(options.model);
  const memory = new SqliteMemory(memoryPath(dirname(path)));

  if (options.plan || options.show) {
    const node = await load(root, read);
    const { statuses, content } = await plan(node, { memory, salt });
    if (options.show) console.log(show(content));
    else console.log(tree(node, (node) => statuses.get(node)));
    return;
  }

  let folders = new Set<string>();
  let watchers: { close(): void }[] = [];
  let running = new AbortController();
  let timer: Timer | undefined;
  let shown: string | undefined;
  if (options.watch) await update();
  else await run(options.fresh);

  async function run(fresh = false, signal?: AbortSignal, seen?: Set<string>) {
    const node = await load(root, (url) => {
      if (url.protocol === "file:") seen?.add(dirname(fileURLToPath(url)));
      return read(url);
    });
    let streamed = false;
    const answer = await evaluate(node, {
      ask: claude(options.model, signal),
      memory,
      salt,
      fresh,
      onText(text) {
        if (!streamed && shown !== undefined) console.log("\n---\n");
        streamed = true;
        process.stdout.write(text);
      },
    });
    if (streamed) console.log();
    else if (answer !== shown) {
      if (shown !== undefined) console.log("\n---\n");
      console.log(answer);
    }
    shown = answer;
  }

  async function update() {
    running.abort();
    const { signal } = (running = new AbortController());
    const seen = new Set([dirname(path)]);
    try {
      await run(false, signal, seen);
    } catch (error) {
      if (signal.aborted) return;
      console.error(messageFrom(error));
    } finally {
      if (!signal.aborted) follow(seen);
    }
  }

  // Folders, because many editors save by replacing the file.
  function follow(next: Set<string>) {
    if (next.symmetricDifference(folders).size === 0) return;
    for (const watcher of watchers) watcher.close();
    folders = next;
      watchers = [...next].map((folder) =>
      watch(folder, (_, name) => {
        if (name?.startsWith(".monument.sqlite")) return;
        clearTimeout(timer);
        timer = setTimeout(update, 100);
      }),
    );
  }
}

/** The closest memory there is, or a new one beside the document. */
function memoryPath(folder: string): string {
  for (let at = folder; ; at = dirname(at)) {
    const path = join(at, ".monument.sqlite");
    if (existsSync(path)) return path;
    if (at === dirname(at)) return join(folder, ".monument.sqlite");
  }
}

function show(content: Content[]): string {
  return content
    .map((piece) => (piece.type === "text" ? piece.text : `[${piece.mediaType}]`))
    .join("");
}

function tree(root: Node, statusOf: (node: Node) => string | undefined): string {
  return [`${nameOf(root)} (${statusOf(root)})`, ...branches(root, "")].join("\n");

  function branches(node: Node, indent: string): string[] {
    return references(node).flatMap(({ node, answer }, i, all) => {
      const last = i === all.length - 1;
      const status = answer ? `answer, ${statusOf(node)}` : node.resource.type;
      return [
        `${indent}${last ? "└" : "├"} ${nameOf(node)} (${status})`,
        ...branches(node, `${indent}${last ? " " : "│"} `),
      ];
    });
  }
}

function messageFrom(error: unknown): string {
  if (/Could not resolve authentication/.test(String(error))) {
    return "Claude needs a key: set ANTHROPIC_API_KEY.";
  }
  return error instanceof Error ? error.message : String(error);
}

try {
  await main();
} catch (error) {
  console.error(messageFrom(error));
  process.exit(1);
}
