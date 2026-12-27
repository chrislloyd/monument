# Monument

Write a question in a document, and Claude answers it. Use that answer in your next document. When you change something, only the answers it affects are worked out again.

It works like a spreadsheet, with documents in place of cells.

## Try it

You need [Bun](https://bun.sh), which runs the program, and a key for Claude from [platform.claude.com](https://platform.claude.com). Claude charges your key a little for each answer.

```sh
git clone -b fresh https://github.com/chrislloyd/monument
cd monument
bun install
export ANTHROPIC_API_KEY=your-key-here
bun src/monument.ts examples/question.md
```

## An example

`moon.md` asks a question:

```markdown
What is the phase of the moon? It is Jan 1, 2000.
```

`question.md` uses the answer to it:

```markdown
Assign a number to the phase of the moon.

![current phase of the moon](moon.md#answer)

What is 1 + the phase of the moon?
```

Ask for `question.md`, and Claude answers `moon.md` first, then uses that answer. If you change the date in `moon.md`, both are answered again.

## Putting one thing inside another

Write it the way you'd add a picture in Markdown: an exclamation mark, a name in square brackets, and where to find it in round brackets.

| Write this | To put in |
|---|---|
| `![notes](notes.md)` | the words in a document |
| `![notes](notes.md#answer)` | Claude's answer to that document |
| `![garden](garden.jpg)` | a picture, a PDF or a text file |
| `![time](https://example.com/time)` | a web page |

## Options

Add one of these before the name of the document:

| Option | What it does |
|---|---|
| `--watch` | keeps running, and answers again each time you save |
| `--plan` | lists what Claude would be asked, without asking |
| `--show` | shows exactly what Claude would be sent, without sending it |
| `--fresh` | asks again, even if nothing has changed |

## Good to know

- **You don't pay twice for the same answer.** Answers are saved in a file called `.monument.sqlite`, next to your document. If you undo a change, the old answer comes back for free. Delete the file to forget them all.
- **Small changes don't spread.** If something changes but the last answer is still right, Claude is asked to keep it word for word, so nothing after it has to change.
- **Mistakes are caught first.** If a file is missing, or two documents need each other, you're told before Claude is asked anything.
- **Web pages can't open your files.** Only documents on your computer can put other things inside themselves.
- **What you put in is sent to Claude.** Use `--show` first if you want to check.
- **Claude can be wrong.** Check any answer that matters.

## Changing the code

Everything is in `src`:

| File | What it does |
|---|---|
| `monument.ts` | the command you type |
| `parse.ts` | finds what a document includes |
| `load.ts` | loads a document and everything it includes, and checks for mistakes |
| `answer.ts` | works out which answers are needed, and in what order |
| `claude.ts` | asks Claude |
| `cache.ts` | saves answers, so Claude isn't asked twice |
| `fetch.ts` | gets one file or web page |

Run `bun test` to check that everything still works. Part of it makes up thousands of random documents and checks every answer. To try many more, run `RANDOM_TESTS=100 bun test`.
