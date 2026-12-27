import { Run, type Status } from "../src/build";
import { MonotonicClock } from "../src/clock";
import { parse } from "../src/html";
import { BunLoader, Loader, OnceLoader } from "../src/loader";
import { AnthropicModel, NoopModel } from "../src/model";
import { Resolver } from "../src/resolver";
import { hashFromBlob, RuleSet } from "../src/rule";
import { FileStorage } from "../src/storage";

async function main(argv: string[]) {
  const abortController = new AbortController();
  const clock = new MonotonicClock(Date.now());
  const loader = new OnceLoader(new BunLoader(new Loader()));
  const ruleset = new RuleSet();

  // Without a key, documents are resolved but not sent anywhere.
  const apiKey = Bun.env["ANTHROPIC_API_KEY"];
  const modelId = apiKey ? "claude-sonnet-5-6" : "none";
  const model = apiKey ? new AnthropicModel(modelId, apiKey) : new NoopModel();

  // Answers depend on the model that gave them.
  const modelUrl = new URL("monument:model");
  ruleset.rule({
    predicate: (url) => url.href === modelUrl.href,
    fn: async () => modelId,
    check: async (_, value) => value === modelId,
  });

  // out/*.md -> out/*.hmd
  ruleset.file("**/out/*.md", async (context) => {
    const inputUrl = new URL(
      context.out.href.replace(/out\/([^/]+)\.md/, "$1.md"),
    );
    await context.need(inputUrl);
    await context.need(modelUrl);

    const blob = await loader.load(inputUrl, context.signal);
    const body = await parse(blob);
    const hmd = { url: inputUrl.href, body };
    const resolver = new Resolver(loader, context.need);
    const mc = await resolver.resolve(hmd, context.signal);

    const chunks = await Array.fromAsync(model.stream(mc, context.signal));

    await Bun.write(Bun.fileURLToPath(context.out), chunks.join(""));
  });

  // Handle HTTP/HTTPS URLs
  ruleset.rule({
    predicate: (url) => url.protocol === "http:" || url.protocol === "https:",
    async fn({ out, signal }) {
      return await hashFromBlob(await loader.load(out, signal));
    },
    async check(url, value) {
      const blob = await loader.load(url, abortController.signal);
      return (await hashFromBlob(blob)) === value;
    },
  });

  ruleset.file("**", async () => {});

  // --

  const path = argv[2];
  if (!path) throw new Error("Usage: monument <directory>/out/<document>.md");

  const storage = new FileStorage<Status>(".monument.json");
  await storage.create();

  const run = new Run(
    clock,
    ruleset.action(),
    storage,
    abortController.signal,
    ruleset.check(),
  );
  const url = Bun.pathToFileURL(path);
  await run.need(url);

  console.log(await Bun.file(url).text());
}

await main(Bun.argv);
