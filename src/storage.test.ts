import { test, expect } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStorage } from "./storage";

test(`${FileStorage.name} keeps every parallel write`, async () => {
  const storage = new FileStorage<number>(join(tmpdir(), `${crypto.randomUUID()}.json`));
  await storage.create();
  await Promise.all(Array.from({ length: 20 }, (_, i) => storage.put(`${i}`, i)));
  for (let i = 0; i < 20; i++) expect(await storage.get(`${i}`)).toBe(i);
});
