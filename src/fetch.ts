// Opens files and web pages.

import type { Contents } from "./load.ts";

const pictures = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export async function fetchContents(address: URL): Promise<Contents> {
  const file = await getFile(address);
  const format = file.type.split(";")[0]!;
  const data = await file.bytes();

  if (pictures.includes(format)) return { type: "picture", format, data: data.toBase64() };
  if (format === "application/pdf") return { type: "pdf", format, data: data.toBase64() };

  const text = decodeText(data);
  if (text === undefined) {
    throw new Error(
      `Claude can't read this kind of file: ${decodeURIComponent(address.pathname)}`,
    );
  }
  return { type: "text", text: format === "text/html" ? withoutCode(text) : text };
}

async function getFile(address: URL): Promise<Blob> {
  if (address.protocol === "file:") {
    const file = Bun.file(address);
    if (await file.exists()) return file;
    throw new Error(`Can't find this file: ${decodeURIComponent(address.pathname)}`);
  }

  if (address.protocol === "http:" || address.protocol === "https:") {
    const problem = `Can't open this web page: ${address}`;
    const response = await fetch(address, { signal: AbortSignal.timeout(30_000) }).catch(() => {
      throw new Error(problem);
    });
    if (!response.ok) throw new Error(`${problem} (error ${response.status})`);
    return await response.blob();
  }

  throw new Error(`Can't open this: ${address}`);
}

/** Any file that can be read as text counts, whatever its name is. */
function decodeText(data: Uint8Array): string | undefined {
  if (data.includes(0)) return undefined; // text never has a zero in them
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

/** Removes the parts of a web page that people never see, as they'd cost money. */
function withoutCode(page: string): string {
  return new HTMLRewriter()
    .on("script, style, svg, noscript, template", {
      element(element) {
        element.remove();
      },
    })
    .onDocument({
      comments(comment) {
        comment.remove();
      },
    })
    .transform(page);
}
