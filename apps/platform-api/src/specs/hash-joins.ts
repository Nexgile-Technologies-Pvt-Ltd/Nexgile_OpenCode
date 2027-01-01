import type { OrgTx } from '@nexgile/db'

/**
 * Runs `work` without joins that look through one side again for each row of the other. What an import or a long run has just written is not in the
 * statistics of its tables yet, so the planner expects one row where there are thousands, and then compares each with every other: seconds instead of
 * milliseconds, until PostgreSQL has counted them.
 *
 * Every table in `work` is read as a whole then: name the project of each, not the organisation alone. PostgreSQL keeps one plan for a text, so what
 * also runs without this needs a text of its own there.
 */
export async function withHashJoins<T>(tx: OrgTx, work: () => Promise<T>): Promise<T> {
  await tx.named('specs.hash_joins')`select set_config('enable_nestloop', 'off', true)`
  const done = await work()
  // after an error the setting ends with the transaction
  await tx.named('specs.any_joins')`select set_config('enable_nestloop', 'on', true)`
  return done
}
