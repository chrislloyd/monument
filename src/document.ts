// A document is Markdown. The only syntax with a meaning of its own is the
// image, which includes something else: `![label](source)`.

export type Embed = {
  type: "embed";
  source: string;
  label: string;
  /** Alone on its line, rather than in the middle of a sentence. */
  block: boolean;
};

export type Part = { type: "text"; text: string } | Embed;

const target = String.raw`<(?<angled>[^<>\n]+)>|(?<bare>(?:[^\s()<>]|\([^\s()]*\))+)`;
const title = String.raw`(?:\s+(?:"[^"]*"|'[^']*'))?`;

// Whatever comes first wins, so an embed inside code or a comment isn't one.
const syntax = new RegExp(
  [
    String.raw`(?<comment><!--[\s\S]*?(?:-->|$))`,
    String.raw`(?<=^|\n)(?<fence>[ \t>*+\-\d.]*(?<ticks>\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t>]*\k<ticks>[\x60~]*[ \t]*(?=\n|$)|$))`,
    String.raw`(?<code>(?<!\x60)(?<tick>\x60+)(?!\x60)(?:(?!\n\s*\n)[\s\S])*?(?<!\x60)\k<tick>(?!\x60))`,
    String.raw`(?<escape>\\[\s\S])`,
    String.raw`!\[(?<label>(?:[^\[\]\\]|\\.|\[[^\[\]]*\])*)\]\(\s*(?:${target})${title}\s*\)`,
  ].join("|"),
  "g",
);

export function parse(markdown: string): Part[] {
  const text = markdown.replace(/\r\n?/g, "\n");
  const parts: Part[] = [];
  let start = 0;

  for (const match of text.matchAll(syntax)) {
    const { comment, label, angled, bare } = match.groups!;
    if (comment === undefined && label === undefined) continue;

    const end = match.index + match[0].length;
    push(text.slice(start, match.index));
    if (label !== undefined) {
      const before = text.slice(text.lastIndexOf("\n", match.index - 1) + 1, match.index);
      const after = text.slice(end).split("\n", 1)[0]!;
      parts.push({
        type: "embed",
        source: (angled ?? bare)!,
        label,
        block: !before.trim() && !after.trim(),
      });
    }
    start = end;
  }
  push(text.slice(start));
  return parts;

  function push(text: string) {
    if (text) parts.push({ type: "text", text });
  }
}
