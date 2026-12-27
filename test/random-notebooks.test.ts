// Makes up folders of documents that use each other, changes them, and checks
// every answer against a much simpler way of working it out: from the start,
// every time, without saving anything.

import { expect, test } from "bun:test";
import { Notebook, type Files } from "./notebook.ts";
import { tryMany, type Random } from "./random.ts";

const names = ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md"];

function randomDocument(random: Random): string {
  const includes = random.list(3, () => {
    const name = random.chance(0.02) ? "missing.md" : random.pick(names);
    return `![](${name}${random.chance(0.6) ? "#answer" : ""})`;
  });
  // Few words, so that documents are often the same as before or as each other.
  return [random.pick(["one", "two", "three"]), ...includes].join(" ");
}

/** The simple way. Returns undefined if there's a mistake in the documents. */
function workOut(files: Files, name: string, wantsAnswer: boolean, path: string[] = []): string | undefined {
  const document = files[name];
  if (typeof document !== "string" || path.includes(name)) return undefined;

  const parts: string[] = [];
  for (const part of document.split(" ")) {
    if (!part.startsWith("![](")) {
      parts.push(part);
      continue;
    }
    const address = part.slice("![](".length, -1);
    const [include, answer] = address.split("#");
    const result = workOut(files, include!, answer !== undefined, [...path, name]);
    if (result === undefined) return undefined;
    parts.push(result);
  }
  return wantsAnswer ? `(${parts.join(" ")})` : parts.join(" ");
}

test("every answer is right, and nothing is asked twice", async () => {
  const seen = { answers: 0, mistakes: 0, free: 0 };

  await tryMany(400, async (random) => {
    let unlucky = false;
    const notebook = new Notebook({}, async (text) => {
      if (random.chance(0.3)) await Bun.sleep(0); // answers come back in any order
      if (unlucky && random.chance(0.3)) throw new Error("Can't reach Claude");
      return `(${text})`;
    });
    for (const name of names) notebook.files[name] = randomDocument(random);
    const everAsked = new Set<string>();

    for (let change = 0; change < 10; change++) {
      const name = random.pick(names);
      const expected = workOut(notebook.files, name, true);

      // Sometimes Claude can't be reached. That mustn't spoil the next try.
      unlucky = random.chance(0.2);
      if (unlucky) {
        await notebook.answer(name).catch(() => {});
        await Bun.sleep(0);
        unlucky = false;
      }

      if (expected === undefined) {
        await expect(notebook.answer(name)).rejects.toThrow();
        expect(notebook.asked).toEqual([]);
        seen.mistakes += 1;
      } else {
        const plan = await notebook.plan(name);
        expect(await notebook.answer(name)).toBe(expected);
        const { asked } = notebook;
        if (asked.length === 0) seen.free += 1;

        // The plan was right about whether Claude had to be asked.
        const allSaved = Object.values(plan).every((state) => state === "saved");
        expect(allSaved).toBe(asked.length === 0);

        for (const text of new Set(asked)) {
          expect(everAsked.has(text)).toBe(false);
          everAsked.add(text);
        }
        await notebook.answer(name);
        expect(notebook.asked).toEqual([]);
        seen.answers += 1;
      }

      const changed = random.pick(names);
      if (random.chance(0.1)) delete notebook.files[changed];
      else notebook.files[changed] = randomDocument(random);
    }
  });

  // Makes sure that the random documents aren't all boring.
  if (process.env.SEED === undefined) {
    expect(seen.answers).toBeGreaterThan(500);
    expect(seen.mistakes).toBeGreaterThan(500);
    expect(seen.free).toBeGreaterThan(50);
  }
}, 600_000);
