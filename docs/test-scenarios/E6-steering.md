# E6. Steering and ignore files

Test scenarios for issues #45 to #48. See [README.md](README.md) for how to run them and what each result means.

## #45 [E6-1] Steering files with inclusion modes, nested AGENTS.md and self-updating folder instructions

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Workspace steering in `.nexgile/steering/` and global steering in `~/.nexgile/steering/` (KR-94).
- Inclusion mode "always" (KR-97).
- Inclusion mode "fileMatch" with a pattern (KR-98).
- Inclusion mode "manual", included with `#name` (KR-99).
- Inclusion mode "auto", matched by description (KR-100).
- AGENTS.md is read at the root, globally and in subfolders (KR-102).
- Folder instructions that the agent keeps up to date (CW-42).
- A `#steering` context provider (KR-61).
- Steering appears in the sidebar panel with specs and hooks (KR-18).
- Every checklist row listed above (CW-42, KR-94, KR-97, KR-98, KR-99, KR-100, KR-102, KR-18, KR-61) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 45.1 | Workspace and global steering with always, fileMatch, manual (#name) and auto modes; AGENTS.md at root, global and nested; folder instructions; #steering; Steering panel | Each reaches the model only when it should | e2e steering |
| 45.2 | Corner: same name in workspace and global | Workspace wins | unit steering/storage.test.ts |
| 45.3 | Corner: bad front matter / unknown inclusion mode | File reported, treated safely | unit steering/inclusion.test.ts |
| 45.4 | Corner: untrusted folder | Project steering not loaded until trusted | unit base-agent-steering.test.ts (trust hand-off from #15) |
| 45.5 | Corner: compaction | Steering sent again after compaction | unit base-agent-steering.test.ts |

**End-to-end tests (real app)**

- steering files reach the agent by inclusion mode and are managed in the Steering panel (`e2e/steering.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/steering/__tests__/inclusion.test.ts` (27 tests): finds #name and [steering:name] for existing names only; ignores # inside words and URLs; treats #steering and [steering:*] as a request for the listing; resolves mention tokens to #name; stems plural and verb forms alike; drops stopwords and short words; includes a file when two description keywords appear in the message; needs every keyword when the description has only one; maps paths to project-relative form; extracts [file:] mentions and tool input paths; wraps the raw body with name, scope, inclusion and path; truncates long bodies with a pointer to the file; includes always files (workspace and global) and lists the rest; uses no workspace steering and no project AGENTS.md from an untrusted folder (issue #15, KR-130); includes a manual file referenced by #name or [steering:name]; includes an auto file when the message matches its description; includes a fileMatch file for matching involved files only; lists every steering file on #steering; does not resend unchanged files, and resends after an edit; caps the size of a turn; returns null when there is nothing to add; replaces references with the referenced content when the file is included; leaves out files the agent ignore files exclude; resends the steering file when a referenced file changes; does not count referenced content against the steering size budget, and caps it per turn; keeps references in AGENTS.md as written; includes the global and root AGENTS.md, and nested ones for involved files
- `packages/shared/src/steering/__tests__/storage.test.ts` (14 tests): defaults to always and keeps the body raw; reads inclusion, a quoted pattern, name and description; accepts a list of patterns; reads an unquoted glob that is not valid YAML leniently; falls back to always for an unknown inclusion; round-trips through the parser; writes name only when it differs from the file name; lists workspace then global files, and the workspace file wins on a name clash; returns nothing for missing folders; creates a file in the chosen scope, saves changes, and deletes it; validates names, patterns and descriptions; creates an always steering file and appends to sections; replaces and removes a section, keeping the others and user edits to the front matter; rejects an empty append
- `packages/shared/src/agent/__tests__/base-agent-steering.test.ts` (5 tests): puts steering before the message, keeps the resend clean, and does not repeat unchanged files; includes a manual file referenced with [steering:name], shown to the model as #name; includes fileMatch files for files the agent touched earlier in the session; sends steering again after a compaction; adds nothing to /compact or mini agents
- `packages/shared/src/agent/__tests__/claude-steering.test.ts` (5 tests): retains pending messages when a hook throws or returns an SDK deny; recovers leftover handoff input before opening an unrelated turn; includes arrivals during an approved permission await, and leaves later arrivals for the next hook; recovers A/B/C before complete via the production Claude chatImpl wrapper; an old handed-off turn cannot drain the new turn when it finally finishes
- `packages/pi-agent-server/src/steering-sdk.test.ts` (1 tests): the installed SDK batches A/B/C at one model boundary and a later steer at the next
- `packages/session-tools-core/src/handlers/folder-instructions.test.ts` (6 tests): appends by default and names the file and section; replaces a section; allows an empty replace (removes the section); rejects an empty append without writing; reports write failures; errors when the host does not provide the callback
- `packages/app-ui/src/shared/__tests__/route-parser-steering.test.ts` (5 tests): route builders; steering is a compound route prefix; parses the list and a file; rejects unknown scopes; round-trips through NavigationState and panel keys

## #46 [E6-2] Generate steering docs (product, tech, structure)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A "Generate steering docs" action writes `product.md`, `tech.md` and `structure.md` for the workspace (KR-96).
- Every checklist row listed above (KR-96) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 46.1 | Generate steering docs | product.md, tech.md, structure.md written and completed by the agent | e2e steering-docs |
| 46.2 | Corner: files already exist | Not overwritten without asking | unit steering/generate.test.ts |

**End-to-end tests (real app)**

- Generate steering docs writes product, tech and structure docs and the agent completes them (`e2e/steering-docs.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/steering/__tests__/generate.test.ts` (6 tests): reads manifests, scripts, languages and layout; reads Python projects; summarizes a README; writes product.md, tech.md and structure.md with inclusion: always; keeps existing files unless asked to overwrite; refuses a missing folder and builds the refine prompt

## #47 [E6-3] #[[file:]] and #[[folder:]] references inside steering

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Steering files can reference files with `#[[file:path]]` and folders with `#[[folder:path]]`, and the referenced content is included (KR-101).
- Every checklist row listed above (KR-101) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 47.1 | #[[file:path]] and #[[folder:path]] inside steering | Referenced content included | e2e steering-references |
| 47.2 | Corner: missing file, path outside the project, huge file, reference loops | Reported / refused / capped / no infinite loop | unit steering/file-references.test.ts |

**End-to-end tests (real app)**

- steering files include the files and folders they reference (`e2e/steering-references.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/steering/__tests__/file-references.test.ts` (5 tests): replaces a file reference with the file text; replaces a folder reference with its file list and file texts, skipping node_modules and binaries; marks missing targets and wrong kinds; applies size limits and an ignore filter; does not expand references inside referenced files, and lists references without reading them

## #48 [E6-4] .nexgileignore, global ignore file and setting

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A `.nexgileignore` file in gitignore syntax keeps matching files away from the agent (KR-103).
- A global ignore file applies to every workspace.
- A setting controls which ignore files the agent honours (Kiro's `agentIgnoreFiles`).
- Every checklist row listed above (KR-103) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 48.1 | .nexgileignore, global ignore file and agentIgnoreFiles setting | Matching files kept away from the agent | e2e ignore |
| 48.2 | Corner: negation (!), directory-only, anchored, **, character classes, escaped # and ! | gitignore semantics | unit ignore/matcher.test.ts |
| 48.3 | Corner: cannot re-include a file whose parent folder is excluded | Same as git | unit ignore/matcher.test.ts |
| 48.4 | Corner: agent reaches an ignored file through a shell command or search | Results filtered / refused | unit ignore-guard + ignore-result-filter |
| 48.5 | Corner (QA 2026-11-10 item 1): `#folder`, `#repository`, `#git diff`, `#codebase`, `#current`, `#code`, Ctrl/Cmd+L and the git status block on ignored files, incl. nested folders, links, renames and multi-root | Refused or left out with a "left out" note; nothing reaches the model | unit chat-context/ignore.test.ts + developer-context.test.ts, e2e context-providers |
| 48.6 | Corner: Windows paths (backslash, mixed separators, drive-letter case, `\\?\` and UNC prefixes, 8.3 short names such as PROGRA~1, sibling folder sharing the prefix) and macOS case | Same decision as the POSIX path | unit ignore/checker.test.ts (path.win32) |

**End-to-end tests (real app)**

- keeps files matched by .nexgileignore, the global ignore file and the agentIgnoreFiles setting away from the agent (`e2e/ignore.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/ignore/__tests__/checker.test.ts` (25 tests): blocks project paths matched by the project file; resolves relative paths against cwd and strips a leading @; applies global patterns inside the project, anchored to the project root; lets project negations override global patterns (last match wins); outside the project applies only unanchored global patterns; never blocks the exempt roots (app data) outside the project; protects .nexgile/ unless a pattern names it; never blocks internal paths inside the project; never ignores the project root itself; has no rules when there are only negations or no sources; matches case-insensitively on case-insensitive file systems; describes the patterns per file, capped; formats a block reason that names the ignore file and pattern; filters path lists, keeping notices; filters ls entries relative to the listed folder; filters grep lines (Pi and ripgrep formats); returns the text unchanged without rules; defaults to .nexgileignore and the global file; keeps an explicit empty list and the global toggle; drops invalid and duplicate names; loads the configured project files from the working directory; honours extra names like .gitignore and no files at all; exempts the workspace internals when the workspace folder is the project root; re-reads an ignore file when it changes (mtime cache); builds a reminder listing the patterns, or none without rules
- `packages/shared/src/ignore/__tests__/matcher.test.ts` (23 tests): skips blank lines and comments, keeps line numbers and source; handles CRLF line endings and a UTF-8 BOM; removes trailing spaces unless escaped; treats \\# and \\! as literal first characters; flags negation, directory-only and anchoring; drops patterns that cannot match; matches a name without a slash at any depth; anchors patterns with a leading or middle slash; matches directories only for a trailing slash, and everything inside them; `frotz/` matches frotz and a/frotz as directories (gitignore example); `doc/frotz/` matches doc/frotz but not a/doc/frotz (gitignore example); `foo/*` matches foo/test.json and foo/bar but not foo/bar/hello.c by itself; supports ** forms; supports ?, character classes, ranges and negated classes; escapes regex metacharacters; applies "last match wins" with negation; cannot re-include a file whose parent folder is excluded (gitignore rule); `/*` + `!/foo` + `/foo/*` + `!/foo/bar` (gitignore example) keeps only foo/bar; ignores the parent rule for negated parents; matches case-insensitively only when asked; reports the deciding rule; add() appends rules with higher precedence; normalizes separators and leading/trailing slashes
- `packages/shared/src/agent/core/__tests__/ignore-guard.test.ts` (11 tests): blocks Claude file tools on ignored paths; blocks Pi's read tool (`path`, relative to the working directory); blocks searches inside an ignored folder or with an ignored literal glob prefix; blocks Bash commands that name an ignored path (best-effort); ignores other tools; globLiteralPrefix; getBashPathArguments skips options, the command name and runtime values; filters Claude Glob / Grep tool responses, keeping their shape; builds the Pi result filter for search / list tools only; blocks a Read of a path excluded by the project .nexgileignore (KR-103); allows a Read of a normal file
- `packages/pi-agent-server/src/ignore-result-filter.test.ts` (3 tests): drops grep matches in ignored files and notes how many were hidden; drops find paths and ls entries; returns the same object when nothing is hidden
