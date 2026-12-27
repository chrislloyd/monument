import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SavedAnswers } from "../src/saved-answers.ts";

test("finds the newest answer", () => {
  const answers = new SavedAnswers();
  expect(answers.find("1")).toBeUndefined();
  expect(answers.findLast("a")).toBeUndefined();

  answers.save("1", "a", "first");
  answers.save("2", "a", "second");
  answers.save("3", "b", "");
  expect(answers.find("1")).toBe("first");
  expect(answers.findLast("a")).toBe("second");
  expect(answers.find("3")).toBe(""); // an empty answer is still an answer

  answers.save("1", "a", "third");
  expect(answers.find("1")).toBe("third");
  expect(answers.findLast("a")).toBe("third");
});

test("keeps answers after the program ends", async () => {
  const folder = await mkdtemp(join(tmpdir(), "monument-"));
  const path = join(folder, "answers");
  new SavedAnswers(path).save("1", "a", "it's 'quoted' 日本");
  expect(new SavedAnswers(path).find("1")).toBe("it's 'quoted' 日本");
  await rm(folder, { recursive: true });
});
