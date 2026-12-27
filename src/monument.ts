#!/usr/bin/env bun
// The command you type. It connects all the other files.

import { existsSync, watch } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { answerDocument, planAnswers, type State } from "./answer.ts";
import { Cache } from "./cache.ts";
import { connectToClaude, defaultModel, explain, setupFor } from "./claude.ts";
import { fetchContents } from "./fetch.ts";
import { includesIn, loadDocument, nameOf, type Contents, type Item } from "./load.ts";

const help = `Shows Claude's answer to a document.

  bun src/monument.ts [option] document.md

Options:
  --watch         keep running, and answer again each time you save
  --plan          list what Claude would be asked, without asking
  --show          show exactly what Claude would be sent, without sending it
  --fresh         ask again, even if nothing has changed
  --model=name    use a different Claude model (now ${defaultModel})
  --help          show this`;

type Settings = { path: string; model: string; askAgain?: boolean };

async function main() {
  const { values: options, positionals: paths } = readCommand();
  if (options.help) return console.log(help);
  if (paths.length !== 1) throw new Error(help);

  const settings = { path: resolve(paths[0]!), model: options.model, askAgain: options.fresh };
  if (options.plan) await showPlan(settings);
  else if (options.show) await showContents(settings);
  else if (options.watch) await keepAnswering(settings);
  else await showAnswer(settings);
}

function readCommand() {
  try {
    return parseArgs({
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
  } catch {
    throw new Error(help);
  }
}

// ---

type Run = {
  /** What's on the screen from last time. Nothing is shown if it's the same. */
  shown?: string;
  /** Stops the run early. */
  signal?: AbortSignal;
  /** Every folder that something was opened from is added to this. */
  folders?: Set<string>;
};

async function showAnswer(settings: Settings, { shown, signal, folders }: Run = {}) {
  const document = await loadDocument(pathToFileURL(settings.path), (address) => {
    if (address.protocol === "file:") folders?.add(dirname(fileURLToPath(address)));
    return fetchContents(address);
  });

  let started = false;
  const answer = await answerDocument(document, {
    askClaude: connectToClaude(settings.model, signal),
    cache: openCache(settings.path),
    setup: setupFor(settings.model),
    askAgain: settings.askAgain,
    onText(text) {
      if (!started) start();
      process.stdout.write(text);
    },
  });

  if (!started && answer !== shown) {
    start();
    process.stdout.write(answer);
  }
  if (started) console.log();
  return answer;

  function start() {
    started = true;
    if (shown !== undefined) console.log("\n---\n");
  }
}

/** Answers again each time something is saved. */
async function keepAnswering(settings: Settings) {
  let shown: string | undefined;
  let run = new AbortController();
  let wait: Timer | undefined;
  let watched = new Set<string>();
  let watchers: { close(): void }[] = [];
  await update();

  async function update() {
    run.abort();
    run = new AbortController();
    const { signal } = run;
    const folders = new Set([dirname(settings.path)]);
    try {
      shown = await showAnswer(settings, { shown, signal, folders });
    } catch (error) {
      if (!signal.aborted) console.error(describe(error));
    }
    if (!signal.aborted) watchFolders(folders);
  }

  // Watches folders, because many programs save by swapping in a new file.
  function watchFolders(folders: Set<string>) {
    if (folders.symmetricDifference(watched).size === 0) return;
    for (const watcher of watchers) watcher.close();
    watched = folders;
    watchers = [...folders].map((folder) =>
      watch(folder, (_, file) => {
        if (file?.startsWith(cacheFile)) return;
        // One save can cause several of these, so wait until they stop.
        clearTimeout(wait);
        wait = setTimeout(update, 100);
      }),
    );
  }
}

// ---

async function showPlan(settings: Settings) {
  const { document, states } = await plan(settings);
  console.log(`${nameOf(document)} (${states.get(document)})`);
  for (const line of planLines(document, states)) console.log(line);
}

function planLines(item: Item, states: Map<Item, State>, indent = ""): string[] {
  const kinds = { text: "its text", picture: "picture", pdf: "PDF" };
  const includes = includesIn(item);

  return includes.flatMap(({ item, wantsAnswer }, i) => {
    const isLast = i === includes.length - 1;
    const kind = wantsAnswer ? `its answer, ${states.get(item)}` : kinds[item.contents.type];
    return [
      `${indent}${isLast ? "└" : "├"} ${nameOf(item)} (${kind})`,
      ...planLines(item, states, `${indent}${isLast ? " " : "│"} `),
    ];
  });
}

async function showContents(settings: Settings) {
  const { contents } = await plan(settings);
  console.log(contents.map(describeContents).join(""));
}

function describeContents(contents: Contents): string {
  return contents.type === "text" ? contents.text : `[a ${contents.type}]`;
}

async function plan(settings: Settings) {
  const document = await loadDocument(pathToFileURL(settings.path), fetchContents);
  const planned = await planAnswers(document, {
    cache: openCache(settings.path),
    setup: setupFor(settings.model),
  });
  return { document, ...planned };
}

// ---

const cacheFile = ".monument.sqlite";

/** Uses the closest cache in this folder or above, or starts a new one here. */
function openCache(path: string): Cache {
  let folder = dirname(path);
  while (!existsSync(join(folder, cacheFile))) {
    const above = dirname(folder);
    if (above === folder) return new Cache(join(dirname(path), cacheFile));
    folder = above;
  }
  return new Cache(join(folder, cacheFile));
}

function describe(error: unknown): string {
  return explain(error) ?? (error instanceof Error ? error.message : String(error));
}

try {
  await main();
} catch (error) {
  console.error(describe(error));
  process.exit(1);
}
