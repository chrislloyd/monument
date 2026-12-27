import * as parse5 from "parse5";
import { type HyperFragment, type HyperModelDocument } from "./document";
import { isImageUrl, partsFromMarkdown } from "./markdown";

export async function parse(blob: Blob): Promise<HyperModelDocument["body"]> {
  const contentType = blob.type.split(";")[0]; // Remove charset and other parameters
  
  switch (contentType) {
    case "text/plain": {
      const text = await blob.text();
      return parseText(text);
    }
    case "text/html": {
      const text = await blob.text();
      return parseHtml(text);
    }
    case "text/markdown": {
      const text = await blob.text();
      return parseMarkdown(text);
    }
    default:
      throw new Error(`Cannot parse content type: ${blob.type}`);
  }
}

export async function parseText(
  text: string,
): Promise<HyperModelDocument["body"]> {
  return [{ type: "text", text }];
}

export function parseHtml(html: string): HyperModelDocument["body"] {
  const document = parse5.parseFragment(html);
  return traverse(document.childNodes);
}

export function parseMarkdown(md: string): HyperModelDocument["body"] {
  return partsFromMarkdown(md).flatMap((part): HyperFragment[] => {
    switch (part.type) {
      case "text":
        return [part];
      case "html":
        return parseHtml(part.html);
      case "embed":
        return [
          {
            type: isImageUrl(part.url) ? "image" : "transclusion",
            url: part.url,
            description: part.description,
          },
        ];
    }
  });
}

function traverse(nodes: any[]): HyperFragment[] {
  let result: HyperFragment[] = [];

  for (const node of nodes) {
    const fragments = process(node);
    result = result.concat(fragments);
  }

  return result;
}

function isTextNode(
  node: parse5.DefaultTreeAdapterTypes.Node,
): node is parse5.DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === "#text";
}

function process(
  element: parse5.DefaultTreeAdapterTypes.Node,
): HyperFragment[] {
  // Early bails are nessecary for type guards as nodeName is `string | #text` etc.

  switch (element.nodeName) {
    case "p":
    case "div": {
      return [
        { type: "text", text: "\n\n" },
        ...traverse(element.childNodes),
        { type: "text", text: "\n\n" },
      ];
    }

    case "ul":
    case "ol":
    case "table":
    case "blockquote": {
      return [
        { type: "text", text: "\n\n" },
        ...traverse(element.childNodes),
        { type: "text", text: "\n\n" },
      ];
    }

    case "li": {
      return [{ type: "text", text: "- " }, ...traverse(element.childNodes)];
    }

    case "td":
    case "th": {
      return [...traverse(element.childNodes), { type: "text", text: " | " }];
    }

    case "br": {
      return [{ type: "text", text: "\n" }];
    }

    case "pre": {
      return [
        { type: "text", text: "\n\n```\n" },
        ...traverse(element.childNodes),
        { type: "text", text: "\n```\n\n" },
      ];
    }

    case "a": {
      const href = attr(element, "href");
      if (!href) return traverse(element.childNodes);
      return [
        { type: "text", text: "[" },
        ...traverse(element.childNodes),
        { type: "text", text: `](${href})` },
      ];
    }

    case "img": {
      const url = attr(element, "src");
      if (!url) return [];
      return [{ type: "image", url, description: attr(element, "alt") }];
    }

    case "script":
    case "style":
    case "template": {
      return [];
    }

    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      return [
        { type: "text", text: "\n\n" },
        ...traverse(element.childNodes),
        { type: "text", text: "\n\n" },
      ];
    }

    case "iframe": {
      const url = attr(element, "src");
      if (!url) return [];
      return [
        { type: "transclusion", url, description: attr(element, "title") },
      ];
    }
  }

  if (isTextNode(element)) {
    return [{ type: "text", text: element.value }];
  }

  // An unknown element isn't a reason to lose what's inside it.
  return "childNodes" in element ? traverse(element.childNodes) : [];
}

function attr(
  element: parse5.DefaultTreeAdapterTypes.Element,
  name: string,
): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value || undefined;
}
