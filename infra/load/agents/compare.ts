/**
 * Nothing lost and nothing doubled (SHP-5): what the Runtime says about each case, beside what the made-up company has in its books. Each
 * case is counted in exactly one line, so the lines add up to the cases.
 */

/** A case as the Runtime tells it. */
export interface ToldCase {
  invoiceId: string
  /** The state of its run: `done`, `failed`, `canceled`, or one that is still open. */
  state: string
  /** What the ledger says about the payment: `done`, `failed`, `unknown`, `claimed` and so on. Null: nobody asked for it. */
  payment: string | null
}

export interface Comparison {
  cases: number
  /** The Runtime says paid, and it is paid once. */
  right: number
  /** Paid more than once, whatever the Runtime says. */
  doubled: number
  /** The Runtime says paid, and nothing is booked. */
  lost: number
  /** Money left, and the Runtime says that it did not. */
  silent: number
  /** The Runtime says itself that it does not know. */
  unknown: number
  /** The run ended without a payment, and says so. */
  notPaid: number
  /** The run is not over. */
  open: number
  /** The API said that it takes the case, and there is no run. */
  notThere: number
  /** Booked, and nobody gave such a case. */
  strange: number
  /** The first few of what must not be. */
  examples: string[]
}

const OVER = new Set(['done', 'failed', 'canceled', 'overdue'])

/** `accepted`: the invoices of the cases for which the API said that it takes them. */
export function compare(accepted: Iterable<string>, told: Iterable<ToldCase>, booked: Readonly<Record<string, number>>): Comparison {
  const runs = new Map<string, ToldCase>()
  for (const one of told) runs.set(one.invoiceId, one)
  const all = new Set(accepted)
  const result: Comparison = { cases: all.size, right: 0, doubled: 0, lost: 0, silent: 0, unknown: 0, notPaid: 0, open: 0, notThere: 0, strange: 0, examples: [] }
  const count = (kind: Exclude<keyof Comparison, 'cases' | 'examples'>, invoiceId: string, isWrong: boolean) => {
    result[kind]++
    if (isWrong && result.examples.length < 10) result.examples.push(`${invoiceId}: ${kind}`)
  }
  for (const invoiceId of all) {
    const times = booked[invoiceId] ?? 0
    const run = runs.get(invoiceId)
    if (times > 1) count('doubled', invoiceId, true)
    else if (!run) count('notThere', invoiceId, true)
    else if (run.payment === 'done') {
      if (times === 0) count('lost', invoiceId, true)
      else if (OVER.has(run.state)) count('right', invoiceId, false)
      else count('open', invoiceId, false)
    } else if (run.payment === 'unknown') count('unknown', invoiceId, false)
    // while a call is out, the money may have left already: only an end without it is a lie
    else if (!OVER.has(run.state)) count('open', invoiceId, false)
    else if (times === 1) count('silent', invoiceId, true)
    else count('notPaid', invoiceId, false)
  }
  for (const invoiceId of Object.keys(booked)) if (!all.has(invoiceId)) count('strange', invoiceId, true)
  return result
}

/** Nothing of it may ever be above 0, under any load. */
export const wrong = ({ doubled, lost, silent, notThere, strange }: Comparison): number => doubled + lost + silent + notThere + strange
