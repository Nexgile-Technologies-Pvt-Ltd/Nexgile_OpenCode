# Project Rules and Ignore Files

What the agent should know about your code, and what it must not see, are files in the folder it works in. They travel with the repository, so everybody who works on it gets the same.

| File | What it does |
|---|---|
| `AGENTS.md` | Rules the agent reads in every chat of this folder |
| `.nexgile/steering/<name>.md` | Rules that reach the agent always, or only when they matter |
| `.nexgileignore` | Files the agent cannot read, list or change |

The project's `AGENTS.md` and steering files are used only once you trust the folder (see [Permissions](./permissions.md)). An edit to any of these files applies from the next message.

## AGENTS.md

Write it as plain Markdown: how to build and test, conventions, what not to touch. The agent also reads one in a subfolder when it works on files below that folder, and `~/.nexgile-opencode/AGENTS.md` in every folder.

## Steering files

**Toolkit → Steering** lists, creates and edits them. **Generate steering docs** there writes `product.md`, `tech.md` and `structure.md` from the project's README, manifests and folders, and asks before it replaces one. Files in `~/.nexgile-opencode/steering/` apply in every workspace; a workspace file with the same name wins.

The front matter says when a file reaches the agent:

```markdown
---
inclusion: fileMatch
fileMatchPattern: ["**/*.razor", "**/*.razor.cs"]
---

Components get their text from the resource files, never as literals.
```

| `inclusion` | When it is added |
|---|---|
| `always` (also without front matter) | To every chat |
| `fileMatch` | When a file of the conversation matches `fileMatchPattern`: one you mention or attach, or one the agent read or changed. One pattern or a list, relative to the project's root |
| `manual` | When you write `#name` or `/name` in a message |
| `auto` | When your message fits the `description` in the front matter; otherwise the agent sees the name and description and can open the file |

- `#steering` in a message lists every steering file.
- `#[[file:api/openapi.yaml]]` and `#[[folder:src/components]]` in a steering file are replaced by the current text of that file or folder. A project's steering file can name only what is inside the project.
- A file longer than 16,000 characters is cut.
- An organization can add steering files of its own, see [Managed settings](./managed-settings.md#team-steering).

## Ignore files

`.nexgileignore` in the root of the folder has the syntax of `.gitignore`:

```gitignore
.env*
!.env.example
/customer-data/
*.pfx
```

- The agent's file and search tools cannot read, list or change what matches, commands that name such a file are refused, and the files are not offered when you type `@`.
- The last rule that matches decides, and `!` takes a file out again. As in Git, that does not work for a file whose folder is ignored.
- A `.nexgileignore` in a subfolder holds for what is below it, and wins there.
- **Settings → Permissions → Agent ignore files** names the files that are read. Add `.gitignore` there to keep what Git ignores away from the agent too. The global ignore file, `~/.nexgile-opencode/nexgileignore`, is edited there and applies in every folder.
- The files are not hidden from you: the editor, the terminal and Source Control show them.
- A script or a test that the agent runs can still read them, so keep no password in such a file.
