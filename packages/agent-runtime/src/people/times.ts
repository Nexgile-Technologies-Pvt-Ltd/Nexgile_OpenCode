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
  /** When the stand-in is asked. Without one it is the last end. */
  deadlineAt: Date
  /** null when the package names no stand-in. */
  remindStandInAt: Date | null
  endsAt: Date
}

export const SHORTEST_DEADLINE_MS = 60_000
export const LONGEST_DEADLINE_MS = 366 * 24 * 3_600_000

/**
 * `AskedPeople.deadline` and `.end` from the deadline that the package names. The format has one time only, so the last end is a choice of
 * the Runtime, and this is the one place that makes it: the stand-in gets the same time again.
 */
export function deadlinesOf(askedAt: Date, deadlineMs: number, hasStandIn: boolean): { deadline: Date; end: Date } {
  if (!Number.isInteger(deadlineMs) || deadlineMs < SHORTEST_DEADLINE_MS || deadlineMs > LONGEST_DEADLINE_MS) {
    throw new RangeError(`a deadline is a whole number of milliseconds from 1 minute to 366 days, not ${deadlineMs}`)
  }
  return { deadline: new Date(askedAt.getTime() + deadlineMs), end: new Date(askedAt.getTime() + (hasStandIn ? 2 : 1) * deadlineMs) }
}

const middle = (from: Date, to: Date) => new Date(from.getTime() + Math.floor((to.getTime() - from.getTime()) / 2))

/** The reminders are at half of the time that each side has. */
export function planOf(askedAt: Date, people: { deadline: Date; end: Date; hasStandIn: boolean }): Plan {
  const { deadline, end, hasStandIn } = people
  if (Number.isNaN(deadline.getTime()) || Number.isNaN(end.getTime())) throw new RangeError('a deadline is not a time')
  if (end < deadline) throw new RangeError('the last end comes before the deadline')
  const until = hasStandIn ? deadline : end
  return { remindAt: middle(askedAt, until), deadlineAt: until, remindStandInAt: hasStandIn ? middle(deadline, end) : null, endsAt: end }
}

/** The plan after the stand-in was asked before the deadline, by the person who handed it over: the last end stays. */
export function planHandedOver(plan: Plan, now: Date): Plan {
  if (plan.remindStandInAt === null || now >= plan.deadlineAt) return plan
  return { ...plan, deadlineAt: now, remindStandInAt: middle(now, plan.endsAt) }
}

/** The steps of a plan in their order. Two at the same moment stay in this order. */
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
  const endsAt = new Date(now.getTime() + plan.endsAt.getTime() - plan.deadlineAt.getTime())
  return { ...plan, remindStandInAt: middle(now, endsAt), endsAt }
}

/** The columns of an open approval or question that the clockwork moves. */
export interface Moving {
  remindAt: Date
  deadlineAt: Date
  remindStandInAt: Date | null
  endsAt: Date
  lastStep: DueStep | null
  standInAskedAt: Date | null
}

/**
 * The due step of an open approval or question, and its columns after it; null when nothing is due. The clockwork uses it, and so does a
 * decision: one that comes after the last end does not count because the clockwork was a second late.
 */
export function stepDue<R extends Moving>(row: R, now: Date): { step: DueStep; row: R; nextAt: Date | null } | null {
  const step = dueNow(row, row.lastStep, now)
  if (step === null) return null
  const plan = step === 'stand_in' ? planAskedLate(row, now) : row
  return {
    step,
    row: { ...row, lastStep: step, remindStandInAt: plan.remindStandInAt, endsAt: plan.endsAt, standInAskedAt: step === 'stand_in' ? now : row.standInAskedAt },
    nextAt: nextStep(plan, step)?.at ?? null,
  }
}
