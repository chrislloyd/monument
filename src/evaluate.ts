// Works out a document's answer. An answer is remembered under a hash of
// everything Claude was sent to get it, so there's nothing to invalidate: if
// what would be sent is the same, so is the answer.

import { nameOf, references, type Node, type Resource } from "./graph.ts";

export type Content = { type: "text"; text: string } | Exclude<Resource, { type: "text" }>;

export type Question = {
  content: Content[];
  /** The last answer, if only what the document includes has changed. */
  previous?: string;
};

export type Ask = (question: Question, onText?: (text: string) => void) => Promise<string>;

export interface Memory {
  answer(key: string): string | undefined;
  /** The last answer to this document, as long as its own text is the same. */
  previous(document: string): string | undefined;
  remember(key: string, document: string, answer: string): void;
}

export type World = {
  ask: Ask;
  memory: Memory;
  /** What else an answer depends on, such as which model gave it. */
  salt: string;
  /** Ask again, even if the answer is known. */
  fresh?: boolean;
  onText?: (text: string) => void;
};

export function evaluate(root: Node, world: World): Promise<string> {
  const contents = new Map<Node, Promise<Content[]>>();
  const answers = new Map<Node, Promise<string>>();
  return answer(root);

  function answer(node: Node): Promise<string> {
    return once(answers, node, async () => {
      const content = trim(await contentOf(node));
      const key = keyOf(content, world.salt);
      const document = JSON.stringify([node.url, node.resource]);

      if (!world.fresh) {
        const known = world.memory.answer(key);
        if (known !== undefined) return known;
      }
      const previous = world.fresh ? undefined : world.memory.previous(document);
      const onText = node === root ? world.onText : undefined;
      const answer = (await world.ask({ content, previous }, onText)).trim();
      world.memory.remember(key, document, answer);
      return answer;
    });
  }

  function contentOf(node: Node): Promise<Content[]> {
    return once(contents, node, () => compose(node, contentOf, answer));
  }
}

export type Status = "remembered" | "would ask" | "depends on an answer";

/** What evaluating would do, without doing it. */
export async function plan(
  root: Node,
  { memory, salt }: Pick<World, "memory" | "salt">,
): Promise<{ statuses: Map<Node, Status>; content: Content[] }> {
  const contents = new Map<Node, Promise<Content[]>>();
  const statuses = new Map<Node, Status>();
  const answers = new Map<Node, Promise<string>>();

  await answer(root);
  return { statuses, content: await contentOf(root) };

  function answer(node: Node): Promise<string> {
    return once(answers, node, async () => {
      const content = await contentOf(node);
      const known = memory.answer(keyOf(trim(content), salt));
      const waiting = uses(node).some((n) => statuses.get(n) !== "remembered");
      statuses.set(
        node,
        waiting ? "depends on an answer" : known === undefined ? "would ask" : "remembered",
      );
      return (!waiting && known) || `(the answer to ${nameOf(node)})`;
    });
  }

  function contentOf(node: Node): Promise<Content[]> {
    return once(contents, node, () => compose(node, contentOf, answer));
  }
}

/** The documents whose answers a document needs, however deep they're included. */
function uses(node: Node, seen = new Set<Node>()): Node[] {
  return references(node).flatMap(({ node, answer }) => {
    if (answer) return [node];
    if (seen.has(node)) return [];
    seen.add(node);
    return uses(node, seen);
  });
}

async function compose(
  node: Node,
  contentOf: (node: Node) => Promise<Content[]>,
  answerOf: (node: Node) => Promise<string>,
): Promise<Content[]> {
  const pieces = await Promise.all(
    node.parts.map(async (part): Promise<Content[]> => {
      if (part.type === "text") return [part];

      const { node, answer, block, label } = part;
      if (node.resource.type !== "text") {
        return [{ type: "text", text: label && `${label}:` }, node.resource];
      }
      // Tags show where something starts and ends, and whose words they are.
      const gap = block ? "\n" : "";
      if (!node.url.startsWith("file:")) {
        // It's not up to a page where it ends.
        const text = node.resource.text.trim().replace(/<(?=\/?web-page)/gi, "&lt;");
        return wrap("web-page", node, gap, [{ type: "text", text }]);
      }
      const content: Content[] = answer
        ? [{ type: "text", text: await answerOf(node) }]
        : trim(await contentOf(node));
      return block ? wrap(answer ? "answer" : "document", node, gap, content) : content;
    }),
  );
  return join(pieces.flat());
}

function wrap(tag: string, node: Node, gap: string, content: Content[]): Content[] {
  const start = `<${tag} from=${JSON.stringify(nameOf(node))}>${gap}`;
  return [{ type: "text", text: start }, ...content, { type: "text", text: `${gap}</${tag}>` }];
}

function join(content: Content[]): Content[] {
  const result: Content[] = [];
  for (const piece of content) {
    const last = result.at(-1);
    if (piece.type === "text" && last?.type === "text") {
      result[result.length - 1] = { type: "text", text: last.text + piece.text };
    } else {
      result.push(piece);
    }
  }
  return result;
}

function trim(content: Content[]): Content[] {
  return content.map((piece, i) => {
    if (piece.type !== "text") return piece;
    let { text } = piece;
    if (i === 0) text = text.trimStart();
    if (i === content.length - 1) text = text.trimEnd();
    return { type: "text", text };
  });
}

function keyOf(content: Content[], salt: string): string {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([salt, content]))
    .digest("hex");
}

function once<K, V>(map: Map<K, Promise<V>>, key: K, make: () => Promise<V>) {
  let value = map.get(key);
  if (!value) map.set(key, (value = make()));
  return value;
}
