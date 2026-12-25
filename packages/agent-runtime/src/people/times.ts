/**
 * When an open request does what: the reminder, the stand-in and the last end.
 *
 * With a deadline of 48 hours: the reminder after 24, the stand-in is asked after 48 and has the same time again (reminded after 72), and
 * after 96 hours it ends without an answer. Without a stand-in the deadline is the last end. No answer is never a yes.
 */

/** What comes next for an open request. */
export type DueStep = 'remind' | 'stand_in' | 'remind_stand_in' | 'end'

export interface Plan {
  remindAt: Date
  deadlineAt: Date
  /** null when the package names no stand-in. */
  remindStandInAt: Date | null
  endsAt: Date
}

export const SHORTEST_DEADLINE_MS = 60_000
export const LONGEST_DEADLINE_MS = 366 * 24 * 3_600_000

export function planOf(askedAt: Date, deadlineMs: number, hasStandIn: boolean): Plan {
  if (!Number.isInteger(deadlineMs) || deadlineMs < SHORTEST_DEADLINE_MS || deadlineMs > LONGEST_DEADLINE_MS) {
    throw new RangeError(`a deadline is a whole number of milliseconds from 1 minute to 366 days, not ${deadlineMs}`)
  }
  const at = (ms: number) => new Date(askedAt.getTime() + ms)
  const half = Math.floor(deadlineMs / 2)
  return {
    remindAt: at(half),
    deadlineAt: at(deadlineMs),
    remindStandInAt: hasStandIn ? at(deadlineMs + half) : null,
    endsAt: at(hasStandIn ? 2 * deadlineMs : deadlineMs),
  }
}

/** The plan after the stand-in was asked before the deadline, by the person who handed it over: the last end stays. */
export function planHandedOver(plan: Plan, now: Date): Plan {
  if (now >= plan.deadlineAt) return plan
  return { ...plan, deadlineAt: now, remindStandInAt: new Date(now.getTime() + Math.floor((plan.endsAt.getTime() - now.getTime()) / 2)) }
}

/** The steps of a plan in their order. Two at the same moment (a deadline of one minute has none) stay in this order. */
export function stepsOf(plan: Plan): Array<{ step: DueStep; at: Date }> {
  const steps: Array<{ step: DueStep; at: Date }> = [{ step: 'remind', at: plan.remindAt }]
  if (plan.remindStandInAt !== null) {
    steps.push({ step: 'stand_in', at: plan.deadlineAt }, { step: 'remind_stand_in', at: plan.remindStandInAt })
  }
  steps.push({ step: 'end', at: plan.endsAt })
  return steps
}

/** The step after `last`, or null after the end. `last` is null when nothing happened yet. */
export function nextStep(plan: Plan, last: DueStep | null): { step: DueStep; at: Date } | null {
  const steps = stepsOf(plan)
  if (last === null) return steps[0]!
  const index = steps.findIndex(s => s.step === last)
  return steps[index + 1] ?? null
}

/**
 * What to do now, also after a time in which nothing ran (the program was off for three days): only the latest step that is due, so nobody
 * gets a reminder for a request that ends in the same second. One step is never passed over: the stand-in. Who was never asked did not
 * fail to answer, so they are asked now, and `planAskedLate` gives them their time.
 */
export function dueNow(plan: Plan, last: DueStep | null, now: Date): DueStep | null {
  let due: DueStep | null = null
  for (let next = nextStep(plan, last); next !== null && next.at <= now; next = nextStep(plan, next.step)) {
    due = next.step
    if (due === 'stand_in') break
  }
  return due
}

/** The plan once the stand-in is asked at `now`: moved only when more than half of their time went by while nothing ran. */
export function planAskedLate(plan: Plan, now: Date): Plan {
  if (plan.remindStandInAt === null || now < plan.remindStandInAt) return plan
  const time = plan.endsAt.getTime() - plan.deadlineAt.getTime()
  return { ...plan, remindStandInAt: new Date(now.getTime() + Math.floor(time / 2)), endsAt: new Date(now.getTime() + time) }
}
