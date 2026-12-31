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
not saved yet is marked **Unsaved**, and keeps them while you look at another template or another page. The browser asks
before you reload or close the page with such changes.

- **Save template** stores the text. Documents created afterwards start from it; documents that exist keep their text.
- **Discard changes** goes back to the stored text.
- **Reset to built-in**, confirmed with **Reset and lose this template**, removes the project's text, so the next new document starts from the
  code's text again. The text box then shows the built-in text.

The text is plain Markdown in a text box, not a co-edited document. When somebody else saved the template since you
opened it, **Save template** saves nothing and says so; your text stays in the box, and pressing it again replaces theirs.
**Discard changes** shows their text. A template is up to 256 KB; the work item template is up to 16 KB, the size of a work item's Purpose
section. Under the box, a line shows the size and the limit; past the limit it turns red and **Save template** is turned
off, and the server refuses a longer text too (422 `limit_reached`).

## The page of a feature

Behind the switch [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth), which is off at first (DPH-2, #2237). While it is off,
the page above is as described, and a new feature starts with [five sections of its own](features.md#the-features-page).

With it, **Settings**, **Templates** has a tab for each kind of page, in the order in which people write them: **Product page**,
**Feature**, **Change** (the documents of a spec, with the writing standard above them), **Design**, **Work item** and **Test**. The tab is
in the address (`?tab=feature`). Beside the tabs, an organisation's Owners and Admins choose **This project** or **The organisation**.
Test cases have no template: their tab leads to the skill that says how the agent writes them. The Word template is on the first tab.

The tab **Feature** holds the page that each new feature starts with, whoever makes it: a person with **New feature**, a program over
the [MCP server](mcp.md), the agent in a chat, a run that reads an old program, and a page published from a private area. Ours has five sections:

| Section | What goes in it |
|---|---|
| Overview | Who uses it, what for, and where it starts |
| Words | Terms that a reader could take another way |
| Requirements | One part like the example for each thing that somebody can do: a number that never changes, a user story, and acceptance criteria |
| Rules | Limits, amounts, times and rights that hold for all of them |
| Not part of this | What a reader might expect and will not find |

- **Which text counts**: the project's own, else the organisation's, else ours in the project's language (English, German or French). It is looked
  up when a page is made, so a text of the organisation also reaches the projects that it had before. A page that exists never changes
  when a template does.
- **Page** and **Markdown** show the same text. In **Page** you write as in a document; lines that you do not touch stay as they were typed.
- `{{title}}` becomes the feature's name and `{{prefix}}` the letters in the numbers of its requirements, a prefix that no other document of the
  project has. Nothing else is filled in.
- **What a page made from it will lack** is said under the text while you write, and keeps nobody from saving: no section for requirements
  (nothing on the page is counted, checked or tested as one), a placeholder that nothing fills in, a broken table, a requirement number that
  would be the same on each page. **Show the line** goes there.
- **Try it with a made-up feature** shows the page that the text makes, also before it is saved. Nothing of it is stored.
- **Take back our text** asks again first. In a project whose organisation has a text, that one comes back. When somebody saved another text
  meanwhile, that one stays and is shown: nobody takes back a text that they have not seen.
- **A text that is not saved** waits in the tab for the person who wrote it, also after a reload and when the sign-in ended by itself. Signing
  out takes it away.
- It holds up to 32 KB, less than the others: the agent reads it before each page that it writes.

What the agent writes is put into the form of the template: its sections in the template's order under the template's headings, the ones that it
left out with their line of guidance, and a section of its own after the one that it followed. The agent is told what was added or renamed. A page
that a person wrote, as one of a private area, keeps every line and its own headings; only missing sections are added.

## Writing standard for requirements

Above the list, **Writing standard for requirements** (GRN-9, #692) sets how the project's new requirements documents
are written. Everyone in the project sees it; the project's Owners and Admins change it and press **Save writing
standard**.

- **Requirement IDs**: **Numbered** (`### Requirement 3: …`, criteria `3.1`, `3.2`), as before, or **Stable IDs**
  (`### REQ-CHK-003: …`, criteria `AC-CHK-003.1`, `AC-CHK-003.2`). A stable ID never changes once given: a requirement
  moved above another keeps it, and a new requirement takes the next free number, the highest written plus one. The
  prefix names the feature; a new spec's comes from its name (`Checkout` gives `CHK`, `Password reset` gives `PR`,
  `2FA setup` gives `FS`; only the letters A to Z count, so a name without any gives `SPEC`), and people may change it
  in the document before anything cites it. The grammar, the checks and the traceability read
  both forms, also side by side in one document ([checks](checks.md#requirement-ids)).
- **Sections**: **Terminology**, a section before the requirements for the feature's terms a reader could take another
  way (`- **<term>**: <definition>`), and **Behaviour and rules**, a section after them on how the requirements behave
  together (defaults, limits, edge cases across them).
- **Sources** (TRC-7): **Every requirement needs a source**, off at first. While it is on, a requirement without a source is a
  warning in the section **Checks** and is counted in the section **Sources** and the Approve dialog, also in documents already written
  ([sources.md](sources.md#requirements-without-a-source)). Nobody is kept from approving.
- **Language of documents** (LNG-3): English, Deutsch or Français. It is the language new documents start in, the
  agent writes them in, and a document that shows no language of its own is checked in
  ([Languages](checks.md#languages)). It never changes a document that exists: a spec already written stays as it is,
  and a document that says or shows another language keeps it. Nothing is translated.

In a project in German or French, these start in that language: the requirements, design and tasks of a new spec (a
data migration's and a bug report's too), a new feature, a new system design document, and a new requirement or
criterion that an insert adds. A new requirements document or bug report begins with the front matter `language: de`, so every reader of
the file knows it ([a repository](repository.md#the-language-of-a-document)). The built-in templates of these documents
on this tab are shown in the language; a template of the project's own is used as it is. The starting texts of product
and steering documents and of work items stay English, as do the names that programs read (`_Requirements: 1.1_`, IDs,
file names, front matter keys).

New specs' requirements follow it, the built-in **Requirements** template on this tab shows it, and the agent's Draft
and Refine of a requirements document are told it, as is the agent of a chat that may propose a document. Documents already written keep their IDs and sections: nothing is
renumbered. A requirements template of the project's own is used as it is, so a project that keeps one and wants
stable IDs writes `REQ-{{prefix}}-001` in it. A project that never saved a standard has the default (numbered, neither
section, English) and writes exactly what it wrote before. The project's **Activity** and the audit log record each save as
`specs.writing_standard.updated`, with the switches that changed and, when it changed, the language. There is no kill
switch for the language: the setting is one, for each project, and with English everything is as it was before.

## The cases

Whoever writes a requirement answers what comes to mind, and leaves out the empty list, the second click and the person
without the right. So each requirement goes through the same list of cases (DPH-3, #2238). Each case ends in a criterion,
in an open question when no source answers it, or in the words "not needed" with a reason.

| Case | Question | A criterion that answers it | Not needed when |
|---|---|---|---|
| **Normal way** | What happens, step by step, when everything goes well? | WHEN a clerk approves an invoice THEN THE system SHALL show it as Approved within 2 seconds | Never: every requirement has a normal way. |
| **Every other way** | Which other ways are there to start it, or to decide differently on the way? | WHEN a clerk rejects an invoice THEN THE system SHALL ask for a reason | There is only one way: nothing to choose, and no second place to start it from. |
| **Nothing there yet** | What does a person see as long as there is nothing to show, for example on the first day? | WHILE no invoice waits for approval THE system SHALL show the sentence "No invoice waits for you" | Nothing is listed, searched or counted. |
| **Wrong input** | What happens when something that is typed, chosen or sent is missing, wrong or not allowed? | IF the amount of an invoice is empty THEN THE system SHALL refuse the invoice with the message "Enter an amount" | Nobody and no other system enters, chooses or sends anything. |
| **Below and above each limit** | What happens just below a limit, exactly at it, and just above it? | WHEN an invoice of exactly 10,000 euros is approved THEN THE system SHALL ask for no second approval | Nothing depends on a number, an amount, a size, a length or a time. |
| **No right** | What happens when somebody who may not do it, or may not see it, tries to? | IF a person without the role Approver opens an invoice THEN THE system SHALL show it without the button Approve | No person starts it or sees it: the system does it alone. |
| **Two people at once** | What happens when two people change the same thing at the same moment, or one decides on what the other has just changed? | IF somebody else approved the invoice in the meantime THEN THE system SHALL show the name of that person | Nothing is changed, or only one person can ever reach it. |
| **An outside system fails** | What happens when another system that this needs is down, slow, or gives a wrong answer? | IF the bank does not answer within 10 seconds THEN THE system SHALL try again after 5 minutes | It needs no other system, no mail server and no file from elsewhere. |
| **Done twice** | What happens when the same thing is pressed, sent or run a second time? | WHEN the same invoice arrives a second time THEN THE system SHALL keep only one invoice | Nothing is done: it only shows something. |
| **Taken back** | Can it be undone, by whom, and until when? | WHEN an approver takes an approval back within 24 hours THEN THE system SHALL show the invoice as Open again | Nothing is decided, sent or changed that somebody could want to undo. |
| **Each field and button** | What does each field accept, what does each button do, and when can it not be pressed? | WHILE the field Reason is empty THE system SHALL keep the button Reject switched off | It has no screen: a program or a timer does it. |
| **Recorded, and who is told** | What is written down, with person and time, and who gets a message about it? | WHEN an invoice is rejected THEN THE system SHALL send the reason to the person who entered it | Nothing changes that somebody would ask about later. |
| **Dates and languages** | In which time zone, which form of dates and amounts, and which language does each person see it? | THE system SHALL show the due date of an invoice in the time zone of the person who opens it | It shows and stores no date, no time and no amount, and its words are in one language only. |

The list is data, `packages/spec-model/src/requirement-cases.ts`, in English, German and French. A project whose documents
are in German or French has it in that language.

### How the agent gets it

The server puts the project's list, as it is now, under the requirements writing rules whenever an agent reads them: with
`read_skill` in a chat, before a question about a requirements document, and in the prompt of Draft and Refine. No copy of
it stands in a skill's text, so a case that is switched off is not asked any more. Somebody who changes the list while an
answer is written sends the agent back to it: the next suggestion answers `rules_not_read` until the list was read again.
A team that untied our requirements rules and tied a skill of its own to `requirements.write` has the list under that one.
The words of an own case are the project's instructions, as a skill is: they ask about a requirement, and give the agent no
tool and no right. All of this holds with the switch `specs.full_depth` on.

### Whose list it is

Nobody has to choose: without a change every project has our list. With the switch `specs.full_depth` on, a project's
Admins and Owners change it under Settings, Templates: switch a case off, put the cases in another order, write a name,
a question, an example or "not needed when" anew, and add up to 20 cases of their own (a name of at most 200 characters
that no other case has, and a question). The Owners and Admins of the organisation do the same for the organisation's list.

- A project without a list of its own follows its organisation's, and an organisation without one follows ours.
  `from` of the answer says which list it is, `above` which one the project gave up for its own.
- What nobody rewrote stays ours: it follows the language of the documents, and a better wording of ours arrives by itself.
- An own case that is deleted is kept beside the list (`deleted`, the last 40) and comes back with its id, so what
  requirements answered to it is there again. The same holds for a case that is switched off.
- A project can give its list to the organisation (`fromProjectId`). It follows the organisation's list from then on, and
  everything said about its own cases stays.
- Two people who change it at once: the second gets 409 `stale_revision` with the `version` that holds now. The same
  change sent twice changes it once.
- A copied project gets the list too, and "Export data" of the organisation writes every list and what was said.

### How a requirement stands with a case

For each requirement of a requirements document and each rule of a feature document, and for each case that is on
(`requirement_case_states`, `apps/platform-api/src/specs/requirement-cases/`):

| State | It means | Who says so |
|---|---|---|
| `unchecked` | Nobody looked yet. `applies` says whether the case is likely to matter for it, worked out from its words. | |
| `answered` | These criteria answer it. | An agent |
| `question` | No source answers it, and somebody is asked. | An agent or a person |
| `not_needed` | It does not matter here, with the reason. | An agent or a person |
| `missing` | It matters and nothing answers it; also when the criteria that answered it were taken out of the text. | An agent |

- **An agent never overwrites a person.** What each of them said stands in a row of its own. A person's "not needed" always
  counts; a person's question counts until an agent finds the criteria that answer it; taken back, what the agent found
  is there again. Nobody can say "answered" by hand.
- **What the agent only suggests waits too.** It may name a criterion of a suggestion: the case is `missing` until a person accepts it.
- **It follows the text**, also when the requirement gets another number or title, or is cut out of one page and pasted
  into another page of the project. A copy gets nothing. `isOutdated` says that the requirement reads differently than
  when the agent looked.

| Route | Who |
|---|---|
| `GET`, `PUT`, `DELETE /spec-projects/:projectId/requirement-cases` | reads: everybody of the project; changes: its Admins and Owners |
| `GET`, `PUT`, `DELETE /spec-requirement-cases` | reads: every member; changes: Owners and Admins of the organisation |
| `GET /spec-documents/:documentId/cases` | everybody who may read the page |
| `PUT /spec-documents/:documentId/cases/:caseId` | Editors: "not needed" with a reason, a question, or `null` to take it back |

While the switch is off the reads answer `enabled: false`, every change answers 403 `feature_disabled`, and what was said
stays. The records (`specs.requirement_cases.*`, `specs.org_requirement_cases.*`, `specs.requirement_case.*`) have ids
and numbers, never the words of a case, a requirement or a reason.

## Placeholders

A template may hold these placeholders, filled in when a document is made from it:

| Placeholder | Becomes |
|---|---|
| `{{title}}` | the new document's title: the spec's name, the product, steering or design document's title, the work item's title |
| `{{description}}` | the description given when the spec was created, trimmed; empty when none was given (and in documents other than a spec's) |
| `{{prefix}}` | the prefix of stable requirement IDs, made from the title (`REQ-{{prefix}}-001` in the spec `Checkout` is `REQ-CHK-001`; GRN-9) |

Each placeholder is replaced wherever it appears, and nothing else in the text changes: a title holding `$` or
`{{description}}` is copied as it is. A template without placeholders is copied as it is.

## The templates

| Template | Used by |
|---|---|
| Requirements (`spec-requirements`) | `requirements.md` of a new feature spec |
| Design (`spec-design`) | `design.md` of a Requirements-First feature spec |
| High-Level Design, Low-Level Design (`spec-design-high-level`, `spec-design-low-level`) | `design.md` of a Design-First spec of that level |
| Tasks (`spec-tasks`) | `tasks.md` of a feature spec |
| Data migration: Requirements, Design, Tasks (`spec-migration-requirements`, `spec-migration-design`, `spec-migration-tasks`) | the three documents of a feature spec that starts from **Data migration** ([moving data](data-migration.md)); its tables are found by their column names, so keep them |
| Feature that uses AI: requirements (`spec-ai-requirements`) | `requirements.md` of a feature spec that starts from **Feature that uses AI**, with the section **AI behaviour** ([features that use AI](ai-features.md)); its names are found by their words, so keep them |
| Bug report, Fix design, Fix tasks (`spec-bugfix`, `spec-bugfix-design`, `spec-bugfix-tasks`) | the three documents of a bug spec |
| Steering: Product, Technology, Project structure (`steering-product`, `steering-tech`, `steering-structure`) | the starter steering documents, from **Set up product documents** or **New document** with that starter |
| Problem and goals, Users and journeys, Measures of success, Constraints and non-goals (`product-*`) | the starter product documents, the same way |
| System overview, Service, Module, Decision (`system-design-*`) | a new system design document of that scope; a Decision's template may hold `{{today}}`, the day the document is made (DOC-3) |
| Work item description (`work-item`) | the Purpose of a new work item created without one |
| Page of a feature (`feature`) | a new feature, with `specs.full_depth` ([The page of a feature](#the-page-of-a-feature)) |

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
it. Every member of the organisation may read the organisation's templates. The [page of a feature](#the-page-of-a-feature) is not copied:
each project without a text of its own finds the organisation's when it makes a page.

## Activity and audit

A project's changes are in its **Activity** and the audit log: `specs.template.updated` (the type and its size),
`specs.template.reset`, `specs.writing_standard.updated` (the switches and the language) and, when a project is created with the
organisation's templates, `specs.template.copied` (how many). The organisation's changes are in the audit log as `specs.org_template.updated` and
`specs.org_template.reset`. None of them holds the text.
