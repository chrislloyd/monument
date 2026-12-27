import type { Resource } from "./graph.ts";

const images = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export async function read(url: URL): Promise<Resource> {
  return await resourceFrom(await blobAt(url), url);
}

async function blobAt(url: URL): Promise<Blob> {
  switch (url.protocol) {
    case "file:": {
      const file = Bun.file(url);
      if (!(await file.exists())) {
        throw new Error(`There's no file at ${decodeURIComponent(url.pathname)}`);
      }
      return file;
    }
    case "http:":
    case "https:": {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      return await response.blob();
    }
    default:
      throw new Error(`Can't read ${url}`);
  }
}

async function resourceFrom(blob: Blob, url: URL): Promise<Resource> {
  const bytes = await blob.bytes();
  const mediaType = blob.type.split(";")[0]!;
  if (images.includes(mediaType)) {
    return { type: "image", mediaType, data: bytes.toBase64() };
  }
  if (mediaType === "application/pdf") {
    return { type: "pdf", mediaType, data: bytes.toBase64() };
  }

  // Anything that reads as text is text, whatever it's called.
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("binary");
    return { type: "text", text: mediaType === "text/html" ? readable(text) : text };
  } catch {
    throw new Error(`Claude can't read this kind of file: ${url} (${mediaType})`);
  }
}

/** The parts of a web page that aren't for reading only cost money. */
function readable(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/\n\s*\n+/g, "\n\n");
}
