import {
  type Fragment,
  type HyperModelDocument,
  type ModelDocument,
} from "./document";
import { parse } from "./html";
import type { Loader } from "./loader";

/**
 * Takes a HyperModelDocument and returns a ModelDocument. The goal is to
 * "resolve" any hyper-ness (transclusions, links etc.) into the final document * that can be sent to the model.
 */
export interface Resolver {
  resolve(
    hyperModelDocument: HyperModelDocument,
    signal: AbortSignal,
  ): Promise<ModelDocument>;
}

// ---

export class Resolver implements Resolver {
  constructor(
    private readonly loader: Loader,
    private readonly cb: (url: URL) => Promise<void>,
  ) {}

  async resolve(
    doc: HyperModelDocument,
    signal: AbortSignal,
    parents: string[] = [],
  ): Promise<ModelDocument> {
    const path = [...parents, doc.url];
    const baseUrl = new URL(doc.url);
    const body: Fragment[][] = await Promise.all(
      doc.body.map(async (fragment): Promise<Fragment[]> => {
        switch (fragment.type) {
          case "text":
            return [
              {
                type: "blob",
                blob: new Blob([fragment.text], {
                  type: "text/plain;charset=utf-8",
                }),
              },
            ];

          case "image": {
            const url = new URL(fragment.url, baseUrl);
            await this.cb(url);

            const blob = await this.loader.load(url, signal);
            return [{ type: "blob", blob, description: fragment.description }];
          }

          case "transclusion": {
            const url = new URL(fragment.url, baseUrl);
            if (path.includes(url.href)) {
              throw new Error(
                `Circular transclusion: ${[...path, url.href].join(" -> ")}`,
              );
            }
            await this.cb(url);

            const blob = await this.loader.load(url, signal);
            const body = await parse(blob);
            const childHyperDoc = { url: url.href, body };

            const childDoc = await this.resolve(childHyperDoc, signal, path);
            return childDoc.body;
          }
          default:
            throw new Error(
              `Unabled to resolve fragment type "${fragment.type}"`,
            );
        }
      }),
    );
    return { body: body.flatMap((frag) => frag) };
  }
}
