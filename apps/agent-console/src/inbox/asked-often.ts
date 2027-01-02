import type { Answer } from '../api/client.ts'

type Rule = Pick<Answer<'approvals.asked_often'>['rules'][number], 'yes' | 'no' | 'amounts'>

/** Fewer say nothing about a rule. */
const MANY = 20

export type Hint = { kind: 'all'; all: number } | { kind: 'limit'; upTo: string; currency: string; decided: number; left: number; all: number }

/**
 * What the numbers of a rule say to whoever could change it. `limit`: up to this amount nobody has said no, and that is at least half of what people decide. `all`: nobody has ever said no.
 * Null: people do say no there, or there are too few to say anything.
 */
export function hintOf({ yes, no, amounts }: Rule): Hint | null {
  if (yes + no < MANY) return null
  for (const { currency, steps } of amounts) {
    const all = steps.at(-1)!.decided
    const limit = steps.slice(0, -1).findLast((step) => step.no === 0)
    if (all >= MANY && limit && limit.decided * 2 >= all) return { kind: 'limit', upTo: limit.upTo, currency, decided: limit.decided, left: all - limit.decided, all }
  }
  return no === 0 ? { kind: 'all', all: yes } : null
}
