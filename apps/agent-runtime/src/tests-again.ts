/**
 * Whose tests have to run again after a change of the models, and who can start them from here (CNX-2, docs/agents/models.md#whose-tests-have-to-run-again).
 * Studio orders the tests and keeps their report, and they run in an area for tests of this same Runtime (`WantedTests`).
 */
import type { OtherModel, ReportPart } from '@nexgile/agent-spec/test-report'
import type { AskedTestsNow } from '@nexgile/agent-runtime/studio-link'
import type { TestsForModels } from '@nexgile/agent-runtime/releases'
import type { Caller } from './http/caller.ts'
import { rolesOf } from './runs/may-see.ts'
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

/** Why the tests of a release have to run again, for one role. `other`: a reason that has nothing to do with this role, such as that they are too old. */
export interface TestsAgain {
  why: 'no_report' | 'other_model' | 'other_values' | 'other'
  /** The model with which they ran. */
  was: string | null
  /** For `other`: a sentence for people. */
  message: string | null
}

export function whyAgain(tests: TestsForModels, role: string): TestsAgain | null {
  const no = tests.reasons.find(({ code }) => code === 'no_report')
  if (no) return { why: 'no_report', was: null, message: null }
  const other = tests.others.find((one) => one.role === role)
  if (other) return { why: other.here === other.there ? 'other_values' : 'other_model', was: other.there, message: null }
  const [reason] = tests.reasons
  return reason ? { why: 'other', was: null, message: reason.message } : null
}

/** What the last tests that somebody started from here say about this role. `asNow`: they ran with the model that it has now. Null: they are not over. */
export interface LastTests extends Omit<AskedTestsNow, 'models' | 'package' | 'releaseDigest' | 'seenAt'> {
  asNow: boolean | null
  /** They ran with the very files of the release that is active here. Null: they did not run. */
  sameFiles: boolean | null
}

export function lastTestsOf({ models, package: _, releaseDigest: __, seenAt: ___, ...asked }: AskedTestsNow, { digest }: { digest: string }, role: string, others: (tested: ReportPart['models']) => OtherModel[]): LastTests {
  const isOver = asked.state === 'passed' || asked.state === 'failed'
  return { ...asked, asNow: isOver ? !others(models as unknown as ReportPart['models']).some((one) => one.role === role) : null, sameFiles: isOver ? asked.testedDigest === digest : null }
}
