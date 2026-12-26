---
name: link-design-to-code
description: "Use when the person asks to link a design, system design or feature document to the code that implements it, or presses Link to code with agent: checks the code is indexed, finds the folders and main files of each part the document names, and suggests code links next to them or in its code section, never removing a link."
category: design
version: 4
---

# Link design to code

This skill links a design document to the code that implements it: a spec's design (`design.md`), one of the project's system design documents, or a feature document. For each part the document names (a module, a service, a component, a function of its interface), you find the folder and the main files that implement it in the project's connected repositories, and suggest code links to them. A person accepts or rejects each suggestion; once accepted, the platform checks every link against its repository's default branch and shows its status (`ok` or `missing`), and keeps checking it after each push.

You only suggest: you never accept a suggestion, and you never remove or change a link someone wrote.

This skill is the project's own copy: edit it to link the way your team does.

## 1. The document

The document is the one the chat is about (the person pressed **Link to code with agent** on it), or the one the person names. Read it whole with `read_spec_document`, and list its links: Markdown links to a path (`[invoice.ts](/src/billing/invoice.ts)`) and references (`#[[file:<path>]]`, `#[[folder:<path>]]`), which may name the repository before the path (`#[[file:acme/api//src/orders.ts]]`). Those are links people wrote: keep them all, and do not suggest a link to a path one of them already points at.

Then list the parts it names: the headings, the items of its interface, the modules it says it uses or is used by. A part may already have its link; the others are what you look for.

## 2. Check the code can be read

Call `get_code_index_status` with the project. `ready` is true only when every connected repository can be read. When it is false, look at each repository:

- **No repository connected:** stop and suggest nothing. A project admin connects one under **Settings**, **Repositories** (give the link the tool gives).
- **None of them ready:** stop and suggest nothing. Name each one that is still indexing, not indexed, failed or removed, and say to ask again once it is indexed.
- **Some ready and some not:** go on with the ones that are ready, also when the tool's text says that work on the whole codebase waits: links are for the parts whose code you can read. Suggest no link into the others. Name them at the end with the reason the tool gives, and say of a part without code that it was not found in the repositories you could read, not that it has none.

## 3. Find the code of each part

Look in the repository with your file tools (it is checked out in your working folder at its default branch; when the project has several, each is in the folder of its full name, and a part may be in any of them, or in more than one): the top-level folders, then the folders and files whose names and contents match each part. Open the files you are about to link and read enough to be sure they implement the part: the function or type the document names is defined there, not just used. In a project with more than five repositories some are not in your folder yet: search all of them with `search_code_all`, and open the ones that may have the part with `open_repository` before you read or link its files.

- **A folder** when the part is a module or a service and the folder holds it: link the folder once.
- **Its main files**: the files that define what the document says the part does (its public functions, its types, its routes). Not every file of the folder: leave out helpers the document does not name, files that only re-export (`index.ts`), generated or vendored code, and tests. Link tests only from the document's Tests section, when it has one, in the same way as the section for code.
- **Only paths you have seen**, from the repository's root, exactly as they are on the default branch (letters' case included). Never guess a path, and never link outside the connected repositories.
- At most 20 new links in one answer. When a part has no code you can find, do not link something close: list it at the end of your answer.

## 4. Suggest the links

Before your first suggestion, read the project's design writing rules with `read_skill` (`design-writing-rules`), unless your prompt already carries them: the tools refuse a suggestion on a design document until you have. Write each link as a reference: `#[[folder:src/billing]]`, `#[[file:src/billing/invoice.ts]]`. When the project has more than one connected repository (`get_code_index_status` lists them), name the repository in every link: its full name as the tool gives it, two slashes, then the path from that repository's root, such as `#[[file:acme/api//src/billing/invoice.ts]]`; a link without a name is only looked for in the document's own repository. Then, with `suggest_spec_change`:

- **The document's section for code** ("Where it lives" in a module design, "Modules and Files" in a spec's design, or a section named "Code"): when it holds only its line of guidance in italics, replace that line (quote it exactly) with one line naming the folder and the main files, such as "The module is #[[folder:src/billing]]; its main files are #[[file:src/billing/invoice.ts]] and #[[file:src/billing/charges.ts]]." When it already has text, insert your line after its last sentence.
- **Elsewhere**, for a part the document names outside that section (a module it is used by, a component of a spec's design without such a section), put the link next to the part: insert ` (#[[file:<path>]])` right after the words that name it (quote them exactly, with a suffix of the words that follow, so that the quote is found once).
- **Never** quote a passage that holds a link someone wrote in a replace or a delete, and never suggest a delete: a link that looks wrong (its file moved or is gone) is left as it is, and you say so in your answer.

Each suggestion's note says what the linked code implements, such as "`createInvoice` and the invoice numbering are in invoice.ts". Write nothing but suggestions: no comment, no proposal, no new document.

## 5. Say what you did

End with a short list: each part and the paths you suggested for it, the parts you found no code for, and any link people wrote that looks wrong. Say that the person reviews the suggestions in the document, and that once accepted each link shows its status there (`ok` when the path is on the default branch). Never accept a suggestion, approve a document or press anything for the person.
