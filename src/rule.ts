import { fileURLToPath } from "node:url";
import type { Action, ActionContext, Check } from "./build";

type Predicate<T> = (value: T) => boolean;

export type Rule = { predicate: Predicate<URL>; fn: Action; check?: Check };

export class RuleSet {
  #rules: Rule[] = [];

  rule(rule: Rule): void {
    this.#rules.push(rule);
  }

  file(glob: string, action: (context: ActionContext) => Promise<void>) {
    this.rule({
      predicate: (url) => new Bun.Glob(glob).match(url.pathname),
      async fn(context) {
        await action(context);

        const hash = await hashFromFile(context.out);
        if (!hash) {
          throw new Error(`Rule did not create file "${context.out}"`);
        }
        return hash;
      },
      async check(url, value) {
        return (await hashFromFile(url)) === value;
      },
    });
  }

  action(): Action {
    return async (context) => {
      const { out } = context;
      return await this.#find(out).fn(context);
    };
  }

  check(): Check {
    return async (url, value) =>
      (await this.#find(url).check?.(url, value)) ?? true;
  }

  #find(url: URL): Rule {
    const rule = this.#rules.find(({ predicate }) => predicate(url));
    if (!rule) throw new Error(`No rule matches for "${url}"`);
    return rule;
  }
}

// ---

async function hashFromFile(url: URL): Promise<string | undefined> {
  const file = Bun.file(fileURLToPath(url));
  if (!(await file.exists())) return undefined;
  return await hashFromBlob(file);
}

export async function hashFromBlob(blob: Blob): Promise<string> {
  return new Bun.CryptoHasher("sha256")
    .update(await blob.arrayBuffer())
    .digest("hex");
}
