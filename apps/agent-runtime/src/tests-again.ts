/**
 * Whose tests have to run again after a change of the models, and who can start them from here (CNX-2, docs/agents/models.md#whose-tests-have-to-run-again).
 * Studio orders the tests and keeps their report, and they run in an area for tests of this same Runtime (`WantedTests`).
 */
import { type OtherModel, type ReportPart, versionsIn } from '@nexgile/agent-spec/test-report'
import type { AskedTestsNow } from '@nexgile/agent-runtime/studio-link'
import type { TestsForModels } from '@nexgile/agent-runtime/releases'
import type { Caller } from './http/caller.ts'
import { rolesOf } from './runs/may-see.ts'
import { type AnswersHere, otherVersion } from './model-versions.ts'
import type { Runtime } from './runtime.ts'

/** Whether tests can be started from here. `none`: the settings name no Studio. `not_taken`: they take no tests from it. `not_connected`: nobody has paired it yet, or Studio does not know it any more. */
export type StudioForTests = 'on' | 'none' | 'not_taken' | 'not_connected'

export async function studioForTests({ settings, studio }: Pick<Runtime, 'settings' | 'studio'>): Promise<StudioForTests> {
  if (settings.studio === null || studio === null) return 'none'
  if (!settings.studio.orders.includes('tests')) return 'not_taken'
  return (await studio.isConnected()) ? 'on' : 'not_connected'
}

/** The areas for tests in which this person may start something. Of others they hear nothing. */
export const placesFor = ({ settings }: Pick<Runtime, 'settings'>, caller: Caller): Array<{ id: string; name: string }> =>
  settings.areas.filter(({ id, forTests }) => forTests && [...rolesOf(caller, id)].some((role) => role === 'administrator' || role === 'operator')).map(({ id, name }) => ({ id, name }))

/** Why the tests of a release have to run again, for one role. `levels`: they ran without the cheaper model for easy requests, or with another one, so all requests go to the model of the role. `other`: a reason that has nothing to do with this role, such as that they are too old. */
export interface TestsAgain {
  why: 'no_report' | 'other_model' | 'other_values' | 'other_version' | 'levels' | 'other'
  /** The model with which they ran. For `other_version`: what its maker called the one that answered in them. */
  was: string | null
  /** For `other`: a sentence for people. */
  message: string | null
}

/** What new tests can change about the levels of a role: a test that failed with them needs another model, and not another try. */
const UNTESTED: ReadonlySet<string> = new Set(['not_tested', 'other_model', 'less_sure'])

/** `levels`: why the levels of the role do not work for this release. Null: they work, or the role has none that is on. `here`: which models answer behind the names of the role now. */
export function whyAgain(tests: TestsForModels, role: string, levels: string | null = null, here: AnswersHere = () => []): TestsAgain | null {
  const no = tests.reasons.find(({ code }) => code === 'no_report')
  if (no) return { why: 'no_report', was: null, message: null }
  const other = tests.others.find((one) => one.role === role)
  if (other) return { why: other.here === other.there ? 'other_values' : 'other_model', was: other.there, message: null }
  const version = otherVersion(tests.versions, role, here)
  if (version !== null) return { why: 'other_version', was: version, message: null }
  const [reason] = tests.reasons
  if (reason) return { why: 'other', was: null, message: reason.message }
  return levels !== null && UNTESTED.has(levels) ? { why: 'levels', was: null, message: null } : null
}

/** What the last tests that somebody started from here say about this role. `asNow`: they ran with the model that it has now. Null: they are not over. */
export interface LastTests extends Omit<AskedTestsNow, 'models' | 'package' | 'releaseDigest' | 'seenAt'> {
  asNow: boolean | null
  /** They ran with the very files of the release that is active here. Null: they did not run. */
  sameFiles: boolean | null
  /** They ran with a version before the one that is active here, whose report says nothing about it. Null: they did not run. */
  older: boolean | null
  /** The name of the model was the same, and another one than here answered behind it. Null: no other one, or nobody knows it. */
  ranAs: string | null
}

/** A number that cannot be read is no reason to call the tests old. */
function isBeforeIt(tested: string, active: string): boolean {
  try {
    return Bun.semver.order(tested, active) < 0
  } catch {
    return false
  }
}

/** `levelsSince`: when somebody last changed a role that has levels. They run with the levels that stand there when they begin, and name only the models of the roles. */
export function lastTestsOf({ models, package: _, releaseDigest: __, seenAt: ___, ...asked }: AskedTestsNow, { digest, version }: { digest: string; version: string }, role: string, others: (tested: ReportPart['models']) => OtherModel[], levelsSince: Date | null = null, here: AnswersHere = () => []): LastTests {
  const isOver = asked.state === 'passed' || asked.state === 'failed'
  const isBefore = levelsSince !== null && asked.askedAt < levelsSince
  const tested = models as unknown as ReportPart['models']
  const isOther = isOver && others(tested).some((one) => one.role === role)
  const ranAs = isOver && !isOther ? otherVersion(versionsIn(tested), role, here) : null
  return { ...asked, ranAs, asNow: isOver ? !isBefore && !isOther && ranAs === null : null, sameFiles: isOver ? asked.testedDigest === digest : null, older: isOver ? asked.testedDigest !== digest && asked.testedVersion !== null && isBeforeIt(asked.testedVersion, version) : null }
}
