# Document templates

Every document a Specs project makes starts from a text: a new spec's `requirements.md`, `design.md` and `tasks.md`,
each starter product and steering document, each scope of system design document, and a work item's description.
Built in, that text is the code's own (`packages/spec-model`). A project can replace each one with its own text, and
an organisation can set the text its new projects start with (DOC-5, #702). The API is the "Document templates"
section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#document-templates).

## Where to change them

Open the project, then **Settings**, **Templates**. Everyone with a role on the project sees the tab and can read each
template; the project's Owners and Admins (and the organisation's Owners and Admins, who are at least Admin on every
project) can change them. Everyone else sees the text read-only, with a line that says who may change it.

The list on the left groups the templates: **Spec documents**, **Product and steering documents**, **System design
documents** and **Work items**. A template the project has changed is marked **Edited**; one with changes you have
not saved yet is marked **Unsaved**, and keeps them while you look at another template.

- **Save template** stores the text. Documents created afterwards start from it; documents that exist keep their text.
- **Discard changes** goes back to the stored text.
- **Reset to built-in**, confirmed with **Reset and lose this template**, removes the project's text, so the next new document starts from the
  code's text again. The text box then shows the built-in text.

The text is plain Markdown in a text box, not a co-edited document: two people saving one template at once keep the
last save. A template is up to 256 KB; the work item template is up to 16 KB, the size of a work item's Purpose
section. Under the box, a line shows the size and the limit; past the limit it turns red and **Save template** is turned
off, and the server refuses a longer text too (422 `limit_reached`).

## Placeholders

A template may hold two placeholders, filled in when a document is made from it:

| Placeholder | Becomes |
|---|---|
| `{{title}}` | the new document's title: the spec's name, the product, steering or design document's title, the work item's title |
| `{{description}}` | the description given when the spec was created, trimmed; empty when none was given (and in documents other than a spec's) |

Each placeholder is replaced wherever it appears, and nothing else in the text changes: a title holding `$` or
`{{description}}` is copied as it is. A template without placeholders is copied as it is.

## The templates

| Template | Used by |
|---|---|
| Requirements (`spec-requirements`) | `requirements.md` of a new feature spec |
| Design (`spec-design`) | `design.md` of a Requirements-First feature spec |
| High-Level Design, Low-Level Design (`spec-design-high-level`, `spec-design-low-level`) | `design.md` of a Design-First spec of that level |
| Tasks (`spec-tasks`) | `tasks.md` of a feature spec |
| Bug report, Fix design, Fix tasks (`spec-bugfix`, `spec-bugfix-design`, `spec-bugfix-tasks`) | the three documents of a bug spec |
| Steering: Product, Technology, Project structure (`steering-product`, `steering-tech`, `steering-structure`) | the starter steering documents, from **Set up product documents** or **New document** with that starter |
| Problem and goals, Users and journeys, Measures of success, Constraints and non-goals (`product-*`) | the starter product documents, the same way |
| System overview, Service, Module, Decision (`system-design-*`) | a new system design document of that scope; a Decision's template may hold `{{today}}`, the day the document is made (DOC-3) |
| Work item description (`work-item`) | the Purpose of a new work item created without one |

The built-in text of each is exactly what the code writes when a project has no template of its own, with the
placeholders where the title and the description go, so a project that never edits a template sees no change. The
work item template has no built-in text: a work item starts with an empty description, as before. Work items created
from the lines of `tasks.md` keep their own text and do not use it.

A product or steering document created with **New document** and no starter starts from its own text as before. A
system design document of one of the project's own categories starts from that category's starting text, set under
**Design categories** ([design documents](design-documents.md#categories)), not from a template.

## Organisation templates

An organisation's Owners and Admins see a choice above the list on the Templates tab: **This project** or
**The organisation (for new projects)**. An organisation template is copied into every project created afterwards, when it is
created, and becomes that project's own template, which the project's Admins can change or reset. Projects that exist
are not changed, and changing or resetting the organisation's template later does not change the projects that copied
it. Every member of the organisation may read the organisation's templates.

## Activity and audit

A project's changes are in its **Activity** and the audit log: `specs.template.updated` (the type and its size),
`specs.template.reset` and, when a project is created with the organisation's templates, `specs.template.copied` (how
many). The organisation's changes are in the audit log as `specs.org_template.updated` and
`specs.org_template.reset`. None of them holds the text.
