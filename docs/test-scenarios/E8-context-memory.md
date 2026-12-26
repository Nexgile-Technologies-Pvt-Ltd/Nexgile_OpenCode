# E8. Context providers, memory and models

Test scenarios for issues #55 to #61. See [README.md](README.md) for how to run them and what each result means.

## #55 [E8-1] Local codebase index for #codebase

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A local index of the workspace (embeddings or symbols) is built and kept up to date.
- A `#codebase` context provider uses the index to add relevant code to the prompt (KR-51). Today there is ripgrep search only.
- Every checklist row listed above (KR-51) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 55.1 | #codebase adds relevant code from the local index; index stays current | As described | e2e codebase-context |
| 55.2 | Corner: binary files, ignored files, huge files | Not indexed | unit codebase-index.test.ts |
| 55.3 | The agent names a line of the code that #codebase added | The line of the file: each line of the snippet carries its number | unit chat-context/codebase.test.ts |

**End-to-end tests (real app)**

- #codebase adds relevant code from the local index of the session folder, and stays current (`e2e/codebase-context.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/codebase-index/__tests__/codebase-index.test.ts` (12 tests): honors nested .gitignore files, negation, and always-skipped folders; reports truncation at the file limit; builds an index of symbols and chunks; finds the code a question is about, and none of the ignored files; ranks the definition named in the query first; returns no hits for a query without known terms; searches symbols by name; updates incrementally: changed, new, deleted files and folders; re-applies ignore rules when a .gitignore changes; persists the index and re-reads only files changed meanwhile; keeps itself current with a file watcher; reports an error for a folder that does not exist
- `packages/shared/src/codebase-index/__tests__/analysis.test.ts` (11 tests): indexes identifiers whole and by their parts; stems plurals so questions meet code; finds code-like identifiers in a question; splits paths into terms; finds TypeScript definitions; finds Python, Go and Rust definitions; takes Markdown headings but not code fences; returns nothing for unknown languages; keeps a small file whole; starts chunks at definitions and splits long ones; keeps source and docs, skips binaries, lock files and minified bundles
- `packages/server-core/src/services/chat-context/codebase.test.ts` (6 tests): adds the code matching the message, and nothing from ignored files; searches for the argument only when one is given; reports why it adds nothing; never indexes the session data folder of a session without a project folder; searches with the message without its #tokens; reports index status for the # menu and suggests symbols

## #56 [E8-2] #folder, #git diff, #url and #repository context providers

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- `#folder` adds a folder to the prompt (KR-53).
- `#git diff` adds the current git diff (KR-54).
- `#url` adds a web page as a provider chip (KR-57). Today a pasted URL is fetched by the agent, with no chip.
- `#repository` adds the repository (KR-59).
- Every checklist row listed above (KR-53, KR-54, KR-57, KR-59) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 56.1 | #git diff, #repository, #url, #folder | Each adds its context to the message | e2e context-providers |
| 56.2 | Corner: #git diff outside a repo / #url that fails to load | Empty-provider notice / error reason | unit chat-context.test.ts |
| 56.3 | Corner (QA 2026-11-10 item 1): a token names files the agent ignore files exclude | Refused or left out; see 48.5 | unit chat-context/ignore.test.ts, e2e context-providers |

**End-to-end tests (real app)**

- #git diff, #repository, #url and #folder add their context to the message (`e2e/context-providers.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/chat-context/chat-context.test.ts` (15 tests): lists the folder and includes text files, leaving out ignored and binary files; respects .gitignore inside a repository and skips dependency folders elsewhere; keeps file contents within the budget; explains a missing argument or folder; adds staged and unstaged changes plus untracked files; #git staged shows only staged changes; explains when there is nothing to add; summarizes the repository with branch, remotes (credentials hidden), commits, files, README and manifests; summarizes big trees by folder and works outside git; fetches a page and converts it to readable text without scripts or navigation; pretty-prints JSON and refuses non-text and failed responses; converts headings, emphasis and tables; routes to the provider and returns failures as results, not exceptions; #folder finds a folder in any session folder, or by the folder's name; #git diff and #repository cover every repository of the session
- `packages/app-ui/src/renderer/components/ui/__tests__/context-provider-menu.test.ts` (7 tests): is registered with the other context providers; takes identifiers, paths and quoted text as its argument, and leaves plain words to the message; turns the index status into the menu row text; shows a live status where there is one, the description otherwise; flags a provider that cannot be used right now; opens while typing after the token of a provider that suggests arguments; stays closed otherwise

## #57 [E8-3] #docs library documentation lookup

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A `#docs` context provider looks up library documentation and adds it to the prompt (KR-62).
- Every checklist row listed above (KR-62) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 57.1 | #docs adds installed library docs and registry docs | Added to the message | e2e docs-context |
| 57.2 | Corner: unknown library | Says nothing found | unit chat-context/docs.test.ts |
| 57.3 | #docs in a .NET project (`#docs Polly`): the NuGet package the project files name, at their version, not a Python or npm package of that name; `nuget:` as a prefix; the label says which registry the text is from | As described | unit chat-context/docs.test.ts |

**End-to-end tests (real app)**

- #docs adds the installed library docs and registry docs to the message (KR-62) (`e2e/docs-context.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/chat-context/docs.test.ts` (6 tests): reads names, versions, scopes and ecosystem prefixes; uses the installed npm package, found by walking up from the working directory; uses the installed Python package from the virtualenv; falls back to the npm registry, honouring a version; uses PyPI for pypi: specs, and first in a Python project; says where it looked when nothing is found, and why a registry failed

## #58 [E8-6] / command menu for skills, agents, steering and built-ins

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Typing `/` in the composer lists skills, agents, steering and built-in commands (CW-31). Today skills use `@` mentions. The composer already has an inline `/` menu (`packages/app-ui/src/renderer/components/ui/slash-command-menu.tsx`), but it offers only the permission modes, Compact Context (`/compact`) and recent folders.
- Each skill runs as `/skill-name` (KR-48).
- Plugin commands run as `/plugin:command` (CW-31; plugins in E9-1).
- The sub-agents can be called as commands, as Kiro does with `/context-gatherer` and `/general-task-execution` (KR-47).
- Custom agents appear as `/agent-name` (E9-7).
- The existing `/` entries (permission modes, `/compact` and folders) keep working.
- Every checklist row listed above (CW-31, KR-47, KR-48) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 58.1 | / menu lists and runs skills, plugin commands, steering, sub-agents and custom agents; old entries still work | Each runs | e2e slash-commands |
| 58.2 | Corner: text typed after the command is kept when an entry is clicked | Arguments kept | fix f728563 + e2e slash-commands |

**End-to-end tests (real app)**

- the / menu lists and runs skills, plugin commands, steering, sub-agents and agents (`e2e/slash-commands.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/slash-commands/__tests__/slash-commands.test.ts` (5 tests): splits the name (with a plugin part) from the rest; adds a steering file to the turn as a [steering:name] reference; hands the request to a sub-agent (Kiro /context-gatherer, /general-task-execution); a steering file wins over a sub-agent command of the same name; other text is left alone; asks for a task when none is given
- `packages/app-ui/src/renderer/components/ui/__tests__/slash-command-menu.test.ts` (4 tests): lists modes, agents, sub-agents, skills, plugin commands, steering, commands and folders; types each entry as its /name for the user to finish; leaves out empty sections; filters by name, not by the kind prefix of the id

## #59 [E8-7] Memory view, memory modes, per-session switch and sensitive-topics setting

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A memory view lists global and per-repo memories, with their types (KR-104).
- Memory modes: Use and learn, Use only, Off (KR-105).
- Memories can be deleted and refreshed from the view (KR-105).
- Memory can be turned on or off per session (CW-44).
- An "Include sensitive topics in memory" setting (CW-45).
- A per-project "Use account memory" switch (CW-59).
- Sub-agents can read the parent's memory, read-only (KR-106).
- Every checklist row listed above (CW-44, CW-45, CW-59, KR-104, KR-105, KR-106) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 59.1 | Memory view lists global and project memories with types; delete, refresh, modes, switches persist | As described | e2e memory |
| 59.2 | Memory modes and per-session switch change what the agent gets | As described | e2e memory |
| 59.3 | Corner: sensitive-topics setting off | Sensitive memories not saved | unit memory.test.ts |
| 59.4 | Corner: sub-agent writes to memory | Read-only for sub-agents | unit memory.test.ts |

**End-to-end tests (real app)**

- memory view lists global and project memories with types; delete, refresh, modes and switches persist (`e2e/memory.e2e.ts`)
- memory modes and the per-session switch change what the agent gets (`e2e/memory.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/memory/__tests__/memory.test.ts` (14 tests): parses typed and untyped notes, with their time and author; deletes exactly one entry and keeps notes appended since; lists profile fields and each note line; deletes a profile field and a note line from preferences.json; returns the project memory read-only for a sub-agent; says memory is off when it is; tells the agent not to save sensitive topics unless allowed; describes Use only, sub-agents and Off; announces a mid-session change, and nothing when unchanged; leaves project memory out of the project block when memory is off, and marks it read-only in Use only; applies the project "Use account memory" switch; applies the session switch and sub-agent read-only flag; prefers the live policy SessionManager registers; may read memory but not write it
- `packages/session-tools-core/src/memory.test.ts` (17 tests): uses and learns by default; turns everything off when the app setting is Off, whatever the session says; turns memory off for one session with its switch; keeps memory readable but not writable in Use only; makes sub-agents read-only; drops account memory for a project that does not use it; offers read and write tools in Use and learn; withholds write tools in Use only; withholds every memory tool when Off; withholds only the account write tool when a project does not use account memory; keeps memory_read in the coding profile when memory is on; finds sensitive categories; leaves ordinary project notes alone; spots secrets; rejects sensitive writes unless the setting allows them; never saves secrets, even with sensitive topics allowed; refuses writes outside learn mode and account writes in projects without account memory
- `packages/shared/src/memory/__tests__/memory.test.ts` (14 tests): parses typed and untyped notes, with their time and author; deletes exactly one entry and keeps notes appended since; lists profile fields and each note line; deletes a profile field and a note line from preferences.json; returns the project memory read-only for a sub-agent; says memory is off when it is; tells the agent not to save sensitive topics unless allowed; describes Use only, sub-agents and Off; announces a mid-session change, and nothing when unchanged; leaves project memory out of the project block when memory is off, and marks it read-only in Use only; applies the project "Use account memory" switch; applies the session switch and sub-agent read-only flag; prefers the live policy SessionManager registers; may read memory but not write it

## #60 [E8-8] Project context URLs

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A project can store URLs as context, next to its `assets/` files (CW-58).
- Stored URLs are available to sessions in that project.
- Every checklist row listed above (CW-58) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 60.1 | Save URLs as project context; sessions get them; survive restart | As described | e2e project-context-urls |
| 60.2 | Corner: invalid or duplicate URL | Refused / deduplicated | unit context-urls.test.ts |

**End-to-end tests (real app)**

- saves URLs as project context, hands them to project sessions, and keeps them after a restart (`e2e/project-context-urls.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/projects/__tests__/context-urls.test.ts` (10 tests): keeps http and https URLs; adds https:// to a bare host or host:port; rejects other schemes, empty input, spaces and credentials; stores URLs in config.json, in the order added, and survives a reload; does not duplicate a URL that is already saved; it updates the label instead; removes a URL by id or by URL; keeps saved URLs when other project settings are updated; fails for a missing project and ignores malformed stored entries; hands saved URLs and assets to the session system prompt; leaves urls out when none are saved

## #61 [E8-9] Optional "Auto" model router

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- An "Auto" choice in the model picker picks the model for each request (KR-127). Today the decision model picks the thinking level, not the model.
- Every checklist row listed above (KR-127) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 61.1 | Auto picks fast model for a simple question, strongest for coding work, and shows each pick | As described | e2e auto-model |
| 61.2 | Corner: connection with one model | Always that model | unit model-router.test.ts |

**End-to-end tests (real app)**

- KR-127: Auto routes a simple question to the fast model and coding work to the strongest, and shows each pick (`e2e/auto-model.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/__tests__/model-router.test.ts` (12 tests): is recognised and resolves to the connection default everywhere a real model is needed; reads the size class from the name; uses Haiku, the newest Sonnet and the default for Anthropic; never goes above the default model the user picked; uses the small and the large model of a custom endpoint; follows the Best / Balanced / Fast picks of a Pi connection; has nothing to choose with a single model; prefers models that read images when the message has some; maps demand to a tier; routes simple turns to the fast model and complex ones to the strongest; sends balanced turns to the strong model when there is no mid-sized one; falls back to the only model
- `packages/server-core/src/decisions/auto-model.test.ts` (6 tests): rounds a confident rating and ignores an unsure one; rates pushback and hard-to-undo requests at least substantial; uses the local rules when the decision layer is off, without any call; asks the decision model when the toggle is on; reuses the adaptive-thinking answer for the turn instead of asking again; falls back to the rules on an unsure answer or a failed call
- `packages/server-core/src/sessions/auto-model-route.test.ts` (3 tests): runs simple requests on the fast model and coding work on the strongest, and records each pick; uses the only model of a single-model connection; leaves a session with a fixed model alone
- `packages/app-ui/src/renderer/event-processor/handlers/__tests__/turn-model-routed.test.ts` (3 tests): records the model Auto picked on the turn's user message only; leaves the state alone for an unknown message; finds the bubble by its optimistic id
