# i18n: one English locale file for Desktop, Cloud and Specs

Every user-visible string of every product lives in `locales/en.json`: the desktop app, the web app (`apps/web`), the services (`apps/platform-api`, `apps/cloud-runner`) and the Specs packages. The same lints cover all of them, so a missing or misspelled key fails CI instead of showing a raw key to a person. English is the source. The other languages of the web app (`app-languages.ts`, behind `cloud.languages`) are made from it by a tool, and nobody who adds a text has to translate it: [docs/translations.md](../../../../docs/translations.md).

## Who owns which keys

`prefixes.ts` gives every top-level prefix, and every second-level group under `specs.`, an owner. `bun run lint:i18n:prefixes` fails on a key whose prefix or group is not registered.

| Owner | Prefixes | Folders |
|---|---|---|
| `desktop` | `tray`, and the desktop spec panel's 42 `specs` names below | only the desktop app shows them (`apps/electron/src`; the spec panel of `packages/app-ui`) |
| `shared` | the other 130 prefixes that existed before the new products (`common`, `settings`, `chat`, `threads`, `specs` itself, …) | `packages/app-ui/src`, `packages/ui/src`, `packages/shared/src`: screens the desktop app and the web app both show |
| `web` | `web.*`, `companyMap.*` | the web shell: sign-in, organisation switcher, host messages (`apps/web`), and the company map (`apps/web/src/company-map`) |
| `cloud` | `cloud.*` | the Cloud product screens: workspaces, repositories, tasks |
| `specs` | `specs.<group>.*` for the Specs-product groups below | the collaborative Specs product (`apps/web`, `apps/platform-api`, `packages/spec-*`) |
| `studio` | `studio.*` | Studio, where business agents are built, tested and released (`apps/web/src/studio`, [ADR 0033](../../../../docs/adr/0033-studio-runtime-and-adk.md)) |

### `specs.*`: desktop groups and Specs-product groups

`specs.*` was already used by the desktop spec panel (152 keys). Its 43 existing second-level names stay desktop-owned: the 13 groups `analyze`, `bugfixCheck`, `designLevel`, `doc`, `ears`, `flow`, `folder`, `prompt`, `properties`, `sync`, `tasks`, `type`, `workflow`, and the 30 leaf keys directly under `specs.` (`specs.create`, `specs.title`, …).

The Specs product uses these groups:

| Source | Groups |
|---|---|
| Binding layout (#367) | `specs.collab.*`, `specs.workItems.*`, `specs.review.*` |
| SPC epic | `specs.project.*`, `specs.members.*`, `specs.editor.*`, `specs.suggestions.*`, `specs.comments.*`, `specs.versions.*`, `specs.approvals.*`, `specs.productDocs.*`, `specs.designDocs.*`, `specs.designMap.*`, `specs.featureDesigns.*`, `specs.alerts.*`, `specs.views.*`, `specs.prs.*`, `specs.repo.*`, `specs.search.*`; EDT-7's `specs.shares.*` |
| SAG epic | `specs.agent.*`, `specs.knowledge.*`, `specs.skillsLibrary.*`, `specs.automations.*`, `specs.feedback.*`, `specs.drift.*`, `specs.codeIndex.*` |
| HND epic | `specs.connectAgent.*`, `specs.cloudRun.*`, `specs.mcp.*` |
| DOC epic (#614) | `specs.mentions.*` |
| TRC epic (#853) | `specs.sources.*`, `specs.sourcesToCheck.*`, `specs.sourceQuestions.*` |
| REG epic (#854) | `specs.openPoints.*` |
| RPL epic (#861) | `specs.migration.*` |
| RPO epic (#857) | `specs.recovery.*` (the page of a long recovery run, RPO-7) |
| DSI-4 (#1098) | `specs.terms.*` |
| DSI-5 (#1099) | `specs.figma.*` (the files in Figma of a project) |
| SRC-17 (#920) | `specs.publishing.*` (approved specs as pages in Confluence or files in SharePoint) |
| DBR-2 (#1009) | `specs.configTables.*` (configuration tables as evidence) |
| DBR-8 (#1019) | `specs.unusedCode.*` (code that is probably never used, and the lists of production that confirm it) |
| JSY-5 (#1094) | `specs.pastVersions.*` (the history a document had before Nexgile) |
| JSY epic (#855) | `specs.trackers.*` (tickets copied from the organisation's Jira, JSY-1) |
| SCP epic (#862) | `specs.cases.*` (the business case of a feedback theme, SCP-8), `specs.newRepository.*` (a new repository from a template, SCP-9) |
| RPL epic (#861) | `specs.parity.*` (what an old system did and whether the new one does it, RPL-1), `specs.transition.*` (the steps in which both run side by side, RPL-3), `specs.cutover.*` (the plan for the switch-over, its rehearsals and its run, RPL-5), `specs.places.*` (where each feature is live, RPL-7), `specs.parityRuns.*` (what both systems answered differently on the same input, RPL-6), `specs.closing.*` (closing the old system: its points, proofs and later dates, RPL-9), `specs.productMerge.*` (two or three products that become one: their features side by side and the choice for each, RPL-8) |
| New screens plan (#1848) | `specs.sheet.*` (the sheet that opens beside a list, UIK-2), `specs.oldSystem.*` (an old system in seven steps, OLD-1), `specs.codeSort.*` (code that is sorted into business and technical, OLD-2), `specs.ruleSamples.*` (a sample of rules that experts grade, OLD-5), `specs.wordChanges.*` (one word instead of another in all rules, OLD-6), `specs.oldSystemFiles.*` (what an old system does, published as pages, Excel, PDF and JSON, OLD-7), `specs.codeToday.*` (where a page says something else than the code does today, QAL-2) |
| SSK epic | `specs.skills.*` (project skills of the Specs agent; the coding agents' library is `specs.skillsLibrary.*`) |
| SGN epic (#863) | `specs.docFiles.*` (Word files and PDFs made from documents, SGN-3) |
| Enterprise gaps plan (#850) | `specs.areas.*` (access to a part of a project, SGN-7), `specs.shared.*` (requirements that several projects use, SGN-6), `specs.signatures.*` (approvals that are signed, SGN-11), `specs.measurements.*` (what was measured of the system that runs today, IMP-8), `specs.retirement.*` (the plan to retire a feature, its day and what is left of it, IMP-11), `specs.upgrades.*` (what a project has on SAP and Salesforce, and the vendors' upgrades, IMP-9), `specs.lostPrograms.*` (programs whose source is lost, DBR-10), `specs.rules.*` (the states of a feature's rules, IMP-3, and what was decided about one that looks wrong, RUL-4), `specs.ruleChecks.*` (rules sent to the people who know them, RUL-3), `specs.whatChanged.*` (what changed in the code since the rules were read, RUL-7), `specs.secondLook.*` (a second look at the code of a feature beside its rules, RUL-6), `specs.codeOwners.*` (who owns the code, and who that is here, RPO-12), `specs.urgentFixes.*` (urgent fixes and the specs they owe, IMP-5), `specs.overlaps.*` (open specs that change the same, IMP-6), `specs.impact.*` (what a spec touches, IMP-1), `specs.apiCallers.*` (who calls an API, and the plan for a change that breaks somebody, IMP-4), `specs.projectRequests.*` (requests between projects, SGN-5), `specs.guests.*` (guests on single documents, SGN-2), `specs.newCode.*` (new code that no document links, RPO-8), `specs.handover.*` (passing on what somebody looks after, SGN-9), `specs.deputies.*` (who stands in for whom, SGN-8), `specs.compareSystems.*` (the same capability in several systems, RPO-16), `specs.oddities.*` (what looks wrong and somebody relies on, IMP-7), `specs.expertInterviews.*` (questions to a person who knows the work, RUL-5), `specs.releaseFixes.*` (fixes on release branches, RPO-14), `specs.tests.system.*`, `specs.tests.script.*`, `specs.tests.rules.*`, `specs.rules.tests.*`, `specs.openPoints.tests.*` (tests of the system that runs today, RUL-8), `specs.oldSpecs.*` (old specs compared with today's documents, RUL-9) |
| Enterprise gaps plan (#850) | `specs.areas.*` (access to a part of a project, SGN-7), `specs.shared.*` (requirements that several projects use, SGN-6), `specs.signatures.*` (approvals that are signed, SGN-11), `specs.measurements.*` (what was measured of the system that runs today, IMP-8), `specs.upgrades.*` (what a project has on SAP and Salesforce, and the vendors' upgrades, IMP-9), `specs.lostPrograms.*` (programs whose source is lost, DBR-10), `specs.rules.*` (the states of a feature's rules, IMP-3, and what was decided about one that looks wrong, RUL-4), `specs.ruleChecks.*` (rules sent to the people who know them, RUL-3), `specs.whatChanged.*` (what changed in the code since the rules were read, RUL-7), `specs.secondLook.*` (a second look at the code of a feature beside its rules, RUL-6), `specs.codeOwners.*` (who owns the code, and who that is here, RPO-12), `specs.urgentFixes.*` (urgent fixes and the specs they owe, IMP-5), `specs.overlaps.*` (open specs that change the same, IMP-6), `specs.impact.*` (what a spec touches, IMP-1), `specs.projectRequests.*` (requests between projects, SGN-5), `specs.guests.*` (guests on single documents, SGN-2), `specs.newCode.*` (new code that no document links, RPO-8), `specs.handover.*` (passing on what somebody looks after, SGN-9), `specs.deputies.*` (who stands in for whom, SGN-8), `specs.compareSystems.*` (the same capability in several systems, RPO-16), `specs.oddities.*` (what looks wrong and somebody relies on, IMP-7), `specs.expertInterviews.*` (questions to a person who knows the work, RUL-5), `specs.releaseFixes.*` (fixes on release branches, RPO-14), `specs.tests.system.*`, `specs.tests.script.*`, `specs.tests.rules.*`, `specs.rules.tests.*`, `specs.openPoints.tests.*` (tests of the system that runs today, RUL-8) |
| Enterprise gaps plan (#850) | `specs.areas.*` (access to a part of a project, SGN-7), `specs.shared.*` (requirements that several projects use, SGN-6), `specs.measurements.*` (what was measured of the system that runs today, IMP-8), `specs.upgrades.*` (what a project has on SAP and Salesforce, and the vendors' upgrades, IMP-9), `specs.lostPrograms.*` (programs whose source is lost, DBR-10), `specs.rules.*` (the states of a feature's rules, IMP-3, and what was decided about one that looks wrong, RUL-4), `specs.ruleChecks.*` (rules sent to the people who know them, RUL-3), `specs.whatChanged.*` (what changed in the code since the rules were read, RUL-7), `specs.secondLook.*` (a second look at the code of a feature beside its rules, RUL-6), `specs.codeOwners.*` (who owns the code, and who that is here, RPO-12), `specs.urgentFixes.*` (urgent fixes and the specs they owe, IMP-5), `specs.overlaps.*` (open specs that change the same, IMP-6), `specs.impact.*` (what a spec touches, IMP-1), `specs.projectRequests.*` (requests between projects, SGN-5), `specs.guests.*` (guests on single documents, SGN-2), `specs.newCode.*` (new code that no document links, RPO-8), `specs.handover.*` (passing on what somebody looks after, SGN-9), `specs.deputies.*` (who stands in for whom, SGN-8), `specs.compareSystems.*` (the same capability in several systems, RPO-16), `specs.forks.*` (what each fork of a product does differently, RPO-15), `specs.oddities.*` (what looks wrong and somebody relies on, IMP-7), `specs.expertInterviews.*` (questions to a person who knows the work, RUL-5), `specs.releaseFixes.*` (fixes on release branches, RPO-14), `specs.tests.system.*`, `specs.tests.script.*`, `specs.tests.rules.*`, `specs.rules.tests.*`, `specs.openPoints.tests.*` (tests of the system that runs today, RUL-8) |
| Plan #1848, screens that are easy to use | `specs.pageBar.*` (UIK-1), `specs.rows.*` (UIK-4), `specs.menu.*` (the side menu and All tools, SHL-1) |
| Plan #2219, Specs in full depth | `specs.room.*` (how much room a project has left, what can go, and a second project, BIG-1), `specs.depth.*` (how complete a page is and the cases of its requirements, DPH-6), `specs.depthCheck.*` (a second agent looks whether a page is complete, DPH-5), `specs.taken.*` (what the agent took from a picture or from notes before it writes, DPH-8) |

- **`specs.items.*` is rejected**: work items use `specs.workItems.*`.
- **`specs.review` is both a value and a group.** The key `specs.review` ("Review", the desktop spec page's button) stays desktop-owned (`DESKTOP_LEAF_KEYS`); the keys below it (`specs.review.requested`, …) belong to the Specs product. With flat keys, i18next returns each its own value.
- The web app, platform-api and `packages/spec-*` must not reference keys of a desktop group. To reuse one because the words are the same, list it in `SHARED_SPECS_KEYS`; otherwise add a key under a Specs-product group.
- A new group, or a new top-level prefix, is added to `prefixes.ts` by the issue that needs it. Names such as `specs.comment.mentioned` or `specs.phase.approved` in the plan are audit or notification event types, not locale keys.

If decision D6 renames the products, the prefix words `web`, `cloud`, `specs` and `studio` are renamed in `prefixes.ts` and in the keys in one commit.

## Layout rules

- `web.*` for the web shell, `cloud.*` for cloud workspaces, repositories and tasks, `specs.<group>.*` for the Specs product, `studio.*` for Studio.
- Reuse an existing desktop or shared key as it is when the words are the same (`common.cancel`, `common.save`, …). Do not copy a string under a new key.
- Keys are flat and dotted, with camelCase segments, as in the rest of the file: `cloud.workspaces.createTitle`, not nested objects.
- Plurals use `_one` and `_other` (`cloud.tasks.count_one`, `cloud.tasks.count_other`); call `t('cloud.tasks.count', { count })`. The lints understand both.
- Keys used as `aria-label`, `title` or placeholder text follow the same rules: they are user-visible.
- A sentence that names the open space is written twice (ADR 0014): as it reads in an organisation, under its key, and as it reads in a personal space, under the same key ending in `_personalSpace` (`web.settings.usage.description_personalSpace`; with a plural, `…_personalSpace_one`). This is i18next's `context`, and `contexts.ts` lists the contexts. Call `t('web.settings.usage.description')` as usual: the web app asks for the personal wording on every page of a personal space (`apps/web/src/shell/space-wording.tsx`), and i18next falls back to the key itself when there is no variant. Code outside one space's route, or that translates with `i18n.t`, passes `spaceWording(space)` from that file. A React root of its own (the shared app on a workspace page) is mounted with `wordingOf(usePageWording())`, since no provider reaches it. Read the instance with `usePageWording()`, not from `useTranslation()`: react-i18next returns a copy of the instance there, and the copy has lost the wording. A variant needs its base key, and counts as used when its base key is.
- A sentence of the shared app that is only true on a person's computer ("available in all workspaces") has a second wording for a cloud workspace, under the same key ending in `_cloudWorkspace`. The web app mounts the shared app with `cloudWorkspaceI18n()` (`apps/web/src/shell/space-wording.tsx`), which reads it; code calls `t(key)` as usual, and `space-wording.test.tsx` fails for a new sentence that speaks of all workspaces and has none.
- Every `web.*`, `cloud.*`, `studio.*` and Specs-product key must be named as a literal somewhere in the scanned folders (`t('cloud.tasks.empty')`, or `labelKey: 'cloud.tasks.empty'` in a table). A key built at run time (`` t(`cloud.status.${state}`) ``) is listed in `DYNAMIC_KEYS` with the file that builds it; an entry ending in `.*` covers every key below it.

## Text from services

Services (`apps/platform-api`, `apps/cloud-runner`) never send display text for the web app to show. They return a stable error `code` (and parameters) in PLT-01's error shape, and the web app maps it to a key:

- `web.errors.<code>` for the web shell (sign-in, organisations),
- `cloud.errors.<code>` for cloud workspaces, runners and tasks,
- `specs.collab.errors.<code>` for the Specs product (not `specs.errors.*`, which would be a new `specs` group outside this layout).

`<code>` is written in camelCase in the key, like every other key segment: the code `quota_exceeded` is shown with `cloud.errors.quotaExceeded`.

Codes are lowercase words joined by `_` (letters, digits, `_` and `-`).

PLT-01's registry `ERROR_CODES` in `packages/platform-client/src/errors.ts` gives each platform-api code its status and its `i18nKey`. An issue that adds a code adds the key there and in `en.json`. Because the registry names every key as a literal, the lints see them, and no `DYNAMIC_KEYS` entry is needed. Code that builds keys from codes at run time instead registers `'<prefix>.errors.*'` in `DYNAMIC_KEYS` with its file.

Tests check that each code has its message with `expectKnownErrorCode(code, prefix)` from `__tests__/helpers.ts`, which returns the key.

Email and other server-rendered text (PLT-12) calls `setupI18n()` in the service and uses keys under the same prefixes, so the lints cover them too. An email about a personal space asks for the `personalSpace` context on every lookup, like a page of one (`inSpaceWording` in `apps/platform-api/src/notifications/email/templates/layout.ts`), so an email sentence that names the space has its `_personalSpace` wording here too.

## Text that becomes HTML

`t()` output is plain text. `setupI18n` keeps `interpolation.escapeValue: false` because React renders the result as text; i18next therefore inserts `{{values}}` without escaping. **Never pass `t()` output to `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML` or `insertAdjacentHTML`.** Code that builds HTML from translations (emails, server-rendered pages) uses `tHtml(t, key, params)` from `@nexgile/shared/i18n/html`, which HTML-escapes every interpolation value (`&`, `<`, `>`, `"`, `'`) and keeps the locale string's own markup. In React, put markup in the component with `<Trans>`.

**What people typed stays as they typed it.** A group named `Desk {{name}}` is shown by that name: a `{{` in a value is no place of the sentence. i18next does this by itself since version 27; `__tests__/typed-values.test.ts` holds it.

`bun run lint:i18n:prefixes` reports any non-test file under `apps/web/src`, `apps/platform-api/src` or `packages/app-ui/src` that feeds a `t(` call to one of those HTML sinks.

## Loading the locale in the web app

`setupI18n` stays synchronous and imports `en.json` statically. The desktop build leaves out the keys of `web.*`, `studio.*` and the Specs product that none of its modules names (`apps/electron/vite/desktop-strings.ts`). The web build puts the locale in a chunk of its own with `localeChunk()` from `@nexgile/shared/i18n/vite`:

```ts
// apps/web/vite.config.ts (WEB-01)
import { localeChunk } from '@nexgile/shared/i18n/vite'
const locale = localeChunk()
export default defineConfig({
  build: { rollupOptions: { output: { manualChunks: (id) => locale(id) } } },
})
```

The build then emits `assets/locale-en-<hash>.js` (about 580 KB, 142 KB gzipped on main at cc05c931), loaded in parallel with the app's script. Its hash changes only when `en.json` changes, so a code change does not make browsers download the locale again, and the locale does not count against the app script's size budget.

**The web build splits the file (WEB-12).** `apps/web/build/locale-split.ts` keeps in `locale-en-<hash>.js` only the keys the web shell's code names (about 82 KB gzipped on 13 Dec 2026, within the shell's 160 KB budget) and puts the rest, the shared app's, in `locale-en-app-<hash>.js`, which the workspace page loads before it mounts the app (`apps/web/src/app-strings.ts`). A chunk's hash then changes when its strings change, or when the shell's code starts or stops naming a key. A key takes its plural forms and its wordings for a context (`_personalSpace`) into its chunk: code names neither, and i18next falls back from a missing variant to the key without asking for the other chunk. `en.json` stays the one file, so the lints below are unchanged; the desktop renderer and the development server load it whole.

**Cache headers (OPS-02):** serve hashed assets (`/assets/*-<hash>.js`, `.css`, fonts) with `Cache-Control: public, max-age=31536000, immutable`, and `index.html` with `Cache-Control: no-cache`, so a deploy is picked up at once while unchanged chunks stay cached.

## Language detection

In a browser (the web app and the desktop renderer) i18next detects the language from `localStorage` (`i18nextLng`) and then `navigator`, with `fallbackLng: 'en'`. While only English exists, every browser language and every saved language of a removed locale resolve to English, and English is saved back (`__tests__/language-detection.test.ts`). Services and the desktop main process have no detector and use English.

## Checks

| Command | Fails when |
|---|---|
| `bun run lint:i18n:sorted` | `en.json` is not sorted (`bun run sort-locales` fixes it) |
| `bun run lint:i18n:parity` | another locale file has different keys (none while the app is English only) |
| `bun run lint:i18n:coverage` | a literal `t('…')`, `i18n.t('…')` or `i18nKey="…"` names a key that is not in `en.json`; scans the desktop folders and the new products' folders (`apps/web/src`, `apps/platform-api/src`, `apps/cloud-runner/src`, `packages/platform-client/src`, `packages/spec-model/src`, `packages/browser-host/src`, `packages/spec-editor/src`) and lists them, skipping those that do not exist yet |
| `bun run lint:i18n:prefixes` | a key has no registered owner, a new product uses a desktop `specs` group, a product key is unused, a `_personalSpace` variant has no base key, or a translation reaches an HTML sink (see above) |

All four run in `bun run validate:ci`.

The web app's own test `apps/web/src/shell/__tests__/space-wording.test.tsx` fails when any sentence of `en.json` reads wrong in a personal space and has neither a `_personalSpace` variant nor an entry, with its reason, in `space-wording-keeps.ts` beside it. A sentence reads wrong there when it says "organisation", when it is given the open space's name (`{{org}}`, `{{orgName}}` or `{{organisation}}`: a personal space is shown as "Personal", so it would say "Workspaces of Personal"), or when it speaks of teammates, other members or admins ("your team", "every member", "an admin", "Admin or Owner"). A page outside every space (the account pages, the unsubscribe page) passes `spaceWording(space)` with such a sentence itself. That includes the shared app's sentences (`settings.*`, `artifacts.*` and the rest): a workspace page shows the shared app in the browser, inside the open space. A sentence only the desktop app shows is recorded there with the reason `desktop`. In `packages/app-ui`, translate such a sentence with the hook's `t`, never with the bare `i18n.t`, which the workspace page's wording does not reach; the same test fails for a file that does.

**Merge conflicts in `en.json`:** keep both sides' keys, run `bun run sort-locales`, then the lints. When both sides changed the same key, choose its value yourself: a key left twice in the file is reported by `lint:i18n:sorted`, and `sort-locales` keeps only the last one.
