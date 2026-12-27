import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cache } from "../src/cache.ts";

test("finds the newest answer", () => {
  const cache = new Cache();
  expect(cache.get("1")).toBeUndefined();
  expect(cache.getLast("a")).toBeUndefined();

  cache.set("1", "a", "first");
  cache.set("2", "a", "second");
  cache.set("3", "b", "");
  expect(cache.get("1")).toBe("first");
  expect(cache.getLast("a")).toBe("second");
  expect(cache.get("3")).toBe(""); // an empty answer is still an answer

  cache.set("1", "a", "third");
  expect(cache.get("1")).toBe("third");
  expect(cache.getLast("a")).toBe("third");
});

test("keeps answers after the program ends", async () => {
  const folder = await mkdtemp(join(tmpdir(), "monument-"));
  const path = join(folder, "answers");
  new Cache(path).set("1", "a", "it's 'quoted' 日本");
  expect(new Cache(path).get("1")).toBe("it's 'quoted' 日本");
  await rm(folder, { recursive: true });
});
