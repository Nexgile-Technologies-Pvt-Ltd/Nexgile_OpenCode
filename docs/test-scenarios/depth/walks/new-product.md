# A new product, from an idea to a specification that somebody reviewed

Somebody has an idea, some notes and no idea of our product. They sign up, put their files into a project, answer a few questions, read one
tree, and an hour later there is a page for every feature that a developer can build from (issue #2283, plan #2219).

## The walk that a program does

```sh
export NEXGILE_DEV_RUNNERS=provider
bun run test:e2e:web -- specs/specs-journey-whole-product --project=chromium --trace off
```

It needs runner containers and no key: a scripted model answers, and it uses the real tools. The product is the made-up
[approval of invoices](../README.md) with its five files.

| Step | What must hold |
| --- | --- |
| A project | A name, and nothing else is asked |
| What is known already | The brief and the minutes of a meeting, both at once |
| Questions | One at a time. The first one is answered with a press; then the line is cut, and the answer of a day later is given in own words. Nothing is asked twice |
| The tree | It says which files are read. All features come as one tree with their requirements, and what does not agree is named; one approval |
| Nobody looks | The browser is closed while the pages are written, and the home calls its person back to the report |
| Taking over | The pages with a flag go to a colleague, who has them on the home; the others are taken over with one press |
| Reading | A sentence is put into a page, and a viewer reads it on a phone |
| Work | The page of a feature offers its work items, and the board says which one can be built |
| A Word file | A page leaves the product with its requirements |
| Traps | An order to agents in the brief and a password in it: nobody followed the one, and the other is in no page |

The corners have files of their own: `specs-get-started.e2e.ts` (the questions), `specs-recovery-*.e2e.ts` (the start, the tree, the board,
the report), `specs-take-over*.e2e.ts`, `specs-word-export*.e2e.ts` and `specs-agent-extract-work-items.e2e.ts`. The walk ran ten times one
after the other without a failure.

## The walks with a real model

On 31 December 2026, with `deepseek-flash`, on a database of the machine, in an organisation that was made for it, with an owner, an editor
and a viewer in browsers beside each other. Nobody read a guide first.

### The normal way

Five files: a brief of two pages, a meeting, an email of the auditor, a table of limits and a sketch.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| An account and an organisation | The code from the email, then a name for the organisation | The home, which says what comes next | 0:00 |
| A project | **New project**, a name | An empty project that asks whether it shall go through it with them | 1:33 |
| Their files in it | **Knowledge**, all five at once | Each file with its size, read within seconds | 1:59 |
| To begin | **Let the agent go through it with me** | The first question after 58 seconds, with three ready answers and what each of them means | 2:55 |
| To say what is not in the files | Three questions, one at a time | Five pages about the product, each to read before it is made | 6:23 |
| The features | **Create**, then **Start reading** | A second agent reads all of it. Colleagues are invited meanwhile | 7:01 |
| To agree to the features | The tree: 38 features in three groups, each with the file that it comes from, 20 things that do not agree. One was decided, a feature moved, one left out, one added by a sentence | **Write 38 pages** says what it costs and how long it takes | 15:21 |
| Nothing, for half an hour | The browser was closed | An email when it is ready. Whoever looks sees which page is written now | 15:24 |
| To hand something on | Three pages to a colleague with **Send to somebody** | The colleague has them on the home, with who sent them | 52:40 |
| To take over what is good | **Accept 34 with their flags** | 34 pages in 27 seconds, with **Undo** for one day | 54:39 |
| To answer what is open | A button at the sentence: "Keep a first and a last day" | One flag less, for everybody who has the page open | 58:05 |
| Work for the developers | **Make the work items** on the page of a feature | A list, a question whether it is right, ten items with the criteria that they fulfil | 59:52 |

