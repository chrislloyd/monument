# Monument

A spreadsheet made of documents. Each document is a cell: what you write is the formula, and what Claude makes of it is the value.

```markdown
Assign a number to the phase of the moon.

![current phase of the moon](moon.md#answer)

What is 1 + the phase of the moon?
```

```sh
bun install
ANTHROPIC_API_KEY=... bun src/cli.ts examples/question.md
```

## Including things

Markdown's image syntax includes whatever it points at:

| | |
|---|---|
| `![](notes.md)` | what a document says |
| `![](notes.md#answer)` | what Claude makes of it |
| `![](garden.jpg)` | a picture, PDF, CSV or any other text |
| `![](https://example.com/time)` | a web page |

Only your own documents can include things. Embeds in web pages and in Claude's answers are left alone, so neither can reach your files.

## Staying current

- `--watch` answers again whenever something changes
- `--plan` shows what would be asked, without asking
- `--show` shows a document as Claude would get it
- `--fresh` asks again, even if nothing changed

Answers are remembered in `.monument.sqlite` under a hash of everything Claude was sent. Nothing is asked twice, and undoing a change brings back the old answer.

If only what a document includes has changed, Claude sees its last answer and repeats it when it still holds. A change stops spreading where it stops mattering.

## How it works

1. `document.ts` splits Markdown at its embeds
2. `graph.ts` reads everything a document leads to, and finds loops and missing files before anything is asked
3. `evaluate.ts` works out answers from the bottom up, and skips the ones it knows
4. `claude.ts`, `memory.ts` and `read.ts` talk to the outside world, and `cli.ts` ties them together

```sh
bun test
bun run check
```
