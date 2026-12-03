# System design documents

The documents a project keeps about its system as a whole, one service or one module: what it is made of, what each
part owns and depends on, and diagrams of how they fit. They sit next to the project's specs and its
[product and steering documents](product-documents.md), are edited together like specs, and the repository export
(SPC-13) writes each one to a file of its own, where the desktop agent reads it as a steering file. The API is the
"System design documents" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#system-design-documents) (SPC-09).

## Scopes and templates

A system design document has a scope, chosen when it is made, which picks the text it starts with:

| Scope | Sections |
|---|---|
| Overview | Context, Services (a table), Data stores, Outside systems, Diagram (a Mermaid flowchart), Decisions |
| Service | Responsibility, Interfaces (APIs and events), Data it owns, Depends on, Running it (deploy, scale, alerts), Diagram |
| Module | Responsibility, Public interface, Where it lives (code links), Used by, Tests |

Every template starts with this front matter:

```markdown
---
inclusion: manual
kind: system-design
scope: service
---
```

`inclusion: manual` keeps the exported file out of every chat: a chat reads it when it names it with `#name`, or by
`auto` once a description is set in the document's Front matter tab. `kind` and `scope` tell an import that the file
is a system design document. The templates are `DESIGN_TEMPLATES` in `packages/spec-model/src/project-docs.ts`, so
the desktop can offer the same ones. The scope can be changed later; the text stays as it is.

## Where it is exported

Each document belongs to one of the project's connected repositories (the first one connected, unless another is
picked; none while no repository is connected) and has an **export path**, the file the export writes:
`<steering folder>/design-<name>.md` unless another is given, such as `docs/architecture/overview.md`.

An export path must be a relative path of at most 400 characters naming a `.md` file, without `..`, `.` or empty
folders, a backslash or a control character, a `.git` folder, and not under `.github/` or the repository's specs
folder (that is where specs go). Any other path is refused when the document is made or changed
(`path_not_allowed`, naming the path and the reason), so an export never meets it.

Two documents cannot write the same file: an export path is unique among the system design documents of a repository
(a document of no repository is exported to every repository, so it clashes with all of them), and cannot be the file
of a product or steering document (`export_path_taken`). A deleted document keeps its path for the 30 days it can be
restored.

Once a document has been exported, its export path, repository and name are fixed: the repository has the file, and
a later import finds the document by it (`export_path_locked`, `name_locked`). Its title, scope and text can change.

An export to a repository writes the system design documents of that repository and those of none, each to its export
path only. An import of a file in the steering folder whose front matter says `kind: system-design` makes a system
design document of it (see [repository](repository.md#import)).

## Links

The links in any document of a project (spec documents included) are read after each change, so the project knows
what each document points at:

- **Code links**: a path to a file or folder of the repository. A Markdown link such as
  `[invoice.ts](../../src/billing/invoice.ts)` is read from the document's own file in the repository (its export path,
  or its spec's folder), or from the repository root when it starts with `/`; a steering reference such as
  `#[[file:src/billing/invoice.ts]]` or `#[[folder:src/billing]]` is a path from the repository root, as the desktop
  reads it. A line anchor (`#L10` or `#L10-L20`) is kept with the link.
- **Document links**: a relative path to the file of another document of the project (a spec's `design.md`, a
  steering document, a system design document). They are always `ok`, and the target lists them as backlinks.
- **Outside links**: an address with a scheme (`https://…`, `mailto:`) or starting `//`. They are listed but never
  opened by the service.
- A path that climbs above the repository root is `outside_repo`.

Links inside code blocks, front matter and images are not read. A document's first 1,000 distinct links are kept.
When a document is made, moved to another path, or deleted, the links that point at its file change with it: they
become document links, or code links again.

**Backlinks.** A document's backlinks are the documents of the project whose links point at it, by its id or by its
file's path, with each link as written.

Checking code links against the repository's default branch (`ok`, `missing`) is the next part of SPC-09; until then
they are `unchecked`.

## Limits

- 200 system design documents a project (not counting deleted ones).
- 256 KB of Markdown each, like product and steering documents.
- 1,000 links a document; a link over 2,048 characters is not kept.
