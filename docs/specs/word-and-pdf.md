# Word files and PDFs

How a document, a spec or a page's documents become a Word file or a PDF (SGN-3, #1072), for support and for the web app's help
link. The code is `apps/platform-api/src/specs/doc-files/` (who may ask, what goes in, the job) and
`apps/platform-api/src/doc-files/` (the maker, which knows no database); its API is in
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#word-files-and-pdfs).

## Making one

| Where | What is in the file |
|---|---|
| A document's page: **Download as Word or PDF** in the toolbar | That document |
| A spec's page: **Download as Word or PDF** beside **Download spec** | The spec's requirements or bugfix, design and tasks documents |
| The Specs, Product and Design pages: **Download as Word or PDF** beside **Download as one file** | The same documents as [the Markdown file](repository.md#download-as-one-file), with the same filter |

Everyone who may read the documents can make a file, also of a document that is only shared with them (without the
approvals of its spec). Knowledge notes have no such file, and an
[API contract](api-contracts.md) downloads as the YAML or JSON file it is. The dialog asks for the type (**Word**, to work on it further,
or **PDF**, to read, print or keep) and what to put in beside the text. Nothing is ticked at first: the file holds the
accepted text and nothing else.

| Choice | In a Word file | In a PDF |
|---|---|---|
| **Open comments** | Each open thread as a Word comment on its words, with its answers | A number at the words, which leads to the thread at the end of the file and back |
| **Open suggestions** | Each open suggestion as a tracked change of the person who made it | Added text underlined, deleted text struck through; the first page says so and names who suggested |
| **Approvals** | A table at the end: who approved each phase or step, when, and with which note | The same |
| **Sources** | A table at the end: where each requirement comes from, with the quoted words | The same |

Resolved comments stay out. Without **Open suggestions** the text is as if none existed.

The file is made in the background, usually in a few seconds, and the dialog waits for it. You can close the dialog while
a page's documents are made: a notification says when the file is ready. A file stays for 7 days, for you alone. A download is refused
once you may no longer read what is in it.

## What is in it

- The title, the project, and the version with whether it is approved. "Approved" and "Not approved yet" stand only on
  documents of a spec whose approvals are on. The first page has the contents with page numbers; Word asks nothing and
  updates them when you press F9.
- Headings, paragraphs, lists, quotes, code, tables, task lists and pictures as Word's own. A component, a data model
  and an integration become tables.
- Mermaid diagrams are drawn as pictures, with their source as the text a screen reader reads: flowcharts, sequence, class, state, entity-relationship and XY charts. Any
  other kind, one with a mistake, or one that takes longer than 5 seconds is there as its source text.
- A table wider than the page gets a page on its side, or a wider one, so every column can be read.
- A picture is at most as large as the page and has its alternative text. Pictures you may not open, or from an
  address outside the organisation, are named in brackets and not loaded.
- Prototypes and videos cannot be shown in either: the file has their name.
- Links to another document of the file lead to it, and links to other documents of the project lead to the web app.
- Text in Arabic or Hebrew runs from right to left. The language of the file is found from its text, so Word's spelling
  check fits.

A PDF also has:

- the same headings as bookmarks, the contents with links and page numbers, and links that work between its documents;
- a structure for screen readers: headings, paragraphs, lists, tables with their heading row, pictures with their
  alternative text, the language of each paragraph, and a title that the window shows. It follows PDF/UA-1 (ISO 14289-1),
  the standard for accessible PDF; see [Accessible PDF](#accessible-pdf);
- its own fonts, so it looks the same everywhere. Nothing is loaded from the network when it is made or read;
- the same content each time: the same version of the same documents with the same choices gives the same file, byte for
  byte, apart from the date on its first page.

Known limits of both: the words in a diagram can be in Latin, Greek, Cyrillic, Devanagari, Arabic and Japanese letters. The service
has no font for others, such as Korean, Hebrew and Thai, so a diagram with these is there as its source, and a Chinese
character that Japanese does not use is an empty box in a diagram. In the text of a Word file
every script works, because Word brings the fonts.

Known limits of a PDF:

- Its fonts have Latin, Greek, Cyrillic, Devanagari, Arabic and Japanese letters. A document with others, such as Hebrew,
  Thai, Korean or a Chinese character that Japanese does not use, makes no PDF: the dialog says so, and the Word file can
  still be made. A sign that no font has is a box (□).
- About 500 pages fit in one: a larger one runs out of memory, and the dialog asks for fewer documents.
- Headings that leave out a level (a third level right under a first) get the next level for screen readers and
  bookmarks, and look as they did.
- The heading row of a table that goes over several pages is on each of them, unless it holds a link or a comment.
- In a file whose language runs from left to right, Chrome's PDF viewer copies the words of an Arabic line in the
  opposite order; each word is right, and a search finds it. In an Arabic file the order is right too.

## The organisation's template

By default a file has a plain look. An Owner or Admin of the organisation can upload a Word file (`.docx` or `.dotx`, at
most 10 MB) in **Project settings**, **Templates**, **Word template**. A PDF takes its page, the colours of its text and
headings, and its header and footer from it: words, page numbers and pictures, at the left, in the middle or at the
right. Its fonts stay ours, because the template only names its own. Every Word file of the organisation then uses:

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

## Accessible PDF

Each change of the code is checked with [veraPDF](https://verapdf.org), the open checker of the PDF Association, on ten
made-up documents and one with every kind of block, comments, tables at the end and a template with a logo
(`__tests__/pdf.test.ts`; cloud-ci runs it). All of them pass PDF/UA-1. A checker cannot judge everything the standard
asks for. A person decides these, and they depend on the document:

- whether a picture's alternative text says what the picture shows. A picture without one gets the word "Picture", and
  a diagram gets its source, which is complete but long to listen to;
- whether the headings and the order of the text make sense;
- whether colour alone carries a meaning. Ours never does: a suggestion is underlined or struck through, a comment has a number.

## How a PDF is made, and why

Three ways were measured on 22 December 2026 with the ten documents of `__tests__/ten-documents.ts` (German, Arabic,
Japanese, three languages in one, design tables with a diagram, tasks, wide tables, links and lists, odd things, a
hundred pages), on a machine with 4 cores:

| | Typst (chosen) | A browser (Chromium 1243, print to PDF) | pdfkit (a short program written for the comparison) |
|---|---|---|---|
| What it is | A typesetter as WebAssembly in the maker's process | A browser started for each file | A library that draws at positions we work out |
| Added to the service's image | 30 MB (28 MB, and 2 MB of fonts) | 280 MB (the smallest build, without its system libraries) | 1 MB |
| Size of a short file | 35 to 60 KB | 20 to 151 KB | 9 to 28 KB |
| Size of the hundred pages | 1.7 MB | 1.6 MB | 0.5 MB |
| Time for a short file | 0.2 to 0.45 s with the fonts | 0.1 to 0.2 s, and 0.06 s to start | 0.06 to 0.2 s |
| Time for the hundred pages | 1.8 s | 0.8 s | 0.6 s |
| PDF/UA-1 by veraPDF | 10 of 10 pass | none passes | 4 of 10 pass |
| Words read back | all | all but those of the wide tables, which are cut off at the edge (165 of 195) | all but some: letters without a font, and signs between scripts |
| The same bytes twice | yes | no (the time is in the file) | only when the time and the id are set |

- **The browser** makes good text in every script. Its faults: the header and footer are in the structure of no element
  and the file does not say that it follows PDF/UA (each of the ten fails on both); list and link structure fails in
  five and three of them; no page numbers in the contents; a table wider than the page is cut. Putting these right means
  changing the file afterwards. It is also a second browser to keep safe and up to date, and it would open people's
  documents.
- **pdfkit** has the parts of a tagged file, but every decision is ours: tables, page breaks, line breaks in Japanese,
  the order of mixed Arabic and Latin text, a font for each letter. That is a typesetter to write and maintain, and
  what was written for the comparison still had missing letters, or faults in its fonts or structure, in six of ten.
- **Typst** has all of that built in, writes tagged PDF by itself, starts no program and opens no connection. Its
  faults, and what the maker does about them (`pdf-finish.ts`, `pdf-look.ts`): this build does not write the mark of
  PDF/UA, the document's properties or the setting that shows the title, so they are added at the end of the file; and
  with Noto's Arabic font the text is read back with letters twice, because that font draws a letter and its dots apart,
  so Arabic is set in Amiri. Its version is fixed in `package.json`: a new one is tried with the tests above first.

The Word template is no Typst template, so only what is listed under
[The organisation's template](#the-organisations-template) is taken over.

## For operators

- The kill switch is `specs.document_files` ([kill-switches.md](../runbooks/kill-switches.md)): no new files and
  templates; files that are made can still be downloaded.
- Each file is made by a child process (`maker.ts`) with an empty environment, 10 minutes and 1 GB of memory, one at a
  time per instance of the service. What it prints on an error may quote a document, so it is dropped: the job's log line
  has the reason as a code and the file's id.
- The limits are in [limits.md](../cloud/limits.md) (owner SGN-3).
- A file is recorded in the activity and the audit log as `specs.document_file.made` (what it is of, the format, what was
  included and how many documents, never a title), a template as `specs.word_template.changed` and `.removed`.
