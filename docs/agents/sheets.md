# Charts, tables, documents and pages beside a chat

An agent that people [talk with](conversations.md) can put something beside the chat: a chart of the turnover, a table to look things up in, a report, a page. People ask for changes in words, and each change is a new version. The versions before stay. In the format and in the addresses such a thing is called a **sheet**.

A program makes the numbers, not the model. The agent says which fields of a source belong into which column, and the program takes them from what the run has read. So a chart shows what the business system said, to the cent.

## Switch it on

1. **The area has chats**: `features: [chat]` in the [settings of the area](runtime.md), or the page **New parts** of the area.
2. **The agent may put something there**: `chat.sheets` in the [file of the agent](package-format.md#agents) names the kinds. Without this field the agent answers in words, as before, and no part of a page looks different.

```yaml
chat:
  open_to: [role:employee]
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR } }
  sheets: [chart, table, document]
```

| Kind | What it is | What people save it as |
| --- | --- | --- |
| `chart` | Columns, bars, a line, an area, a pie or points, with the table of its numbers below it | PNG, PDF, SVG, Excel, CSV |
| `table` | Lines that people search, filter and sort | Excel, CSV |
| `document` | A text with headings, lists and tables | Word, PDF, HTML, Markdown |
| `page` | A page in HTML with its own look, [closed](#pages) | HTML, print |
| `diagram` | A drawing [made from a text](#diagrams): a flow, a sequence, states, classes, entities | PNG, SVG, the text |
| `picture` | A picture that lies with this conversation already | The picture |
| `code` | A text of code, or of a file such as JSON | The text |

PDF needs the program that turns pages into PDF ([Files that a step writes](written-files.md)). Without it, the pane says so and offers Word and the printer.

The PDF of a chart is a picture on a page. A screen reader reads its title, its numbers and where they come from, in the language of the page.

The example package `turnover` (`packages/agent-spec/fixtures/v1/turnover`) shows all of it. [On a developer's machine](local-stack.md#a-chart-beside-the-chat) it runs with a made-up finance system and a model that follows a script, without a key.

## Beside the chat

- When an answer has made a sheet, it stands beside the conversation. On a screen without room for both, the answer shows a card, and the sheet opens from below when somebody presses it. Nothing covers what a person reads or writes.
- Above the field for the next message stands what the agent sees with it: **The agent sees "Turnover by month", version 2, as you have it open.** "Make the lamps blue" is about this sheet, and a new version is made from this version, also when it is an older one.
- A table that the person has filtered goes along as the person sees it: "How much is that together?" is about the lines that are left.
- **Version 2 of 4**: the arrows go back and forward. **Compare** says what is different between two versions: cells, lines and columns of a table, words of a text, the look of a chart. It begins with the version from which this one was made.
- What is in a chart keeps its colour in the next version, also when others beside it go or come. The agent changes a colour when somebody asks for it. When several get the same one ("make the bars blue"), each next one has a darker shade of it, and a lighter one where the page is dark.
- The address of the page names the sheet (`?sheet=1&version=2`), so whoever may read the conversation can keep it.
- While somebody writes in a sheet, a new one does not come in its place. It says that it is ready.

## Where the numbers come from

The agent has two tools, `show-sheet` and `read-sheet`. Both change nothing in a business system, and no approval is asked for them.

For a chart and a table the agent names a source that it has read (`[source 1]`), the field for each column, and what a program works out: a sum, an average, a count, the least, the most. It can put days into weeks, months, quarters and years, give each product a column of its own, and leave lines out. Under the sheet stands **From "List the turnover" in Ledgerly, read 4 January 2027, 09:02**.

**Rows of Excel and of Google Sheets** (`read-rows`, `read-cells`, `find-row`) are entries like those of every other source: the fields have the names of the first row that was read. When this row has no names, such as in a part out of the middle of a table, the columns are called "Column 1", "Column 2", or with `read-cells` by their letters. So let the agent read from the row with the names.

Numbers that stand only in a text can be written by the agent itself. Then each one is compared with what the run has read, and one that does not stand there is refused, with its cell. The pane says that they were written out of a text.

The name of a source is written as the package names the read, with what was asked for. A press on it opens the source, as the number in the answer does.

A sum of columns with different units is refused, and so is a pie with a number below zero: the agent hears why and chooses another form.

> **Who sees the numbers.** The agent can read with the access of the company what an employee does not see by themselves. The answer names such a source and does not show it. A sheet is a part of the answer, as its words are: what the agent puts there, the person sees. So `chat.sheets` is a decision of whoever writes the package, as `open_to` is. An agent that must not tell a number must not be able to read it.

## By hand

**Change by hand** changes a cell of a table or a chart, the text of a document, a page, a diagram or code, and the name of the sheet. The change is a version of its own. It says who made it, and a changed cell shows what was read before.

- The agent hears with the next message what the person has changed.
- When the agent reads the source again, the changed cells stay, as long as their line is still there. When a line is gone, the sheet says so.
- When another version has come in between, for example from a second window, nothing is written over: the page says that there is a newer one.
- When the answer to **Save** gets lost, the page finds out by itself whether the version is there.

## Pages

A model can be talked into writing a page that sends something away. So a page is closed twice:

1. **Before it is kept**, a program takes out everything that is not on a list: scripts, forms, frames, links that lead away, pictures and styles from another address, everything that covers more than the page itself. What was taken out is named under the page, and the agent hears it too.
2. **Where it is shown**, it stands in a frame without scripts, without cookies and without an origin of its own. The answer of the Runtime carries the policy `sandbox; default-src 'none'` with it. Whoever opens the address by itself gets a file.

A page that says nothing about its letters is shown in plain ones, on white in the dark too, because it is made for paper as well.

`apps/agent-console/e2e/sheet-pages.e2e.ts` tries 40 ways out of such a page, in a real browser. Each of them works in an open page, and none beside a conversation.

## Diagrams

The agent writes a diagram as [Mermaid](https://mermaid.js.org/intro/syntax-reference.html): `graph`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram` or `erDiagram`. The Runtime draws it, so the text runs in no browser. When it has a mistake, the agent hears the line and tries once more. When that fails too, the sheet shows the text and says what is wrong with it.

## In Teams, Slack and Telegram

A [chat program](channels.md) has no room beside a chat. The answer comes with its words, and below it a link leads to the sheet in the Console: **Open in the Console** for one, and a button with the name of each when there are several, at most six. Whoever follows it signs in to the Console and sees the sheet in the same conversation, in the version of that answer. Nobody else gets in with it. The numbers and the text of a sheet do not go to the chat program, not as a picture either.

## In Studio

Whoever [tries a draft](try-a-draft.md) has the same pane beside the chat: versions, comparison, changes by hand, the large view, search and filter. This is what is different there:

- **A sheet is loaded when somebody opens it.** The answer has only its name, its kind and its version. When it could not be loaded, the pane says so and offers to try again.
- **A change by hand goes along with the next message.** Until then it waits in the page, and stands as a version of its own. When the message is refused, it waits again. When the agent has made another version meanwhile, the change comes after it.
- **Files.** The Runtime makes Word, Excel and the PDF of a document, and Studio has none of these. It saves a table as CSV, a chart as PNG, PDF or SVG, a document as Markdown or HTML, and prints.
- **Several models** each have their own sheets.
- What a try has made is deleted with it, after 30 days at the latest.

## What is kept, and for how long

Every version is whole, and is encrypted with the key of the case, as the messages are ([the table](database.md)). A sheet lives as long as the message that it belongs to: `conversations.messageDays` of the [settings of the area](area-settings.md) and `keep` of the agent hold for it, and so does the deletion of a conversation or of a case. A version by hand belongs to the last message before it.

The [record](record.md) has an event `sheet.made` for each version of the agent, with its number, its kind, its size and its digest, and no title and no content. The export of a case has every version in it. When a person saves [their conversation](conversations.md#what-a-person-takes-along) as JSON, every version of each sheet is in it. The file to read (Markdown) names the version that each answer has made, and has the newest one of each sheet whole at its end.

[Rules for content](content-checks.md) look at a sheet as they look at an answer. What they hide or refuse in an answer, they hide or refuse there.

| Limit | How much |
| --- | --- |
| Sheets of one conversation | 50 |
| Versions of one sheet | 200 |
| One version | 2 MB |
| A table | 10,000 lines, 40 columns, 2,000 letters in a cell |
| A chart | 12 lines or kinds of columns |
| The text of a diagram | 50,000 letters |
| Cells changed by hand in one sheet | 1,000 |

## Programs

The routes are in the [description of the API](runtime-openapi.json) under `conversations.sheets`, `conversations.sheet`, `conversations.sheet_shown`, `conversations.sheet_file` and `conversations.change_sheet`. For whoever may read what other people say ([Conversations](conversations.md)) there are the same ones under `all-conversations`. A message can say which sheet the person has open: `sheet: { sheet, version, view }`.

An answer names its sheets as parts `{ "type": "tool", …, "sheet": { "sheet": 1, "version": 2 } }`.

## For developers

- `packages/agent-spec/src/sheets` holds everything that is worked out without a program around it: what a sheet holds, how numbers are taken from a source, how a table is filtered, where the marks of a chart stand, and what two versions have in common. It runs in the Runtime and in a browser.
- `packages/agent-runtime/src/agent-step/sheet-step.ts` is the step of the two tools. `src/sheets/page.ts` cleans pages, `draw.ts` draws diagrams, `file.ts` makes the files of Office. `src/conversations/sheets.ts` is what the routes and the steps ask, `src/conversations/sheet-as-markdown.ts` writes one into the file to read, and `src/store/conversation-sheets.ts` has the SQL.
- `packages/diagram-source` reads the text of a diagram, for the Runtime as for Specs.
- `packages/agent-picture/src/sheets` is the pane. It asks nobody: whoever shows it hands in the words and what it does (`SheetHost`). The Console does so in `apps/agent-console/src/chat/pages/SheetPanel.tsx`, and Studio in `apps/web/src/studio/try/chat/SheetPanel.tsx`.
- Between a Runtime and Studio, a sheet goes over [their connection](connect-studio.md) in the shapes `TrySheetAbout`, `TrySheet` and `TrySheetsOfPerson` of `packages/agent-spec/src/studio-link/tries.ts`. A version by hand goes back with the message that comes next.
- `infra/dev/made-up-turnover.ts` plays the agent of the example for a walk by hand. A model that follows a script stands in `apps/agent-runtime/src/__tests__/sheets-desk.ts` for the tests in a browser.
