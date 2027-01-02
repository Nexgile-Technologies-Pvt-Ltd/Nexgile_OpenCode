# Word files and PDFs

How a document, a spec or a page's documents become a Word file or a PDF, and how comments come back from one (SGN-3, #1072), for support and for the web app's help
link. The code is `apps/platform-api/src/specs/doc-files/` (who may ask, what goes in, the job) and
`apps/platform-api/src/doc-files/` (the maker, which knows no database); its API is in
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#word-files-and-pdfs).

## Making one

| Where | What is in the file |
|---|---|
| A document's page: **Download as Word or PDF** in the menu, under **Take it with you** | That document |
| A spec's page: **Download as Word or PDF** beside **Download spec** | The spec's requirements or bugfix, design and tasks documents |
| The Specs, Product and Design pages: **Download as Word or PDF** beside **Download as one file** | The same documents as [the Markdown file](repository.md#download-as-one-file), with the same filter. In a project with [folders](spec-folders.md) each folder is a heading above what is in it, in the contents of a Word file and among the bookmarks of a PDF too |
| A folder of the specification: **Download as Word or PDF** in its menu (⋯), or in **Download** on the page of its index | What is in that folder and in the folders in it |
| A [parity plan](parity.md#export): **Download as Word or PDF** beside **Export CSV** | The plan's numbers, what is open, and every feature and rule with its decision |
| A [plan for a switch-over](switch-over.md), or a run of it: **Download as Word or PDF** on its page | The window, how to reach people, and each step with its time, who does it, how to check it and how to undo it; for a run also what happened and the log |

Everyone who may read the documents can make a file, also of a document that is only shared with them (without the
approvals of its spec). Knowledge notes have no such file, and an
[API contract](api-contracts.md) downloads as the YAML or JSON file it is. The dialog asks for the type (**Word**, to work on it further,
or **PDF**, to read, print or keep) and what to put in beside the text. At first only **Where the code does something else today** is
ticked, for the people of the project: a file about something that the code does as it is written holds the accepted text and nothing else.

In a project with an [old system](old-systems.md) that has rules, the dialog of the requirements and of a feature also names the other file:
**Publish the rules** leads to [the file of the rules alone](publish-old-system.md), each with how sure it is and its lines of code. The step
**Publish** names this one in turn.

| Choice | In a Word file | In a PDF |
|---|---|---|
| **Open comments** | Each open thread as a Word comment on its words, with its answers and, in front, [what is wrong](comments.md#the-kind-of-a-comment) | A number at the words, in the order of the text, which leads to the thread at the end of the file and back |
| **Open suggestions** | Each open suggestion as a tracked change of the person who made it | Added text underlined, deleted text struck through; the first page says so and names who suggested |
| **Approvals** | A table at the end: who approved each phase or step, when, and with which note | The same |
| **Sources** | A table at the end, in the order of the text: where each requirement comes from, with its number and the quoted words. The first row of a requirement has its words, the others its number. Lines of code that were changed since they were read say when, and what they are now | The same |
| **Where the code does something else today** | [What is known](drift-checks.md#in-files) stands right below the words of each such place, and in a table at the end; a line under the title says how many there are. A file without such a place has nothing of it. Not for somebody with whom only the document was shared | The same |

A parity plan and a switch-over have none of these choices: the file is the whole list.

In a project with [variants](variants.md#as-a-file), **Text for** makes the file for one country, customer or edition: the rules
that are not for it are left out, and each value stands in its place. Such a file has no comments or suggestions, which are
about the common text.

A [one-page summary](one-page-summary.md#send-it) has files of its own, as a PDF or for Word: **All on one page, A4** and **All on one page, Letter**. They
hold the text alone, without contents, with narrow margins and in type of 11 points down to 7: the largest that fits. More text than that
is refused with a sentence that says so. The template's header, footer and colours stay, its page size does not. How many lines Word puts on
a page is worked out with the widths of its usual fonts, so with a rare font of a template a last line can still go over. `onePage` of the
API does it for any single document.

A PDF of very much text comes **in volumes**: a zip with several PDFs, each with its own contents and at most about 400 KB of text, some 90
features of twelve requirements. The first page of each says from which to which it goes. The documents of a spec stay together, a link into
another volume leads to the web app, and the tables at the end are about the documents of that volume. The list of a [parity plan](parity.md) is
divided in the same way: a feature stays with its rules. A Word file is always one: 1,000 features take about 10 seconds as a Word file and
a minute as a PDF.

Resolved comments stay out, and so do those [for members only](comments.md#only-for-members): a file goes to people outside. Without **Open suggestions** the text is as if none existed.

The file is made in the background, usually in a few seconds, and the dialog waits for it. You can close the dialog while
a page's documents or a parity plan's list are made: a notification says when the file is ready. A file stays for 7 days, for you alone. A download is refused
once you may no longer read what is in it.

## What is in it

- The title, the project, and the version with whether it is approved. "Approved" and "Not approved yet" stand only on
  documents of a spec whose approvals are on. The first page has the contents with page numbers; Word asks nothing and
  updates them when you press F9. A number can be one off. Where the template has a font of its own for the text, such
  as a house font, or the text is in Hindi, a file of more than about five pages has no numbers there until you press F9.
- The [signatures](signatures.md) of approvals that stand, in a table at the end: name, meaning, date and time, and the text that was
  signed.
- When an agent wrote words of a document in it, the properties of the file say so, for programs: [a program can see that an
  agent wrote it](../agents/written-by-ai.md). Nothing of it is seen in the text.
- Headings, paragraphs, lists, quotes, code, tables, task lists and pictures as Word's own. A component, a data model
  and an integration become tables.
- Mermaid diagrams are drawn as pictures, with their source as the text a screen reader reads: flowcharts, sequence, class, state, entity-relationship and XY charts. Any
  other kind, one with a mistake, or one that takes longer than 5 seconds is there as its source text.
- A table wider than the page gets a page on its side, or a wider one, so every column can be read.
- A picture is at most as large as the page and has its alternative text. Pictures you may not open, or from an
  address outside the organisation, are named in brackets and not loaded.
- Prototypes and videos cannot be shown in either: the file has their name.
- A comment of the Markdown (`<!-- … -->`), such as a template's guidance, is left out.
- Links to another document of the file lead to it, and links to other documents of the project lead to the web app.
- A reference to a file of the code (`#[[file:src/a.ts]]`) is the name of the file in a PDF. A Word file keeps it as the document has it,
  because the file can [come back](#comments-back-from-word).
- Text in Arabic or Hebrew runs from right to left. The language of the file is found from its text, so Word's spelling
  check fits. What the file adds itself, such as "Contents", the version and the approvals, is in English, like the app.

A PDF also has:

- the same headings as bookmarks, the contents with links and page numbers, and links that work between its documents;
- a structure for screen readers: headings, paragraphs, lists, tables with their heading row, pictures with their
  alternative text, the language of each paragraph, and a title that the window shows. It follows PDF/UA-1 (ISO 14289-1),
  the standard for accessible PDF; see [Accessible PDF](#accessible-pdf);
- its own fonts, so it looks the same everywhere. Nothing is loaded from the network when it is made or read;
- the same content each time: the same version of the same documents with the same choices gives the same file, byte for
  byte, apart from the date on its first page.

Known limits of both: the words in a diagram can be in Latin, Greek, Cyrillic, Devanagari, Arabic, Japanese and Chinese letters. The service
has no font for others, such as Korean, Hebrew and Thai, so a diagram with these is there as its source. In the text of
a Word file every script works, because Word brings the fonts.

Known limits of a PDF:

- Its fonts have Latin, Greek, Cyrillic, Devanagari, Arabic, Japanese and Chinese letters (simplified and traditional).
  A document with others, such as Hebrew, Thai or Korean, makes no PDF: the dialog says so, and the Word file can
  still be made. A sign that no font has is a box (□).
- About 500 pages fit in one: a larger one runs out of memory, and the dialog asks for fewer documents.
- Headings that leave out a level (a third level right under a first) get the next level for screen readers and
  bookmarks, and look as they did.
- The heading row of a table that goes over several pages is on each of them, unless it holds a link or a comment.
- In a file whose language runs from left to right, Chrome's PDF viewer copies the words of an Arabic line in the
  opposite order; each word is right, and a search finds it. In an Arabic file the order is right too.

## Comments back from Word

Someone without an account can work on the Word file: comment on it, answer comments, and track changes. Whoever gets
the file back brings that into the document: open the document, open **Comments** in the side panel, choose **From a Word
file…** and pick the `.docx` file (at most 50 MB). It needs the right to comment on the document.

Nothing is written yet. First comes a list:

| In the file | In the list |
|---|---|
| A comment, with its answers | A comment on the same words |
| An answer to a comment that was in the file already | An answer in that thread |
| Text added, deleted or replaced with **Track changes** on | A suggestion of the same change, to accept or reject as any other |
| A space or a line break alone | A suggestion for the words on both sides of it, so that it can be seen |
| A tracked change that no suggestion can hold: in code, in a diagram, a new line of a list, rows of a table (one comment for the rows that stand together) | A comment that says what was changed |
| A paragraph that was split, or joined with the one before it | A comment that says where a new paragraph begins, or begins no more. What was typed there is a suggestion |
| A footnote, and a picture that was added or taken out | A comment that says what it says or shows. The picture itself stays in the Word file |
| A line of the contents that somebody corrected | A suggestion for its heading, as **the text changed since** |
| A tracked change in text that a suggestion of yours adds | A suggestion once yours is accepted. While yours is open, a comment on the whole document that says what was changed and in which text, because a suggestion cannot change another one |

Each one has the author and the date the file gives, the words it is on, and one of three places:

- **found**: the words are where they were. It is ticked;
- **the text changed since**: the paragraph is there, but it is not the one that was sent. The list shows what it says now,
  and the box is not ticked: look at it first;
- **not in the document any more**: it is ticked, and is added as a comment on the whole document with its old words, so
  nothing is lost.

A comment that was resolved in Word is in the list too, and not ticked. **Add** writes what is ticked and nothing else.
A page's file has several documents: each has its own part of the list, and what you add goes to the document it belongs
to. Comments on documents you may not comment on are counted and not shown.

What to know before you add something is said above the list:

- the file was made from another document, or does not say which (its marks are lost when the text is copied into a new
  file). Then its text is compared with the document you have open;
- the document changed since the file was made, with both versions, and more strongly when at least 4 of 10 paragraphs
  are different;
- some paragraphs were changed or taken out without tracking the change: only a person who compares the texts sees what.
  A new paragraph that was added without tracking is not counted, nor is a picture that does not say what it shows;
- changes of formatting are not brought back;
- some of it is in the document already. The same file can be read again: what was added before is not in the list, and
  comments and suggestions of ours that were in the file when it was sent are not either.

What you add is yours: it is written as "<you>, from <name in the file> in Word". The name is only text. It is never matched to an
account, that person gets no message, and an @name in the file mentions nobody. Each comment goes through the same checks as one you write: one that looks
like it holds a password is not added, and the end of the dialog says so.

Refused files: one that is not a `.docx`, one with macros, one that cannot be read, one with more than 1,000 comments and
changes, and one that is too large when it is unpacked: a part beside the text, such as the comments, of more than 20 MB, or
more than 256 MB of text and markup altogether, which is far above any real document.
Nothing in a file is run or loaded from the network, and the file is not kept.

Limits of what can be found:

- A comment on a picture of a diagram, or in the table of a component, becomes a comment on the whole document.
- A comment on the title or the contents goes to the heading it names, as **the text changed since**, or to the whole
  document where there is no such heading, or where the words it is on stand in more than one place.
- A new heading comes back as a paragraph, and a list that was added as paragraphs.
- LibreOffice, Google Docs and Word online save such a file differently. LibreOffice 24.2 was tested; a file saved by Word
  itself was not (#1104).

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

- whether a picture's alternative text says what the picture shows. **Describe the picture** in the editor writes it. A picture without one gets the word "Picture", and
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
