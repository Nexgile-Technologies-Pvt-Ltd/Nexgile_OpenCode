import { DbStatementTimeoutError, type Db } from '@nexgile/db'
import { asPatientAsAsked } from '@nexgile/db/src/testing.ts'

/**
 * While `run` runs, the transactions whose name `away` picks end as the data layer ends them when PostgreSQL is too slow,
 * without being run; work that runs in `patiently` asks again, as it does then. Answers the names of those that were refused, in their
 * order. An `Error` in place of true is thrown as it is.
 */
export async function whileDbAway(db: Db, away: (name: string) => boolean | Error, run: () => Promise<void>): Promise<string[]> {
  const real = db.withOrg
  const refused: string[] = []
  db.withOrg = ((orgId: string, fn: never, opts?: { name?: string }) => {
    const name = opts?.name ?? ''
    return asPatientAsAsked(async () => {
      const answer = away(name)
      if (!answer) return real.call(db, orgId, fn, opts as never)
      refused.push(name)
      throw answer === true ? new DbStatementTimeoutError(name) : answer
    })
  }) as Db['withOrg']
  try {
    await run()
  } finally {
    db.withOrg = real
  }
  return refused
}

/** The first `times` transactions of each of `names` are refused. */
export function firstTimes(times: number, ...names: string[]): (name: string) => boolean {
  const left = new Map(names.map((n) => [n, times]))
  return (name) => {
    const n = left.get(name) ?? 0
    left.set(name, n - 1)
    return n > 0
  }
}
