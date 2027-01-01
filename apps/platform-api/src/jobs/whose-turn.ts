/**
 * What is due across organisations, some of which have a part of the product off.
 *
 * A job takes the first so many that wait the longest. What is due in an organisation that has the part off stays due, for weeks if need be: it would stand at
 * the front of every round, and with enough of it no other organisation ever had its turn.
 */

/** The organisations that are left out of one question: `and org_id <> all(${uuidList(tx, without)})`. */
export type Without = readonly string[]

/** Up to `limit` of them, all of organisations that are on. `find` asks for the first `limit` that are due, without some organisations. */
export async function dueWhereOn<T extends { orgId: string }>(limit: number, enabled: (orgId: string) => boolean, find: (without: Without, limit: number) => Promise<T[]>): Promise<T[]> {
  const off = new Set<string>()
  for (;;) {
    const due = await find([...off], limit)
    const before = off.size
    for (const { orgId } of due) if (!enabled(orgId)) off.add(orgId)
    // each further question leaves out at least one organisation more
    if (off.size === before || due.length < limit) return due.filter(({ orgId }) => !off.has(orgId))
  }
}
