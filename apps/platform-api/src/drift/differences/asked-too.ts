/**
 * DFT-5: who is asked about a difference too when nobody answers (docs/specs/drift-checks.md, "Who is asked"). After some working days
 * a second person: the deputy of the first one, else the next who fits, else an Owner or Admin. After some more the project's Owners
 * and Admins. The days are the project's settings; they begin again with each new person. Nobody loses it: whoever was asked before still has it.
 */
import type { OrgTx } from '@nexgile/db'
import type { DifferenceAskedTooWhy } from '@nexgile/platform-client'
import { afterWorkingDays } from '@nexgile/spec-model/working-hours'
import { deputiesOf } from '../../specs/deputies/store.ts'
import type { DriftSettingsRow } from '../settings.ts'
import type { DifferencesEnv } from './env.ts'
import { recordOf, SYSTEM } from './states.ts'
import { asksOf, readRows, waitsSql, type AskRow, type DifferenceRow } from './store.ts'
import { adminsToAsk, askToo, whoFits, type Fits } from './who.ts'

type Days = Pick<DriftSettingsRow, 'secondAfterDays' | 'adminsAfterDays' | 'timeZone'>

interface Step {
  why: DifferenceAskedTooWhy
  people: string[]
  afterDays: number
  at: number
}

/** Who is asked first about a difference now. */
export const firstOf = (row: Pick<DifferenceRow, 'state' | 'askedId' | 'responsibleId'>): string | null => (row.state === 'asked' ? row.askedId : null) ?? row.responsibleId

/** What still comes when nobody answers, the soonest first; steps that nobody is left for are not there. */
async function stepsOf(tx: OrgTx, env: Pick<DifferencesEnv, 'deputies'>, row: DifferenceRow, days: Days, fits: Fits, asks: readonly AskRow[], now: number): Promise<Step[]> {
  const first = firstOf(row)
  const since = row.waitsSince?.getTime() ?? now
  const asked = new Set<string | null>([first, ...asks.map((a) => a.userId)])
  const mayBeAsked = (id: string | null): id is string => id !== null && fits.deciders.has(id) && !asked.has(id)
  const steps: Step[] = []
  if (days.secondAfterDays !== null && first !== null && asks.every((a) => a.why === 'admin')) {
    const at = afterWorkingDays(since, days.secondAfterDays, days.timeZone)
    const moment = env.deputies(tx.orgId, Math.max(at, now))
    const deputy = ((await deputiesOf(tx, [first], row.projectId, moment)).get(first) ?? []).map((d) => d.userId).find(mayBeAsked)
    const next = deputy ?? [row.responsibleId, ...fits.of.get(row.id)!.map((f) => f.userId), ...fits.admins].find(mayBeAsked)
    if (next) steps.push({ why: deputy ? 'deputy' : 'next', people: [next], afterDays: days.secondAfterDays, at })
  }
  if (days.adminsAfterDays !== null) {
    const people = fits.admins.filter(mayBeAsked)
    if (people.length > 0) steps.push({ why: 'admin', people, afterDays: days.adminsAfterDays, at: afterWorkingDays(since, days.adminsAfterDays, days.timeZone) })
  }
  return steps.sort((a, b) => a.at - b.at)
}

/** Asks whoever is due for the differences of a project that nobody answered. Answers how many people were asked. */
export async function askOthers(tx: OrgTx, env: Pick<DifferencesEnv, 'events' | 'deputies'>, projectId: string, days: Days, at: Date): Promise<number> {
  const waiting = await tx.named('drift.differences.unanswered')<{ id: string }>`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and ${waitsSql(tx, projectId)} order by d.id`
  const rows = await readRows(tx, waiting.map((r) => r.id), { lock: true })
  // somebody may have answered while the rows were locked
  const open = [...rows.values()].filter((r) => r.state === 'open' || r.state === 'asked')
  if (open.length === 0) return 0
  const ids = open.map((r) => r.id)
  const fits = await whoFits(tx, projectId, ids)
  const asks = await asksOf(tx, ids)
  let people = 0
  for (const row of open) {
    // nobody fits, and nobody could be asked when that was found
    if (firstOf(row) === null) people += (await askToo(tx, projectId, row.id, adminsToAsk(fits), at)).length
    const own = [...(asks.get(row.id) ?? [])]
    for (const { why, people: of, afterDays } of (await stepsOf(tx, env, row, days, fits, own, at.getTime())).filter((step) => step.at <= at.getTime())) {
      const asked = await askToo(tx, projectId, row.id, of.map((userId) => ({ userId, why })), at)
      if (asked.length === 0) continue
      people += asked.length
      await recordOf(tx, env.events, SYSTEM, row, 'specs.difference.asked_too', { people: asked, why, after_days: afterDays })
    }
  }
  return people
}

/** The next step for a difference that waits, for its page: "After 3 working days without an answer, Adam is asked too." */
export async function nextStep(tx: OrgTx, env: Pick<DifferencesEnv, 'deputies'>, row: DifferenceRow, days: Days, fits: Fits, asks: readonly AskRow[], now: number): Promise<{ userId: string | null; afterDays: number; at: Date } | null> {
  const [step] = await stepsOf(tx, env, row, days, fits, asks, now)
  return step ? { userId: step.why === 'admin' ? null : step.people[0]!, afterDays: step.afterDays, at: new Date(step.at) } : null
}

