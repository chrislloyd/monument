import { describe, test, expect } from "bun:test";
import { MonotonicClock, Instant } from "./clock";
import { MemoryStorage } from "./storage";
import { Run, StatusType, type Status, type Action } from "./build";

describe("Run", () => {
  test("builds value for uncached key", async () => {
    const clock = new MonotonicClock(1);
    const db = new MemoryStorage<Status>();
    const controller = new AbortController();

    const action: Action = async () => "hello world";
    const run = new Run(clock, action, db, controller.signal);

    const result = await run.need(new URL("file:///test"));

    expect(result).toBe("hello world");

    const status = await db.get("file:///test");
    expect(status?.type).toBe(StatusType.READY);
    if (status?.type === StatusType.READY) {
      expect(status.result.value).toBe("hello world");
      expect(status.result.built.epochMilliseconds).toBe(1);
      expect(status.result.changed.epochMilliseconds).toBe(1);
      expect(status.result.depends).toEqual([]);
    }
  });

  test("fails when action throws", async () => {
    const clock = new MonotonicClock(1);
    const db = new MemoryStorage<Status>();
    const controller = new AbortController();

    const action: Action = async () => {
      throw new Error("build failed");
    };

    const run = new Run(clock, action, db, controller.signal);

    await expect(run.need(new URL("file:///test"))).rejects.toThrow(
      "build failed",
    );

    const status = await db.get("file:///test");
    expect(status?.type).toBe(StatusType.FAILED);
    if (status?.type === StatusType.FAILED) {
      expect(status.error.message).toEqual("build failed");
    }
  });

  test("reuses cached value when dependencies haven't changed", async () => {
    const clock = new MonotonicClock(1);
    const db = new MemoryStorage<Status>();
    const controller = new AbortController();

    // Store a test dependency
    await db.put("file:///dep", {
      type: StatusType.READY,
      result: {
        value: "dependency",
        built: new Instant(1),
        changed: new Instant(1),
        depends: [],
      },
    });

    // First create a value that depends on another value
    let needCalled = 0;
    const action: Action = async (ctx) => {
      needCalled++;
      await ctx.need(new URL("file:///dep"));
      return "result";
    };

    const run1 = new Run(clock, action, db, controller.signal);
    const result1 = await run1.need(new URL("file:///test"));
    expect(result1).toBe("result");
    expect(needCalled).toBe(1);

    // Now run again, it should reuse the value
    clock.advance(1); // Time passes
    const run2 = new Run(clock, action, db, controller.signal);
    const result2 = await run2.need(new URL("file:///test"));

    expect(result2).toBe("result");
    expect(needCalled).toBe(1); // Action should not have been called again

    const status = await db.get("file:///test");
    expect(status?.type).toBe(StatusType.READY);
  });

  test("rebuilds when dependencies have changed", async () => {
    const clock = new MonotonicClock(1);
    const db = new MemoryStorage<Status>();
    const controller = new AbortController();

    // Store a test dependency
    await db.put("file:///dep", {
      type: StatusType.READY,
      result: {
        value: "dependency",
        built: new Instant(1),
        changed: new Instant(1),
        depends: [],
      },
    });

    // First create a value that depends on another value
    let needCalled = 0;
    const action: Action = async (ctx) => {
      needCalled++;
      await ctx.need(new URL("file:///dep"));
      return "result";
    };

    const run1 = new Run(clock, action, db, controller.signal);
    await run1.need(new URL("file:///test"));
    expect(needCalled).toBe(1);

    // Update the dependency
    clock.advance(1);
    await db.put("file:///dep", {
      type: StatusType.READY,
      result: {
        value: "updated dependency",
        built: new Instant(2),
        changed: new Instant(2),
        depends: [],
      },
    });

    // Now run again, it should rebuild
    clock.advance(1);
    const run2 = new Run(clock, action, db, controller.signal);
    await run2.need(new URL("file:///test"));

    expect(needCalled).toBe(2); // Action should be called again
  });

  // Documents that include other documents, and the outside world they live in.
  function setup(files: Record<string, string>) {
    const clock = new MonotonicClock(1);
    const db = new MemoryStorage<Status>();
    const built: string[] = [];
    const url = (name: string) => new URL(`file:///${name}`);

    const action: Action = async ({ out, need }) => {
      const name = out.pathname.slice(1);
      if (!name.startsWith("out/")) {
        if (!(name in files)) throw new Error(`missing ${name}`);
        return files[name];
      }
      const source = url(name.slice(4));
      await need(source);
      const deps = files[name.slice(4)]!.match(/\S+\.md/g) ?? [];
      await Promise.all(deps.map((dep) => need(url(dep))));
      built.push(name);
      return `${files[name.slice(4)]}!`;
    };

    const need = async (name: string) => {
      clock.tick();
      built.length = 0;
      const check = async ({ pathname }: URL, value: unknown) =>
        pathname.startsWith("/out/") || files[pathname.slice(1)] === value;
      const { signal } = new AbortController();
      await new Run(clock, action, db, signal, check).need(url(name));
      return [...built];
    };
    return { files, need, db };
  }

  test("only rebuilds what a change reaches", async () => {
    const { files, need } = setup({
      "a.md": "out/b.md out/c.md",
      "b.md": "b",
      "c.md": "c",
    });
    expect((await need("out/a.md")).sort()).toEqual([
      "out/a.md",
      "out/b.md",
      "out/c.md",
    ]);
    expect(await need("out/a.md")).toEqual([]);

    files["b.md"] = "b2";
    expect(await need("out/a.md")).toEqual(["out/b.md", "out/a.md"]);
    expect(await need("out/a.md")).toEqual([]);

    // Changed while building something else
    files["c.md"] = "c2";
    expect(await need("out/c.md")).toEqual(["out/c.md"]);
    expect(await need("out/a.md")).toEqual(["out/a.md"]);
  });

  test("doesn't bring dependencies up to date that were removed", async () => {
    const { files, need } = setup({ "a.md": "out/b.md", "b.md": "b" });
    await need("out/a.md");
    files["a.md"] = "alone";
    delete files["b.md"];
    expect(await need("out/a.md")).toEqual(["out/a.md"]);
  });

  test("tries again after a failed or interrupted run", async () => {
    const { files, need, db } = setup({ "a.md": "b.md" });
    await expect(need("out/a.md")).rejects.toThrow("missing b.md");
    files["b.md"] = "b";
    expect(await need("out/a.md")).toEqual(["out/a.md"]);
    await db.put("file:///out/a.md", { type: StatusType.RUNNING });
    expect(await need("out/a.md")).toEqual(["out/a.md"]);
  });

  test("fails on circular dependencies", async () => {
    const { files, need } = setup({
      "a.md": "out/b.md out/c.md",
      "b.md": "out/c.md",
      "c.md": "out/b.md",
    });
    await expect(need("out/a.md")).rejects.toThrow("Circular dependency");
    files["c.md"] = "c";
    expect(await need("out/a.md")).toEqual(["out/c.md", "out/b.md", "out/a.md"]);
  });
});
