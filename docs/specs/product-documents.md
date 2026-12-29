# Product and steering documents

The documents a project keeps next to its specs: what the product is for, who uses it, how success is measured, what
it must not do, and the rules a coding agent follows in this code base. They are edited together like specs, and the
repository export (SPC-13) writes each one to `<steering_root>/<name>.md`, where the desktop agent reads it as a
steering file. The web side is `apps/web/src/specs/product-docs/`; the API is the "Product and steering documents"
section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#product-and-steering-documents) (SPC-08).

## The Product page

A project's page **Product** (`/o/<org>/specs/<KEY>/product`) lists its documents in two parts, **Product documents**
and **Steering**, each with its file name, inclusion and the characters it adds to a chat, and says how many
characters the **Always** documents add to every chat. People who may create specs (Editors and above) see
**Set up product documents** while the project has no product document (it may have steering files that came from its
repository), and **New document** (kind, title and name, the name being
its file name). A taken name is said under the name; the new document opens on its page. When the documents cannot be
read (the database down) the page says Specs are not available with **Retry**.

When a goal in one of the documents begins with an ID (`GOAL-3: …`), **Goals** stands above the lists: it leads to the
requirements that serve each goal ([goals.md](goals.md)).

## The starter set

**Set up product documents** creates the seven documents below that the project does not have yet; a second click
creates nothing. Each starts with its front matter, so its exported file is a valid steering file from the first day.

| Name | Kind | Title | Sections | Inclusion |
|---|---|---|---|---|
| `product` | steering | Product | Purpose, Users, Key features, Goals and non-goals | `always` |
| `tech` | steering | Technology | Stack, Commands, Conventions | `always` |
| `structure` | steering | Project structure | Top-level layout, Where things go | `always` |
| `problem` | product | Problem and goals | The problem today, Who has it, What changes when it is solved, Goals for this release | `manual` |
| `users` | product | Users and journeys | Kinds of users, Main journeys, What each one needs | `manual` |
| `measures` | product | Measures of success | a table: Measure, Today, Target, How it is measured | `manual` |
| `constraints` | product | Constraints and non-goals | Technical constraints, Rules and policies, Non-goals | `manual` |

The three steering documents use the desktop's own headings (its `renderProductDoc`, `renderTechDoc` and
`renderStructureDoc`), without the desktop's note that a draft was written from the project's files. The templates are
`STARTER_PROJECT_DOCS` in `packages/spec-model/src/project-docs.ts`, so the desktop can offer the same set. A
project can replace each starter's text with its own under **Settings**, **Templates** ([templates](templates.md)).

## Names

A document's name is its file name in the repository without `.md`: 1 to 64 lower-case letters, digits and dashes,
starting with a letter or digit (the spec name rule). **New document** makes it from the title until you write one of
your own. It is unique in the project across product and steering documents, and cannot be `design-<name>` while a system
design document called `<name>` exists, since that is the file the design document exports to. A deleted document keeps
its name for 30 days. Once the document has been exported, its name cannot change ("This document has been exported, so
its name is its file name in the repository and cannot change."); its title can. When somebody renames a document
that other people have open, their page follows it to its new name.

## Front matter: when agents read a document

The section **Front matter** beside the document sets the four fields the desktop reads:

| Field | What it does |
|---|---|
| Inclusion | **Always**: in every chat. **File match**: in chats that work on files matching its patterns. **Manual**: only when a chat names it with `#name`. **Auto**: the agent reads the description and decides. |
| File patterns | One glob per line, such as `src/**/*.ts`. Required for File match. |
| Description | What the document is about. Required for Auto. |
| Name | The `#name` a chat uses for it, when that is not its file name. |

- Inclusion is written when you choose it; the other fields when you leave them (or press Enter in Name). Each change
  is an ordinary edit: the others see it at once and Ctrl+Z undoes it. A field missing for the chosen inclusion is
  shown in red under it, and the change is still written, so the checks can warn about it too.
- Keys the panel does not know (such as `owner: platform-team`), their order and comments stay as they were.
- The front matter is shown beside the document, under Connections, but cannot be typed into there as text: an edit that would change it is
  refused with "Change the front matter beside the text, under Front matter." Select all and type replaces the text below it, and
  the front matter stays as it is.
- In Suggesting the fields are read only: front matter cannot be suggested. Switch to Editing, or ask someone who can
  edit.
- Front matter over 16 KB, or with an alias chain (anchors that expand into many copies), is "too large or complex to
  edit here": it stays as written, and the panel offers **Replace with these fields**, which writes new front matter
  with only the four fields (its other keys and comments are removed). The server reads such front matter no further
  than its `inclusion:` line.
- An inclusion that is none of the four (`Manual` with a capital, an empty value) is read by the desktop as Always.
  The section then shows no inclusion chosen and says what is written; choosing one, Always too, writes it. The section **Checks**
  lists it as `SPEC_FRONT_MATTER_INCLUSION` on its line.
- Front matter is text the people in the document share, and the section changes it a whole line at a time. A change made
  offline is sent when the connection is back and merges with what others did meanwhile: changes to different fields
  both stay. When two people change the same field at once (one of them offline, say), both lines are kept, so the
  key is there twice or the two lines run together: front matter that is not valid YAML, which this section and **Checks**
  say. **Replace with these fields** then writes the four fields as shown. A line is never a mix of two people's
  letters, such as `inclusion: manualuto` from Manual and Auto.

## Size

- A product or steering document holds at most 256 KB of Markdown, so the desktop never cuts an exported file. Past
  it the status line says "This document reached its size limit (256 KB)", further growth is refused, and the stored
  text stays at the last version within the limit; deleting text is always possible. A paste that would pass the
  limit is refused.
- The desktop adds an **Always** or **File match** document to a chat and keeps its first 16,000 characters. Above a
  longer one the page says "Only the first 16,000 characters reach the agent in a chat. This document has …". Manual and
  Auto documents are read only when asked for.
- A project holds at most 200 product and steering documents.

## Who can do what

Everyone in the project reads these documents. Editors and above create them, set up the starter set, rename them and
change their text and front matter; Admins and Owners delete them. **Rename** and **Delete** are at the top of the
document's page, beside its file name. A deleted document closes for everyone, and Admins and Owners can
[restore it for 30 days](getting-started.md#rename-delete-and-restore-a-spec-or-a-document). Commenters suggest changes
to the text. The `specs.enabled` switch turns all of it off for an organisation.
