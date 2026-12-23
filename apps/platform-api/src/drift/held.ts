/**
 * IMP-2 steps 5 and 7: what a drift check says of tests that hold how the code behaves today
 * (docs/specs/hold-behavior.md).
 *
 * - A pull request for an item that asks for such tests changes tests only. Each file of the product it changes is a
 *   difference: the check does not succeed (`conclusion.ts`). Files of the build (a list of packages, CI) are named and
 *   are none, because a first test often needs a test tool; texts and the tests' own files are not named.
 * - Its test files that name a rule are kept with the rule (`specs/holds/store.ts`): this is how Nexgile knows later
 *   which test holds which rule.
 * - Any other pull request: the rules that the specs of its items change, with the tests that need a new value, and the
 *   rules whose tests it changes. A changed test file that holds only rules which no spec of the pull request changes is
 *   a difference: that behaviour had to stay.
 *
 * It is read once, when the agent's verdict arrives (`drift-check-kind.ts`), without a model, from the host's list of
 * changed files. When that cannot be read the check goes on without it (`drift.held_unread`, the error's class only).
 */
import type { OrgTx } from '@nexgile/db'
import { DRIFT_HELD_FILES_MAX, DRIFT_HELD_RULES_MAX, IMPACT_LIMITS, type DriftReport } from '@nexgile/platform-client'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { nameOfRule } from '@nexgile/spec-model/hold-behavior'
import { holdsOf, rulesChangedBy, writeTests, type HoldRow } from '../specs/holds/store.ts'
import type { DriftEnv } from './env.ts'
import { readChangedFiles, type ChangedFile } from './uncovered.ts'

export type DriftHeld = NonNullable<NonNullable<DriftReport['verdict']>['heldBehavior']>

const TEXT = /\.(?:md|mdx|markdown|rst|adoc|asciidoc|txt)$/i
/** What test tools read beside the tests: their settings, and recorded answers. */
const TEST_TOOL = /^(?:(?:jest|vitest|karma|playwright|cypress|ava|wdio|nightwatch|jasmine|codecept|testcafe)[.-][a-z0-9.-]+\.[a-z]+|\.(?:mocharc|nycrc)(?:\.[a-z]+)?|\.coveragerc|\.rspec|phpunit\.xml(?:\.dist)?|pytest\.ini|tox\.ini|testng\.xml|.+\.(?:snap|golden|approved\.[a-z0-9]+|runsettings))$/i
/** Lists of packages, settings of compilers and of continuous integration. */
const BUILD = /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-(?:lock|workspace)\.yaml|bun\.lockb?|deno\.(?:jsonc?|lock)|tsconfig(?:\.[\w-]+)*\.json|pom\.xml|(?:build|settings)\.gradle(?:\.kts)?|gradle\.(?:properties|lockfile)|libs\.versions\.toml|.*\.(?:csproj|vbproj|fsproj|sqlproj|sln|slnx|props|targets)|packages(?:\.lock)?\.(?:config|json)|go\.(?:mod|sum|work)|Cargo\.(?:toml|lock)|pyproject\.toml|(?:dev-|test-)?requirements[\w-]*\.(?:txt|in)|setup\.(?:py|cfg)|Pipfile(?:\.lock)?|(?:poetry|uv|composer|mix|pubspec)\.lock|Gemfile(?:\.lock)?|composer\.json|mix\.exs|pubspec\.yaml|Makefile|CMakeLists\.txt|Jenkinsfile|\.gitlab-ci\.yml|azure-pipelines\.yml|\.gitignore|\.gitattributes|\.editorconfig)$/i
const BUILD_FOLDER = /^(?:\.github|\.gitlab|\.circleci|\.azuredevops|gradle\/wrapper)\//i

/** What a changed file is, by its path: one that is none of the others is the product's. */
export function kindOfFile(path: string): 'test' | 'build' | 'text' | 'product' {
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (isTestPath(path) || TEST_TOOL.test(name)) return 'test'
  if (BUILD.test(name) || BUILD_FOLDER.test(path)) return 'build'
  return TEXT.test(name) || path.startsWith('.nexgile/') ? 'text' : 'product'
}

const byName = (paths: Iterable<string>) => [...new Set(paths)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const shown = (paths: readonly string[]) => paths.slice(0, DRIFT_HELD_FILES_MAX).map((p) => redactSecretsInText(p).slice(0, 1000))
/** A file that moved is changed at both of its places. */
const pathsOf = (changed: readonly ChangedFile[]) => byName(changed.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])))

/** The lines a change adds. */
const added = (patch: string) => patch.split('\n').flatMap((l) => (l.startsWith('+') && !l.startsWith('+++ ') ? l.slice(1) : [])).join('\n')

/** Whether a test's text names the rule: `REQ-SHOP-003`, also as `test_req_shop_003` or `testReqShop003`, because a function's name has no dash. */
export function namesRule(text: string, rule: Pick<HoldRow, 'ref' | 'text'>): boolean {
  const name = nameOfRule(rule)
  if (rule.ref === null) return text.toLowerCase().includes(name.replace(/…$/, '').toLowerCase())
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:test)?${parts.join('[-_. ]?')}(?!\\p{N})`, 'iu').test(text)
}

type Hold = Pick<HoldRow, 'ruleId' | 'ref' | 'text' | 'tests'>
const inOrder = (a: DriftHeld['rules'][number], b: DriftHeld['rules'][number]) => Number(b.isChanged) - Number(a.isChanged) || Number(b.isTouched) - Number(a.isTouched)
const rulesJson = (rules: DriftHeld['rules']) => ({ rules: rules.sort(inOrder).slice(0, DRIFT_HELD_RULES_MAX), total: rules.length })

/** A pull request for tests of today's behaviour: what it changes beside tests, and the test files that name each rule (pure). */
export function testsOnly(changed: readonly ChangedFile[], holds: readonly Hold[], changes: ReadonlySet<string>): { held: DriftHeld; tests: Map<string, string[]> } {
  const paths = pathsOf(changed)
  const product = paths.filter((p) => kindOfFile(p) === 'product')
  const written = changed.flatMap((f) => (!f.removed && f.patch && kindOfFile(f.path) === 'test' ? [{ path: f.path, text: added(f.patch) }] : []))
  const tests = new Map(holds.map((h) => [h.ruleId, byName(written.filter((f) => namesRule(f.text, h)).map((f) => f.path)).slice(0, IMPACT_LIMITS.holdTests)]))
  return {
    held: {
      product: { files: shown(product), total: product.length, others: shown(paths.filter((p) => kindOfFile(p) === 'build')) },
      kept: { files: [], total: 0 },
      ...rulesJson(holds.map((h) => ({ rule: h.ref, isChanged: changes.has(h.ruleId), isTouched: tests.get(h.ruleId)!.length > 0, tests: shown(tests.get(h.ruleId)!) }))),
    },
    tests,
  }
}

/** Any other pull request: the held rules it changes or whose tests it changes; null when there is none (pure). */
export function changeOfHeld(changed: readonly ChangedFile[], holds: readonly Hold[], changes: ReadonlySet<string>): DriftHeld | null {
  const touched = new Set(pathsOf(changed))
  const about = holds.filter((h) => changes.has(h.ruleId) || h.tests.some((t) => touched.has(t)))
  if (about.length === 0) return null
  const mayChange = new Set(about.filter((h) => changes.has(h.ruleId)).flatMap((h) => h.tests))
  const kept = byName(about.flatMap((h) => h.tests).filter((t) => touched.has(t) && !mayChange.has(t)))
  return {
    product: null,
    kept: { files: shown(kept), total: kept.length },
    ...rulesJson(about.map((h) => ({ rule: h.ref, isChanged: changes.has(h.ruleId), isTouched: h.tests.some((t) => touched.has(t)), tests: shown(h.tests) }))),
  }
}

/** The files that a pull request changes and should not. */
export const heldChangesOf = (held: DriftHeld): number => (held.product?.total ?? 0) + held.kept.total

/** One of each rule: several specs can wait for the same item. Tests in another repository are not told to readers of this one. */
function ofRepository(rows: readonly HoldRow[], repositoryId: string): Hold[] {
  const out = new Map<string, Hold>()
  for (const r of rows) {
    const tests = r.testsRepositoryId === repositoryId ? r.tests : []
    out.set(r.ruleId, { ruleId: r.ruleId, ref: r.ref, text: r.text, tests: byName([...(out.get(r.ruleId)?.tests ?? []), ...tests]) })
  }
  return [...out.values()]
}

/** What the check reads of the database: `own`, when an item of the pull request asks for tests of today's behaviour. */
async function heldRules(tx: OrgTx, check: { projectId: string; repositoryId: string }, itemIds: readonly string[]): Promise<{ own: boolean; holds: Hold[]; changes: Set<string> }> {
  const { specIds, ruleIds: changes } = await rulesChangedBy(tx, itemIds)
  // a rule that a person holds by hand has no test in the code
  const own = (await holdsOf(tx, { itemIds })).filter((h) => h.caseId === null)
  if (own.length > 0) return { own: true, holds: ofRepository(own, check.repositoryId), changes }
  const rows = [...(specIds.size > 0 ? await holdsOf(tx, { specIds: [...specIds] }) : []), ...(await holdsOf(tx, { projectId: check.projectId, testsRepositoryId: check.repositoryId }))]
  return { own: false, holds: ofRepository(rows.filter((h) => h.caseId === null), check.repositoryId), changes }
}

/** What a check says of held rules (see the file comment); null when there is nothing to say, or it could not be read. */
export async function readHeldBehavior(env: DriftEnv, orgId: string, check: { projectId: string; repositoryId: string; prNumber: number }, itemIds: readonly string[]): Promise<DriftHeld | null> {
  if (!env.holds?.(orgId)) return null
  try {
    const { own, holds, changes } = await env.db.withOrg(orgId, (tx) => heldRules(tx, check, itemIds), { name: 'drift.held' })
    if (holds.length === 0) return null
    const { files } = await readChangedFiles(env, orgId, check, { diffs: own })
    if (!own) return changeOfHeld(files, holds, changes)
    const { held, tests } = testsOnly(files, holds, changes)
    await env.db.withOrg(orgId, (tx) => writeTests(tx, check.repositoryId, itemIds, tests), { name: 'drift.held_tests' })
    return held
  } catch (err) {
    env.logger.warn('What a pull request changes of held rules could not be read', { event: 'drift.held_unread', org_id: orgId, repository_id: check.repositoryId, pr_number: check.prNumber, error: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}
