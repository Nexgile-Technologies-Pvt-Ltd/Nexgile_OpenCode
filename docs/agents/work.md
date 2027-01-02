# The page for employees

Most people in a company look after no agent. They want to ask one something, hand in a form and see what became of it. For them the Runtime has pages of their own at `/work`: **Chat**, **Forms** and **My cases**. They come from the same program as the [Console](console.md), with the same sign-in, the same rules and the same record, and nothing on them says that there is more.

They are there in each area with the part [`chat`](runtime.md#new-parts-of-an-area). Without it, `/work` is not there either, and everything is as before.

```yaml
areas:
  finance:
    features: [chat, files, quality, settings]
```

| Part | What it adds on these pages |
| --- | --- |
| `chat` | the pages themselves |
| `files` | files with a message and with a form |
| `quality` | the thumbs below an answer ([quality.md](quality.md)) |
| `knowledge` | a source from a [knowledge base](knowledge-bases.md) opens beside the text |
| `settings` | an administrator changes [how the pages look](#name-colour-and-sign) in the Console |

## Who lands there

Whoever has only roles that a package names, such as `employee`, lands on `/work` after signing in. An address of the Console from an email or a bookmark leads them to the same thing there: `/areas/finance/inbox/<id>` to the request below **My cases**, `/areas/finance/starts` to **Forms**.

Whoever has a role of the Runtime (administrator, operator, builder, approver, auditor) begins in the Console, as before. They find these pages in the navigation there, under **Page for employees**, and see what they would see as an employee: the agents that are open to one of their roles, and their own cases.

With more than one area that has these pages, a choice of the area stands in the bar at the top.

## Chat

- **One agent** that is open to the person: the page opens it at once. **Several:** the page shows them with their name, one sentence and up to three questions to begin with, and has a search when there are more than ten. All of that comes from the package: `title`, `description` and [`chat.examples`](conversations.md#let-people-talk-with-an-agent). **None:** the page says whom to ask, which is the contact of [the look](#name-colour-and-sign).
- **What the agent says** comes word by word, with lists, tables and code. It is read [as it was meant](written-files.md#a-text-that-somebody-writes-freely): formulas, footnotes, boxes to tick and simple tags of HTML too. It is a text and nothing else: a picture is its description, a link is its words with its address behind them, which nobody can press by mistake, and no tag and no program in it does anything.
- **A chart, a table, a document or a page** stands [beside the chat](sheets.md), when the agent may put something there. Each change is a version of its own, and people can change it by hand.
- **A source** opens beside the text, and on a narrow screen over it. A document of the own handbook or of a knowledge base opens at the place that the agent has read, with this place marked. Of a document elsewhere, the panel shows the piece that the agent has read and leads to the address. When the person may not open it any more, the panel says so.
- **Files** come with the button, by dropping them on the page, or by pasting. They are looked at as [everywhere](files.md), before the agent sees them.
- **Approvals and questions** stand in the conversation as [cards](conversations.md#approvals-and-questions).
- **Below an answer:** copy it with its sources, thumbs up and down, and one line why. A thumb is a [score of a person](quality.md#what-people-think) for the run of this answer. Whoever looks after the quality sees the thumb, and the line only when they may read conversations.
- **Own conversations** stand beside the open one, by day, with a search in everything that was said. Each can get another name, be saved as Markdown or JSON, with what stood beside it, and be deleted. The page says how long it is kept. A conversation can stand open in two windows: both show what is said. When it is deleted in one, the other says so and takes what was written and not sent along to a new one.

What somebody has written stays in the field until the Runtime has taken it, also when they look at another conversation meanwhile, when the line is gone, or when they have to sign in again. The same message counts once, however often it is sent.

## Forms

Every [start by hand](starts.md#for-people-who-are-no-operators) that a package opens to one of their roles (`open_to`) is a form here, with the title and the fields of the package. It always works in the name of the person, and the page says so. After sending it, the page shows the case.

## My cases

Above stands what **waits for the person**, or for one of their roles: approvals and questions, the next deadline first. Below stand the **cases in their name** with their state, whom they wait for, and a search by the name or the number of the case. A case says in sentences what has happened so far. Values that the person may not see stay hidden, as in the Console. An employee can also own a tool, a source of a rule or an [approved document](knowledge.md#who-approves-a-page): when one of them needs its owner, a line above everything says so and leads to its page.

A message to an agent is no case. A request that comes from a conversation leads back to that conversation.

## About me

In an area with the part [`memory`](memory.md#what-is-kept-about-me), everybody finds here what agents and programs have kept about them. They put an entry right, delete it, delete all of it, or save it as a file.

## Name, colour and sign

An area can give these pages the look of the company. Without any of it they have the name of the area, its first letter and the colour of the Console.

```yaml
areas:
  finance:
    work:
      name: Acme agents
      colour: "#00857a"
      sign: A
      about:
        en: The IT team of Acme runs these pages. Conversations are kept for 90 days.
        de: Die IT von Acme betreibt diese Seiten. Gespräche werden 90 Tage aufgehoben.
      contact: it-help@acme.test
```

| Field | What it is |
| --- | --- |
| `name` | At the top, 60 characters at most |
| `colour` | Of buttons, links and marks, such as `"#00857a"`. The pages make it darker or lighter where a text could not be read otherwise, in light and dark |
| `sign` | One or two letters, or a picture as `data:image/png;base64,…` (PNG, JPEG or WebP, about 30 KB). The page of the Console makes a picture small by itself, and takes an SVG too |
| `about` | At the top of the chat: who runs this, and what happens with the data, 600 characters at most. One text, or one for each language, with `any` for all others. Without it, the page says what the settings of the area mean: how long conversations are kept, that a language model reads them, and which roles may read them |
| `contact` | Whom to ask, where somebody finds no agent or no form: an address, a room, a number |

With the part `settings`, an administrator changes all of it in the Console on the first page of the area, under **Pages for employees**, with a preview and a reason. It holds within five seconds, stands in the record, and can be taken back under [Changes](area-settings.md). The name of the setting is `work`.

## What it needs of a computer and of the network

The first start loads less than 250 KB, compressed, and `bun run build` in `apps/agent-console` fails above that. The pages work from a width of 320 pixels, with a finger, with the keyboard alone and with a screen reader, in light and dark, in English and German. An answer comes over a stream. Where a proxy lets none through, the page [asks instead](conversations.md#the-stream-of-events), and nobody has to do anything.

## Over the API

A page of your own can do the same with the same routes ([runtime-openapi.json](runtime-openapi.json)):

| Route | For |
| --- | --- |
| `GET /areas/<area>/work` | the name, the colour, the sign, the text about the data, the contact, and the roles that may read conversations |
| `GET /areas/<area>/chat-agents` | the agents for this person, with `examples`, how long conversations are kept (`keepMs`), and how files are taken (`files`) |
| `GET /areas/<area>/conversations?search=` | the own conversations, and where the words stand in them (`excerpt`) |
| `GET /areas/<area>/starts` | the forms for this person |
| `GET /areas/<area>/runs?own=cases` | the cases in their name |
| `GET /areas/<area>/my-memory` | what agents remember about the person. The routes below it correct, delete and save it |
| `GET /areas/<area>/inbox` | what waits for them. `isTalk` says that it comes from a conversation |
| `GET /areas/<area>/runs/<run>` | one case. `conversation` is the conversation of the caller to which it belongs |

## For developers

- `apps/agent-console/src/work` has the frame, the addresses (`work-pages.ts`) and the pages. What a conversation looks like is in `src/chat/pages`, and the page of a conversation in the Console draws the same.
- **Parts of both fronts.** The inbox, the forms and the story of a run are the ones of the Console. Their links and `address.go` lead to the pages for employees by themselves there: `pathAtWork` in `src/state/address.ts` says which page is which, and where there is none, a link is its words. A new page of the Console that employees need too gets a line there.
- **Words.** Nobody here has heard of a Runtime or a Console. `src/work/words.ts` names the texts of the Console that speak of them, with the ones that stand here instead.
- `src/work/look.ts` makes the roles of the design tokens from the one colour of the company, and changes it only as far as the contrast needs.
- `apps/agent-runtime/src/work-look.ts` has the setting, `routes/work.ts` the route.
- `e2e/work-chat.e2e.ts` and `e2e/work-cases.e2e.ts` walk through all of it at 1440 and 390 pixels. `e2e/support/work.ts` opens the pages, and says where they may lead.
