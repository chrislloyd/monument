import Anthropic from "@anthropic-ai/sdk";
import { type ModelDocument } from "./document";

export interface Model {
  stream(document: ModelDocument, signal: AbortSignal): AsyncGenerator<string>;
}

// ---

export class AnthropicModel implements Model {
  #client: Anthropic;

  constructor(
    private readonly model: string,
    readonly apiKey: string,
  ) {
    this.#client = new Anthropic({ apiKey });
  }

  async *stream(
    document: ModelDocument,
    signal: AbortSignal,
  ): AsyncGenerator<string> {
    const content = await contentFromDocument(document);
    if (content.length === 0) return;

    const stream = await this.#client.messages.create(
      {
        model: this.model,
        messages: [{ role: "user", content }],
        stream: true,
        max_tokens: 64_000,
      },
      { signal },
    );

    for await (const chunk of stream) {
      if (
        chunk.type === "content_block_delta" &&
        chunk.delta.type === "text_delta"
      ) {
        yield chunk.delta.text;
      }
      if (chunk.type === "message_delta") {
        const reason = chunk.delta.stop_reason;
        if (reason === "refusal" || reason === "max_tokens") {
          throw new Error(`Claude stopped early: ${reason}`);
        }
      }
    }
  }
}

type Content = Anthropic.TextBlockParam | Anthropic.ImageBlockParam;

const imageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

export async function contentFromDocument(
  document: ModelDocument,
): Promise<Content[]> {
  const content: Content[] = [];
  let text = "";

  // The API rejects blank text blocks, so text is joined up between images.
  function flush() {
    if (text.trim()) content.push({ type: "text", text: text.trim() });
    text = "";
  }

  for (const fragment of document.body) {
    if (fragment.type !== "blob") continue;
    const { blob, description } = fragment;
    const contentType = blob.type.split(";")[0]!;
    const imageType = imageTypes.find((type) => type === contentType);

    if (imageType) {
      if (description) text += `\n${description}:\n`;
      flush();
      content.push({
        type: "image",
        source: {
          type: "base64",
          media_type: imageType,
          data: Buffer.from(await blob.arrayBuffer()).toString("base64"),
        },
      });
    } else if (contentType === "text/plain" || contentType === "image/svg+xml") {
      text += await blob.text();
    } else {
      throw new Error(`Unsupported blob type: ${blob.type}`);
    }
  }
  flush();

  return content;
}

// ---

export class NoopModel implements Model {
  async *stream(
    document: ModelDocument,
    signal: AbortSignal,
  ): AsyncGenerator<string> {
    // Simply concatenate all text content from the document
    for (const fragment of document.body) {
      if (fragment.type === "blob") {
        const contentType = fragment.blob.type.split(";")[0];
        if (contentType === "text/plain" || contentType === "text/html" || contentType === "text/markdown") {
          yield await fragment.blob.text();
        }
      }
    }
  }
}
