# Word files

How a document, a spec or a page's documents become a Word file (SGN-3, #1072), for support and for the web app's help
link. The code is `apps/platform-api/src/specs/doc-files/` (who may ask, what goes in, the job) and
`apps/platform-api/src/doc-files/` (the maker, which knows no database); its API is in
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#word-files).

## Making one

| Where | What is in the file |
|---|---|
| A document's page: **Download as Word** in the toolbar | That document |
| A spec's page: **Download as Word** beside **Download spec** | The spec's requirements or bugfix, design and tasks documents |
| The Specs, Product and Design pages: **Download as Word** beside **Download as one file** | The same documents as [the Markdown file](repository.md#download-as-one-file), with the same filter |

Everyone who may read the documents can make a file, also of a document that is only shared with them (without the
approvals of its spec). Knowledge notes have no Word file, and an
[API contract](api-contracts.md) downloads as the YAML or JSON file it is. The dialog asks what to put in beside the text. Nothing is ticked at first: the file holds the accepted text and nothing else.

| Choice | What it adds |
|---|---|
| **Open comments** | Each open thread as a Word comment on its words, with its answers. Resolved ones stay out |
| **Open suggestions** | Each open suggestion as a tracked change of the person who made it. Without it, the text is as if none existed |
| **Approvals** | A table at the end: who approved each phase or step, when, and with which note |
| **Sources** | A table at the end: where each requirement comes from, with the quoted words |

The file is made in the background, usually in a few seconds, and the dialog waits for it. You can close the dialog while
a page's documents are made: a notification says when the file is ready. A file stays for 7 days, for you alone. A download is refused
once you may no longer read what is in it.

## What is in it

- The title, the project, and the version with whether it is approved. "Approved" and "Not approved yet" stand only on
  documents of a spec whose approvals are on. The first page has the contents with page numbers; Word asks nothing and
  updates them when you press F9.
- Headings, paragraphs, lists, quotes, code, tables, task lists and pictures as Word's own. A component, a data model
  and an integration become tables.
- Mermaid diagrams are drawn as pictures: flowcharts, sequence, class, state, entity-relationship and XY charts. Any
  other kind, one with a mistake, or one that takes longer than 5 seconds is there as its source text.
- A table wider than the page gets a page on its side, or a wider one, so every column can be read.
- A picture is at most as large as the page and has its alternative text. Pictures you may not open, or from an
  address outside the organisation, are named in brackets and not loaded.
- Prototypes and videos cannot be shown in Word: the file has their name.
- Links to another document of the file lead to it, and links to other documents of the project lead to the web app.
- Text in Arabic or Hebrew runs from right to left. The language of the file is found from its text, so Word's spelling
  check fits.

Known limits: the words in a diagram can be in Latin, Greek, Cyrillic, Devanagari, Arabic and Japanese letters. The service
has no font for others, such as Korean, Hebrew and Thai, so a diagram with these is there as its source, and a Chinese
character that Japanese does not use is an empty box in a diagram. In the text itself every script works, because Word brings the fonts.

## The organisation's template

By default a file has a plain look. An Owner or Admin of the organisation can upload a Word file (`.docx` or `.dotx`, at
most 10 MB) in **Project settings**, **Templates**, **Word template**. Every Word file of the organisation then uses:

- its **styles**. Word's own names count, whatever language Word is in: Normal, Title, Subtitle, Heading 1 to 9, TOC
  Heading, TOC 1 to 3, List Paragraph, Quote, Hyperlink, Header, Footer. These names of ours can be added to change the
  parts Word has no style for:

  | Style | Kind | Used for |
  |---|---|---|
  | `Nexgile Code` | paragraph | Code and diagrams shown as source |
  | `Nexgile Code Text` | character | `Code` inside a sentence |
  | `Nexgile Task` | paragraph | A task with its box |
  | `Nexgile Note` | paragraph | Lines such as "Requirements: 1.1" and the name of a prototype |
  | `Nexgile Table` | table | Tables |
  | `Nexgile Table Text` | paragraph | The text in a table |

- its **page**: size and margins of its last section;
- its **header and footer**, with their pictures. These words in them are filled in: `{{title}}`, `{{project}}`,
  `{{version}}`, `{{state}}`, `{{date}}` and `{{label}}`. Without a footer in the template, a file gets page numbers.

A style the template lacks is no problem: the built-in one takes its place, based on the template's Normal. After the
upload the page lists which these are.

Nothing else of the uploaded file is kept: not its text, comments, properties or custom data. Pictures, objects and
fields that would load something from outside are taken out, and a file with macros is refused. The template of an
organisation is read in a process of its own, with no access to anything else.

## For operators

- The kill switch is `specs.document_files` ([kill-switches.md](../runbooks/kill-switches.md)): no new files and
  templates; files that are made can still be downloaded.
- Each file is made by a child process (`maker.ts`) with an empty environment, 10 minutes and 1 GB of memory, one at a
  time per instance of the service. What it prints on an error may quote a document, so it is dropped: the job's log line
  has the reason as a code and the file's id.
- The limits are in [limits.md](../cloud/limits.md) (owner SGN-3).
- A file is recorded in the activity and the audit log as `specs.document_file.made` (what it is of, the format, what was
  included and how many documents, never a title), a template as `specs.word_template.changed` and `.removed`.
