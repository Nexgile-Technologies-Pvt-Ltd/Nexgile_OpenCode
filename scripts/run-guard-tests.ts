/**
 * Run the guard tests: the ones that read the whole repository, so a change in one place turns them red in another.
 *
 *   bun run test:guards
 *
 * Each row names a list, a document or a rule that a new table, route, string, switch or migration must also satisfy.
 * Run them before every push to `main`: the tests of the module you changed do not include them, and a push that
 * misses one is found only by CI, after other people have built on it. They run in groups, one after the other
 * (GROUP): together they take two to three minutes, and up to 5 GB of memory.
 * A guard that fails on `main` and is not here belongs in this list.
 */

import { existsSync } from 'fs'
import { resolve } from 'path'

/** A test file or folder, and what a change must keep in step for it to pass. */
export const GUARD_TESTS: ReadonlyArray<{ path: string; keeps: string }> = [
  { path: 'infra/dr/__tests__/tables-list.test.ts', keeps: 'infra/dr/tables.json lists every table a migration makes' },
  { path: 'packages/db/src/__tests__', keeps: 'migration files: numbers without a gap, names, additive changes' },
  { path: 'scripts/__tests__/waited-for-refusals.test.ts', keeps: 'every expect(…).rejects and expect(…).resolves of a test has its "await": from Bun 1.5 on nothing else waits for it' },
  { path: 'apps/agent-console/src/__tests__/it-is-built.test.ts', keeps: 'the Console can be built: its start with the largest page fits into its budget, also with what others have added today' },
  { path: 'apps/cloud-runner/src/__tests__/check-imports.test.ts', keeps: 'a package that the workspace program loads names what it imports in its own package.json: the image has nothing else' },
  { path: 'scripts/__tests__/whole-signs.test.ts', keeps: 'the Runtime, its Console and Studio cut a text with startOf, endOf and shortText (@nexgile/agent-spec/cut): never through the middle of an emoji' },
  { path: 'scripts/__tests__/looked-for.test.ts', keeps: 'every search field finds a text with and without its marks: lists and pickers take `holdsWords`' },
  { path: 'scripts/__tests__/press-when-let-go.test.ts', keeps: 'a button, a link and an option act when they are let go, and not while the button is still down' },
  { path: 'scripts/__tests__/data-inventory.test.ts', keeps: 'docs/privacy/data-inventory.md names every table and column with personal data' },
  { path: 'apps/platform-api/src/privacy/__tests__/export.test.ts', keeps: 'the personal export covers the tables that hold a person' },
  { path: 'apps/platform-api/src/__tests__', keeps: 'each use of the system database is on the allowed list' },
  { path: 'apps/platform-api/src/config.test.ts', keeps: 'every setting of platform-api is read and documented' },
  { path: 'apps/platform-api/src/audit/__tests__/catalogue.test.ts', keeps: 'docs/cloud/audit-log.md, and who may read audit_events' },
  { path: 'apps/platform-api/src/modules/storage/__tests__/classes.test.ts', keeps: 'the classes of stored objects and their owners' },
  { path: 'apps/platform-api/src/http/__tests__/openapi.test.ts', keeps: 'the OpenAPI snapshot (cd apps/platform-api && bun scripts/openapi.ts)' },
  { path: 'apps/platform-api/src/studio/access/__tests__/routes-by-right.test.ts', keeps: 'every route of Studio is asked as somebody to whom the project is shut, with each right and each role (routes-by-right.ts beside it)' },
  { path: 'apps/platform-api/src/modules/address-lists/__tests__/doors.test.ts', keeps: 'every way into an organisation says what it does about its list of addresses (doors.ts beside it)' },
  { path: 'apps/platform-api/src/modules/usage/__tests__/ai-use-guard.test.ts', keeps: 'whoever asks a model asks the budgets first and counts what was used' },
  { path: 'apps/platform-api/src/notifications/email/__tests__/templates.test.ts', keeps: 'every email in all of its branches, also for an organisation without AI' },
  { path: 'apps/platform-api/src/mcp/__tests__/tools-snapshot.test.ts', keeps: 'the snapshot of the MCP tools' },
  { path: 'apps/platform-api/src/flags/__tests__', keeps: 'kill switches: registry, runbook and expiry' },
  { path: 'apps/platform-api/src/notifications/__tests__/catalogue.test.ts', keeps: 'the catalogue of notification types' },
  { path: 'apps/web/src/notifications/__tests__/catalogue.test.ts', keeps: 'the web app shows every notification type' },
  { path: 'apps/web/src/shell/__tests__/space-wording.test.tsx', keeps: 'a sentence that says "organisation" has its wording for a personal space' },
  { path: 'packages/shared/src/projects/__tests__/one-project-concept.test.ts', keeps: 'the word "project" (NAM-05)' },
  { path: 'packages/shared/src/i18n/__tests__', keeps: 'names, key prefixes and the size of the English strings' },
  { path: 'apps/web/src/shell/__tests__/platform-calls.test.ts', keeps: 'the shell calls the API only through the platform client' },
  { path: 'apps/web/src/specs/__tests__/platform-calls.test.ts', keeps: 'Specs calls the API only through the platform client' },
  { path: 'apps/web/src/host/__tests__/method-coverage.test.ts', keeps: 'every method of the app has its place in the web app, and docs/cloud/features-in-the-browser.md says it (bun run apps/web/scripts/print-dispositions.ts)' },
  { path: 'apps/web/src/studio/__tests__/start.test.ts', keeps: 'the start of the web app names no text of Studio, which its build refuses' },
  { path: 'apps/web/src/studio/runtimes/__tests__/runtimes.test.tsx', keeps: 'what has to be repaired in a Runtime (problems.about.* of its Console) is said in Studio in the same words' },
  { path: 'apps/web/src/specs/agent/__tests__/action-ids.test.ts', keeps: 'the ids of the agent\'s actions' },
  { path: 'apps/web/src/__tests__/format.test.ts', keeps: 'dates and numbers go through the one formatter' },
  { path: 'apps/web/src/settings/__tests__/list-readers.test.ts', keeps: 'a reader of a list stores nothing by itself: the answer for the filter of before can come last (useSaidBeside)' },
  { path: 'apps/web/src/privacy/__tests__/privacy-pages.test.ts', keeps: 'the privacy pages' },
  { path: 'apps/web/src/shell/__tests__/has-selectors.test.ts', keeps: 'no style sheet of the web app asks :has() about an attribute alone: each new element would have its surroundings styled again, on every page' },
  { path: 'apps/web/src/__tests__/style-sheets.test.ts', keeps: 'every style sheet of the web app can be read by the program that makes it smaller' },
  { path: 'apps/web/src/__tests__/text-size.test.ts', keeps: 'the text of the web app follows the size that the person set in the browser: no letters in px' },
  { path: 'apps/web/src/__tests__/pale-text.test.ts', keeps: 'text that a person reads has a contrast of 4.5 to 1' },
  { path: 'apps/web/src/__tests__/label-in-name.test.ts', keeps: 'a button that shows words has them in its name' },
  { path: 'apps/web/src/__tests__/enter-key.test.ts', keeps: 'a field that does something at Enter says so to the keyboard of a phone (enterKeyHint)' },
  { path: 'apps/web/src/__tests__/focus-lost.test.ts', keeps: 'whether the focus is lost is asked with isFocusLost' },
  { path: 'apps/web/src/__tests__/given-refs.test.ts', keeps: 'a component that is given a ref hands it on' },
  { path: 'apps/web/src/__tests__/shared-ui-parts.test.ts', keeps: 'a page takes the part of @nexgile/ui that it needs, never all of it' },
  { path: 'apps/web/src/shell/__tests__/api-routes.test.ts', keeps: 'the first JavaScript of the web app brings no route and no schema that the first page does not need' },
  { path: 'apps/web/src/shell/__tests__/flags-three-answers.test.ts', keeps: 'a switch that answers "wait", "on" or "off" is compared, not taken for a yes' },
  { path: 'apps/web/src/shell/__tests__/late-answers.test.ts', keeps: 'an answer that comes late leads nobody away from where they went on to (wayFromHere)' },
  { path: 'apps/web/src/shell/__tests__/taken-while-drawn.test.ts', keeps: 'no page takes something in its drawing that is gone once it was read (useTaken)' },
  { path: 'apps/web/src/shell/__tests__/whole-list.test.ts', keeps: 'who sets something for all repositories of an organisation asks for all of them' },
  { path: 'apps/web/src/specs/__tests__/whole-lists.test.ts', keeps: 'a list of Specs that is not whole says so' },
  { path: 'apps/web/src/specs/__tests__/says-that-it-waits.test.ts', keeps: 'a part of Specs that comes only with its answer says that it waits, so nothing below it is pushed down' },
  { path: 'apps/web/src/specs/__tests__/taken-away.test.ts', keeps: 'a thing that two people take away at once is gone for both, and not "not found"' },
  { path: 'apps/web/src/specs/__tests__/activity-verbs.test.ts', keeps: 'Recent activity has a sentence for everything that the platform writes into it' },
  { path: 'apps/web/src/specs/__tests__/limit-words.test.ts', keeps: 'every limit of Specs says what is full, and what to do' },
  { path: 'apps/web/src/specs/__tests__/refusal-words.test.ts', keeps: 'every refusal of Specs says why' },
  { path: 'scripts/__tests__/knowledge-file-readers.test.ts', keeps: 'the code that sees knowledge files of every reader is listed with its reason' },
  { path: 'scripts/__tests__/role-names.test.ts', keeps: 'every place asks for a right, never for the name of a role: own roles count there too (docs/cloud/roles.md)' },
  { path: 'scripts/__tests__/private-area-readers.test.ts', keeps: 'the code that sees private areas which are not its reader\'s is listed with its reason' },
  { path: 'scripts/__tests__/company-map-words.test.ts', keeps: 'texts (keys with companyMap) and guides (company-map*.md) of the company map use the words of docs/cloud/company-map-words.md' },
  { path: 'scripts/__tests__/map-point-words.test.ts', keeps: 'packages/shared/src/databases/point-words.ts: each sentence that a program writes beside a draft of the company map has a text in every language of the app' },
  { path: 'scripts/__tests__/company-map-run.test.ts', keeps: 'docs/cloud/company-map-run.md: each job and switch of the company map that it names is there, and no job is left out' },
  { path: 'scripts/__tests__/skills-guide.test.ts', keeps: 'the table of docs/specs/skills.md says the version of every built-in skill' },
  { path: 'scripts/__tests__/limits-catalogue.test.ts', keeps: 'docs/cloud/limits.md (bun scripts/limits/catalogue.ts)' },
  { path: 'apps/platform-api/src/modules/settings-api/__tests__/every-setting.test.ts', keeps: 'every setting of an organisation can be kept in code, or says why only a person sets it (apps/platform-api/src/modules/settings-api/kinds/words.ts, docs/cloud/settings-api.md)' },
  { path: 'apps/platform-api/test/limits-policy.test.ts', keeps: 'each route keeps the bound of its kind, or says why not (apps/platform-api/test/limits-exemptions.ts)' },
  { path: 'infra/tests/pentest/__tests__/pentest-docs.test.ts', keeps: 'docs/security/pentest-scope.md names every route without a session' },
  { path: 'scripts/__tests__/no-node-in-pages.test.ts', keeps: 'no module that a page reads takes something from Node: one line of it closes every page that reads it (the build says the same, bun run check:app-ui-browser)' },
  { path: 'scripts/__tests__/doors-of-cowork.test.ts', keeps: 'docs/security/doors-of-cowork.md names every way into Cowork: routes, channels, ports, domains and the calls that skip safeFetch (LST-5)' },
  { path: 'scripts/__tests__/doors-and-rules.test.ts', keeps: 'every way into Cowork, every right, every kind of rule and every kind of setting has its fields in docs/security/doors-and-rules.md (LST-3)' },
  { path: 'packages/platform-client/test/bidi-names.test.ts', keeps: 'no route takes a hidden sign that turns text around in a name' },
  { path: 'packages/platform-client/test/internal/runner-control.test.ts', keeps: 'the list of the routes of the runner' },
  { path: 'packages/platform-client/test/browser-safe.test.ts', keeps: 'the size of the platform client in a browser' },
  { path: 'apps/web/build/__tests__/locale-split.test.ts', keeps: 'every page of the settings, of Cowork and of Specs loads its words with it (apps/web/build/locale-split.ts)' },
  { path: 'infra/tests/image-rules.test.ts', keeps: 'the rules for every Dockerfile of infra/images.json' },
  { path: 'infra/tests/image-notices.test.ts', keeps: 'every image has its licence texts' },
  { path: 'apps/platform-api/scripts/__tests__/dev-notify.test.ts', keeps: 'each notification type can be sent on this computer, or the script says why not' },
  { path: 'scripts/__tests__/metric-catalogue.test.ts', keeps: 'the catalogue of metrics' },
  { path: 'scripts/__tests__/cloud-features-doc.test.ts', keeps: 'docs/cloud-features.md names every channel' },
  { path: 'scripts/__tests__/runbook-index.test.ts', keeps: 'docs/runbooks/README.md lists every runbook' },
  { path: 'scripts/__tests__/guide-examples.test.ts', keeps: 'every YAML example of a guide can be read by a program, because people copy it as it stands' },
  { path: 'scripts/__tests__/runbook-links.test.ts', keeps: 'each alert has its runbook, and links lead somewhere' },
  { path: 'scripts/__tests__/adr-index.test.ts', keeps: 'docs/adr/README.md lists every record' },
  { path: 'scripts/__tests__/subprocessors.test.ts', keeps: 'the list of companies that process data' },
  { path: 'scripts/__tests__/color-classes.test.ts', keeps: 'every colour class of a role (bg-info-tint, border-destructive/50) is a colour of packages/ui/src/styles/tokens.css' },
  { path: 'scripts/__tests__/number-fields.test.ts', keeps: 'no form takes a number with the field of the browser (type="number"), which makes 250 of "2,50"' },
  { path: 'scripts/__tests__/text-size-classes.test.ts', keeps: 'every text-… size class is a role of packages/ui/src/styles/tokens.css' },
  { path: 'scripts/__tests__/package-scripts.test.ts', keeps: 'every script of package.json names a file that exists' },
  { path: 'scripts/__tests__/mock-module-hygiene.test.ts', keeps: 'module mocks stay out of files that share a process' },
  { path: 'scripts/__tests__/agent-new-parts.test.ts', keeps: 'each kind of step, kind of connection and field of a package is known in every place that has to know it (scripts/agent-new-parts.ts, docs/agents/new-parts.md)' },
  { path: 'scripts/__tests__/agent-packages-scope.test.ts', keeps: 'the agent Runtime never loads the coding agent: what each folder may import (scripts/ci/agent-packages-scope.ts)' },
  { path: 'scripts/__tests__/agent-gateway.test.ts', keeps: 'nothing in the agent Runtime calls a business system but the gateway' },
  { path: 'scripts/__tests__/agent-addresses.test.ts', keeps: 'which addresses the agent Runtime may call stands in one place (packages/agent-runtime/src/http/addresses.ts)' },
  { path: 'scripts/__tests__/harm-page.test.ts', keeps: 'the choices of the page "Harmful content" of the agents mean the same as the rules of the Runtime' },
  { path: 'scripts/__tests__/checks-page.test.ts', keeps: 'what the page "Checks of your own" of the agents sends and asks a second administrator for is what the Runtime means' },
  { path: 'scripts/__tests__/links-of-emails.test.ts', keeps: 'every email of the agents opens a page of the Console that is there, for whoever gets it' },
  { path: 'scripts/__tests__/http-service-page.test.ts', keeps: 'the page for a connection over HTTP has words and a place for every setting, and turns them into the same settings' },
  { path: 'scripts/__tests__/database-page.test.ts', keeps: 'the page "Add a database" has a card, words and a place for every system and setting that the Runtime can read, and turns them into the same settings' },
  { path: 'scripts/__tests__/document-system-page.test.ts', keeps: 'the page "Connect documents" has words, steps and a place for every document system, way to sign in and setting that the Runtime can read, and asks for a second administrator exactly where the Runtime does' },
  { path: 'scripts/__tests__/sources-page.test.ts', keeps: 'what somebody may write about a website that a knowledge base reads, and why a page of it is not there, are the same on the page of the Console and in the Runtime' },
  { path: 'scripts/__tests__/knowledge-base-page.test.ts', keeps: 'who may do what with a knowledge base, and what a setting of its search may be, are the same on the pages of the Console and in the Runtime' },
  { path: 'apps/agent-runtime/src/__tests__/log-page.test.ts', keeps: 'docs/agents/log.md says of each warning and error in the log of the Runtime what to do about it, and no line has the text of an error in it' },
  { path: 'scripts/__tests__/numbers-alone.test.ts', keeps: 'a number that stands alone on a page of the web app has the separators of the reader (`formatNumber`)' },
  { path: 'apps/web/e2e/support/__tests__/languages.test.ts', keeps: 'a browser test that gives a person another language has a person of its own: the language stays with them' },
  { path: 'scripts/__tests__/agents-guide.test.ts', keeps: 'docs/agents/guide names buttons and pages by the words that stand on them, and no link in docs/agents leads nowhere' },
  { path: 'scripts/__tests__/63-gaps.test.ts', keeps: 'docs/agents/plans/63-gaps.md names, for each of the 63 lines, pages, tests and guide pages that are there' },
  { path: 'scripts/__tests__/what-is-there.test.ts', keeps: 'docs/agents/what-is-there.md counts the systems, the parts and the groups as the product has them' },
  { path: 'scripts/__tests__/agents-threat-model.test.ts', keeps: 'docs/security/agents-threat-model.md names tests that exist, by their name' },
  { path: 'scripts/__tests__/agent-tries.test.ts', keeps: 'docs/security/agent-tries.md: each try to get around the walls of an agent names a test that exists' },
  { path: 'scripts/__tests__/company-map-tries.test.ts', keeps: 'docs/security/company-map-tries.md: each try to get around the walls of the company map names a test that exists' },
  { path: 'scripts/__tests__/company-map-threats.test.ts', keeps: 'docs/security/company-map.md: each rule of the company map names a test that exists, or the issue that brings it' },
  { path: 'scripts/__tests__/agent-lists.test.ts', keeps: 'docs/agents/database.md says of every table of the agent Runtime what it holds, who writes it and how long its rows stay' },
  { path: 'scripts/__tests__/docs-addresses.test.ts', keeps: 'docs/: each address of the API is one of the platform or of the agent Runtime, with fields that its route takes' },
  { path: 'scripts/__tests__/python-kit-packages.test.ts', keeps: 'the kit for Python writes every field of the package format (sdks/python), with the same bytes' },
  { path: 'scripts/__tests__/browser-tests-load.test.ts', keeps: 'Node can load every browser test of the web app: one that it cannot load stops all the others' },
  { path: 'scripts/__tests__/ci-coverage.test.ts', keeps: 'CI type-checks, lints and tests every package' },
  { path: 'scripts/__tests__/workflow-rules.test.ts', keeps: 'the rules of the GitHub workflows' },
  { path: 'scripts/__tests__/cloud-ci-workflow.test.ts', keeps: 'cloud-ci.yml watches every package that the API, the runner and the web app load' },
  { path: 'infra/dev/seed/__tests__/github-fixtures.test.ts', keeps: 'the repositories of the fake GitHub' },
  { path: 'scripts/__tests__/choice-in-sight.test.ts', keeps: 'a list whose choice the arrow keys move keeps that choice in sight' },
  { path: 'scripts/__tests__/name-order.test.ts', keeps: 'names stand in one order in the service, the database and the web app: "Step 2" before "Step 10"' },
  { path: 'scripts/__tests__/slow-expressions.test.ts', keeps: 'no regular expression of the server takes longer than a moment on a line of 600 equal signs, which anybody can send' },
  { path: 'scripts/__tests__/oss-harness.test.ts', keeps: 'every page, route and channel is in one group of scripts/oss-harness/features.ts' },
]

/** The rows whose file or folder is gone. */
export function missingGuards(root: string): string[] {
  return GUARD_TESTS.filter(({ path }) => !existsSync(resolve(root, path))).map(({ path }) => path)
}

/**
 * So many files share one process. What the tests read stays in the memory of their process until it ends: all of them
 * in one needed more than 9 GB, and a machine of 16 GB stopped it while something else ran.
 */
const GROUP = 15

/** The files of each process, in the order of the list: every one once. */
export function guardGroups(paths: readonly string[] = GUARD_TESTS.map(({ path }) => path), size = GROUP): string[][] {
  return Array.from({ length: Math.ceil(paths.length / size) }, (_, at) => paths.slice(at * size, (at + 1) * size))
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..')
  const missing = missingGuards(root)
  if (missing.length > 0) {
    console.error(`test:guards: not found, correct scripts/run-guard-tests.ts: ${missing.join(', ')}`)
    process.exit(1)
  }
  const groups = guardGroups()
  // a red group does not stop the next one, so one run names everything that is red
  const red = groups.flatMap((paths, at) => {
    console.log(`\ntest:guards: group ${at + 1} of ${groups.length}`)
    const { exitCode, signalCode } = Bun.spawnSync([process.execPath, 'test', ...paths.map((path) => `./${path}`)], { cwd: root, stdout: 'inherit', stderr: 'inherit', stdin: 'ignore' })
    return exitCode === 0 ? [] : [`${at + 1}${signalCode ? ` (ended by ${signalCode}, which is mostly a lack of memory)` : ''}`]
  })
  if (red.length > 0) {
    console.error(`\ntest:guards: red in group ${red.join(', ')} of ${groups.length}. What each guard keeps in step is in scripts/run-guard-tests.ts.`)
    process.exit(1)
  }
  console.log(`\ntest:guards: all ${GUARD_TESTS.length} files are green, in ${groups.length} groups.`)
}
