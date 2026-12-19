# Spec Markdown corpus

One folder per sample, holding one file whose name gives the document kind: `requirements.md`, `bugfix.md`, `design.md`, `tasks.md`, `steering.md`, `product.md`, and `system-design.md` for `system_design`. `codec.test.ts` checks that each file round-trips byte for byte. The files are never converted on checkout (`.gitattributes` in this folder), because several of them test line endings, a byte-order mark and a missing final newline.

To add a case: make a folder named after its source (for a test, `<test file>-test-<constant or l<line>>`, or `-e2e-` for an end-to-end test; for a hand-written case, `edge-<what it tests>`), put the document in it under its kind's file name, add a row below, run `bun run packages/spec-editor/scripts/corpus-checksums.ts` (it records each file's SHA-256 in `SHA256SUMS`, so a file changed by mistake fails the test), and run `bun test packages/spec-editor`.

139 files.

## Samples from the repository's tests

Copied byte for byte from string literals and constants of these tests on main (2026-11-29). Template literals were evaluated as the test evaluates them. `packages/server-core/src/sessions/spec-request.test.ts` and `apps/electron/e2e/specs.e2e.ts` hold no spec text of their own: they write documents through the templates below.

| File | Test | Where |
|---|---|---|
| `analyze-test-doc/requirements.md` | `packages/spec-model/src/__tests__/analyze.test.ts` | `DOC` at line 4 |
| `analyze-test-l55/requirements.md` | `packages/spec-model/src/__tests__/analyze.test.ts` | literal at line 55 |
| `analyze-test-l80/requirements.md` | `packages/spec-model/src/__tests__/analyze.test.ts` | literal at line 80 |
| `bugfix-test-l10/requirements.md` | `packages/spec-model/src/__tests__/bugfix.test.ts` | literal at line 10 |
| `bugfix-test-l44/bugfix.md` | `packages/spec-model/src/__tests__/bugfix.test.ts` | literal at line 44 |
| `bugfix-test-md/bugfix.md` | `packages/spec-model/src/__tests__/bugfix.test.ts` | `md` at line 16 |
| `ears-test-l75/requirements.md` | `packages/spec-model/src/__tests__/ears.test.ts` | literal at line 75 |
| `mentions-test-l38/tasks.md` | `packages/shared/src/specs/__tests__/mentions.test.ts` | literal at line 38 |
| `property-tests-test-l149/requirements.md` | `packages/shared/src/specs/__tests__/property-tests.test.ts` | literal at line 149 |
| `property-tests-test-l64/requirements.md` | `packages/shared/src/specs/__tests__/property-tests.test.ts` | literal at line 64 |
| `property-tests-test-requirements/requirements.md` | `packages/shared/src/specs/__tests__/property-tests.test.ts` | `REQUIREMENTS` at line 26 |
| `run-plan-test-md/tasks.md` | `packages/shared/src/specs/__tests__/run-plan.test.ts` | `MD` at line 7 |
| `spec-checkpoint-test-broken/requirements.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | `BROKEN` at line 13 |
| `spec-checkpoint-test-design/design.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | `DESIGN` at line 12 |
| `spec-checkpoint-test-l146/requirements.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | literal at line 146 |
| `spec-checkpoint-test-l155/requirements.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | literal at line 155 |
| `spec-checkpoint-test-l174/requirements.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | literal at line 174 |
| `spec-checkpoint-test-l217/tasks.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | literal at line 217 |
| `spec-checkpoint-test-requirements/requirements.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | `REQUIREMENTS` at line 11 |
| `spec-checkpoint-test-tasks/tasks.md` | `packages/server-core/src/sessions/spec-checkpoint.test.ts` | `tasks` at line 206 |
| `spec-ears-lint-test-bugfix/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-ears-lint.test.ts` | `bugfix` at line 172 |
| `spec-ears-lint-test-l318/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-ears-lint.test.ts` | literal at line 318 |
| `spec-ears-lint-test-l401/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-ears-lint.test.ts` | literal at line 401 |
| `spec-ears-lint-test-l402/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-ears-lint.test.ts` | literal at line 402 |
| `spec-parse-test-bugfix/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | `BUGFIX` at line 252 |
| `spec-parse-test-kiro/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | `kiro` at line 86 |
| `spec-parse-test-l115/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 115 |
| `spec-parse-test-l133/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 133 |
| `spec-parse-test-l153/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 153 |
| `spec-parse-test-l185/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 185 |
| `spec-parse-test-l186/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 186 |
| `spec-parse-test-l194/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 194 |
| `spec-parse-test-l243/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 243 |
| `spec-parse-test-l287/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 287 |
| `spec-parse-test-l298/bugfix.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 298 |
| `spec-parse-test-l457/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 457 |
| `spec-parse-test-l469/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 469 |
| `spec-parse-test-l553/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 553 |
| `spec-parse-test-l567/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 567 |
| `spec-parse-test-l579/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 579 |
| `spec-parse-test-l596/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 596 |
| `spec-parse-test-l646/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 646 |
| `spec-parse-test-l648/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 648 |
| `spec-parse-test-l649/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 649 |
| `spec-parse-test-l694/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | literal at line 694 |
| `spec-parse-test-requirements/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | `REQUIREMENTS` at line 35 |
| `spec-parse-test-tasks/tasks.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | `TASKS` at line 335 |
| `spec-parse-test-text/requirements.md` | `packages/spec-model/src/grammar/__tests__/spec-parse.test.ts` | `text` at line 208 |
| `spec-property-tests-e2e-requirements/requirements.md` | `apps/electron/e2e/spec-property-tests.e2e.ts` | `REQUIREMENTS` at line 49 |
| `spec-qa-fixes-e2e-l104/requirements.md` | `apps/electron/e2e/spec-qa-fixes.e2e.ts` | literal at line 104 |
| `spec-qa-fixes-e2e-l107/requirements.md` | `apps/electron/e2e/spec-qa-fixes.e2e.ts` | literal at line 107 |
| `spec-qa-fixes-e2e-l74/tasks.md` | `apps/electron/e2e/spec-qa-fixes.e2e.ts` | literal at line 74 |
| `spec-task-hooks-e2e-l89/tasks.md` | `apps/electron/e2e/spec-task-hooks.e2e.ts` | literal at line 89 |
| `spec-task-hooks-test-tasks/tasks.md` | `packages/server-core/src/specs/spec-task-hooks.test.ts` | `TASKS` at line 77 |
| `spec-task-runner-test-tasks/tasks.md` | `packages/server-core/src/specs/spec-task-runner.test.ts` | `TASKS` at line 52 |
| `spec-workflows-e2e-l138/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 138 |
| `spec-workflows-e2e-l179/bugfix.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 179 |
| `spec-workflows-e2e-l275/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 275 |
| `spec-workflows-e2e-l276/design.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 276 |
| `spec-workflows-e2e-l279/design.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 279 |
| `spec-workflows-e2e-l351/design.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 351 |
| `spec-workflows-e2e-l352/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 352 |
| `spec-workflows-e2e-l356/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 356 |
| `spec-workflows-e2e-l415/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 415 |
| `spec-workflows-e2e-l457/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 457 |
| `spec-workflows-e2e-l492/tasks.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 492 |
| `spec-workflows-e2e-l566/requirements.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 566 |
| `spec-workflows-e2e-l567/design.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 567 |
| `spec-workflows-e2e-l568/tasks.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 568 |
| `spec-workflows-e2e-l622/tasks.md` | `apps/electron/e2e/spec-workflows.e2e.ts` | literal at line 622 |
| `storage-test-l102/tasks.md` | `packages/shared/src/specs/__tests__/storage.test.ts` | literal at line 102 |
| `storage-test-l129/requirements.md` | `packages/shared/src/specs/__tests__/storage.test.ts` | literal at line 129 |
| `sync-test-md/tasks.md` | `packages/spec-model/src/__tests__/sync.test.ts` | `MD` at line 5 |
| `tasks-md-test-l106/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 106 |
| `tasks-md-test-l111/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 111 |
| `tasks-md-test-l115/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 115 |
| `tasks-md-test-l134/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 134 |
| `tasks-md-test-l135/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 135 |
| `tasks-md-test-l143-143/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 143 |
| `tasks-md-test-l143/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 143 |
| `tasks-md-test-l43/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 43 |
| `tasks-md-test-l49/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 49 |
| `tasks-md-test-l61/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 61 |
| `tasks-md-test-l82/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | literal at line 82 |
| `tasks-md-test-plan/tasks.md` | `packages/spec-model/src/__tests__/tasks-md.test.ts` | `PLAN` at line 15 |

## Template outputs and steering drafts

Generated by calling the function on main (2026-11-29).

| File | Source |
|---|---|
| `template-requirements/requirements.md` | `buildRequirementsTemplate({ featureName: "Share notes", introduction: … })` (`packages/spec-model/src/ears.ts`) |
| `template-requirements-no-intro/requirements.md` | `buildRequirementsTemplate({ featureName: "Share notes" })` |
| `template-bugfix/bugfix.md` | `buildBugfixTemplate({ title, report })` (`packages/spec-model/src/bugfix.ts`) |
| `template-bugfix-no-report/bugfix.md` | `buildBugfixTemplate({ title })` |
| `template-design-high-level/design.md` | `buildDesignTemplate("Share notes", "high-level")` (`packages/spec-model/src/flows.ts`) |
| `template-design-low-level/design.md` | `buildDesignTemplate("Share notes", "low-level")` |
| `template-design-starter/design.md` | `buildStarterDocument("design", …)` (`packages/spec-model/src/starter-documents.ts`) |
| `template-bugfix-design/design.md` | `buildBugfixDesignTemplate("Login loops")` |
| `template-bugfix-tasks/tasks.md` | `buildBugfixTasksTemplate()` |
| `template-tasks-starter/tasks.md` | `buildStarterDocument("tasks", …)`: the starter tasks.md with its HTML comment |
| `steering-draft-product/steering.md` | `renderProductDoc(analyzeProject(<this repository>))` (`packages/shared/src/steering/generate.ts`), 2026-11-29 |
| `steering-draft-tech/steering.md` | `renderTechDoc(analyzeProject(<this repository>))`, 2026-11-29 |
| `steering-draft-structure/steering.md` | `renderStructureDoc(analyzeProject(<this repository>))`, 2026-11-29 |

## Measured cases and edge cases

Written by hand for this package.

| File | What it holds |
|---|---|
| `measured-tasks-md-plan-depends/tasks.md` | The issue's measured loss: the `PLAN` sample of `tasks-md.test.ts` with `- [ ]* 2.2`, its `_Depends:` line, `[-]` and `[~]` |
| `measured-requirements-ears/requirements.md` | The measured requirements sample with EARS criteria and `**User Story:**` lines |
| `measured-design-mermaid/design.md` | The measured design sample with a Mermaid fence |
| `edge-crlf/tasks.md` | CRLF line endings throughout |
| `edge-mixed-line-endings/requirements.md` | CRLF and LF lines mixed in one file |
| `edge-tabs/tasks.md` | Tabs, and tabs mixed with spaces, as task indentation |
| `edge-capital-x-and-markers/tasks.md` | `[X]`, and `*` and `+` bullets |
| `edge-paren-ordered-lists/requirements.md` | Criteria numbered `1)` |
| `edge-unnumbered-tasks/tasks.md` | Tasks without ids (`t<line>` in `parseTasksMd`) |
| `edge-duplicate-ids/tasks.md` | A task id written twice (`2@<line>`) |
| `edge-fences-in-tasks/tasks.md` | Fenced code inside a task, holding a line that looks like a task |
| `edge-unclosed-fence/design.md` | A fence never closed, up to the end of the file |
| `edge-checkbox-like-link/tasks.md` | `[PR](url)` text and other lines that look like a checkbox (`CHECKBOX_LIKE`) |
| `edge-tables-html/design.md` | A table with alignment and an escaped pipe, `<details>`, an HTML comment over two lines, a `<div>`, a footnote and a link reference definition |
| `edge-unicode/requirements.md` | Devanagari, emoji with ZWJ sequences, combining marks, Arabic and Hebrew, a zero-width space |
| `edge-bom/tasks.md` | A byte-order mark before the first line |
| `edge-no-final-newline/tasks.md` | No newline after the last line |
| `edge-leading-and-trailing-blank-lines/requirements.md` | Blank lines before the first block and after the last |
| `edge-images/design.md` | A Markdown image with a title, and an inline image with a relative path |
| `edge-unsafe-links/design.md` | `javascript:`, `data:` and `vbscript:` links, and an HTML `<a href="javascript:…">` |
| `edge-windows-paths/tasks.md` | Backslash paths and spaces in `_Files:_` and link destinations |
| `edge-deep-ids/tasks.md` | Task ids four levels deep (one more than the grammar reads) |
| `edge-ordered-task-markers/tasks.md` | Tasks written after `1.` markers (`parseTasksMd` reads them) |
| `edge-headings/design.md` | Setext headings, closing hashes, an escaped `#`, an empty heading, seven hashes (text) |
| `edge-inline-marks/requirements.md` | `*`/`_` italics, `**`/`__` bold, strike, code spans with stars, escapes, both hard breaks |
| `edge-empty/tasks.md` | An empty file |
| `edge-whitespace-only/tasks.md` | Spaces and a tab only |
| `edge-steering-crlf-front-matter/steering.md` | Steering front matter with CRLF endings |
| `edge-steering-empty-front-matter/steering.md` | Empty front matter directly followed by a heading |
| `edge-steering-no-front-matter/steering.md` | A `---` that is not at the start (a thematic break, not front matter) |
| `edge-product/product.md` | Product document with front matter |
| `edge-system-design/system-design.md` | System design document with a Mermaid fence (kind `system_design`) |
| `edge-skill/skill.md` | Project skill with name, description, category and an unknown key with a comment in its front matter (kind `skill`, SSK-1) |
| `edge-feature/feature.md` | Feature document with the five feature sections, a table, EARS lines, a nested list, other scripts and emoji, and a relative link (kind `feature`, DOC-1) |
| `edge-knowledge/knowledge.md` | Knowledge note with headings, a nested list, a quote, other scripts and emoji, and a relative link (kind `knowledge`, KB-3) |
| `edge-blockquote-nesting/requirements.md` | Nested quotes and a lazy continuation line |
| `edge-nested-lists/design.md` | Bullet and ordered lists nested three levels |
| `edge-bugfix-ids/bugfix.md` | Bugfix criteria with C/E/U ids (`SPEC_CRITERION_ID_REGEX`) |

## Live agent output

Written by `deepseek-chat` (the API served it as `deepseek-flash`) on 2026-11-29 in the SPC-15 M1 live
run, from this repository's own prompts, unedited: the Quick Spec agent (`getQuickSpecAgentPrompt`)
for "export notes as CSV" and the Bug Fix agent (`getBugfixAgentPrompt`) for "login loops after a
password reset". They hold what agents really write: a stray closing tag right after the task list,
tasks as `1. [ ] …` without ids (which only `parseTasksMd` reads), and no final newline.

| File | Agent and document |
|---|---|
| `live-deepseek-quick-spec-requirements/requirements.md` | Quick Spec agent, requirements.md |
| `live-deepseek-quick-spec-design/design.md` | Quick Spec agent, design.md |
| `live-deepseek-quick-spec-tasks/tasks.md` | Quick Spec agent, tasks.md |
| `live-deepseek-bugfix-bugfix/bugfix.md` | Bug Fix agent, bugfix.md |
| `live-deepseek-bugfix-design/design.md` | Bug Fix agent, design.md |
| `live-deepseek-bugfix-tasks/tasks.md` | Bug Fix agent, tasks.md |

## Generated in the tests, not stored here

- A document of exactly 512 KB (`SPECS_MAX_DOCUMENT_BYTES`), and one of 100 KB, built from repeated corpus tasks in `codec.test.ts` and `perf.test.ts`; one byte more than 512 KB is refused with `SpecDocTooLarge`.
- The hostile inputs of `hostile.test.ts` (100,000 `*`, `[` and backticks, deeply nested lists and quotes, a 512 KB line, 10,000 seeded random strings).
