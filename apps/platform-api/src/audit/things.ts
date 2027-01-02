/**
 * Finding what the audit log is about by its name (END-5, #2215; docs/cloud/audit-log.md, "Searching"): "who deleted the skill Refund letters?" begins with the
 * name, and the filters of the log take a number. What the caller may not open is not there, as in named.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditThing } from '@nexgile/platform-client'
import { beginsWith, holdsWords } from '../text-search/looked-for.ts'
import { calledBefore, calledNow, idsIn, namesIn, UUID, type NamedRow } from './named.ts'
import type { OfAToken } from './named-in-specs.ts'
import { planWithValues } from './search.ts'

/** How many things an answer has, and how many of those with such a name are looked at for what happened to them: what the log says nothing of any more is left out. */
const FOUND = 20
const LOOKED_AT = 5_000
/** How many of the last entries say what something happened to last. */
const LATELY = 300
/** The end of a name that a thing still has: later than every entry, whatever the clocks say. */
const STILL = '9999-12-31T00:00:00Z'

/** What the log is about, by name (`audit.things`): what is or was called so, and what happened to it last. Without words, what something happened to last. */
export async function thingsCalled(tx: OrgTx, words: string, token: OfAToken): Promise<AuditThing[]> {
  interface Row extends NamedRow { type: string; at: Date }
  const q = words.trim()
  await planWithValues(tx)
  let rows: Row[]
  if (q === '') rows = [...await tx.named('audit.things_lately')<Row>`
    select l.target_id, l.target_type as type, max(l.occurred_at) as at, ${STILL}::timestamptz as occurred_at, null as details
    from (select target_id, target_type, occurred_at from audit_events where org_id = ${tx.orgId} and target_id is not null order by occurred_at desc limit ${LATELY}) l
    group by 1, 2 order by at desc`]
  else {
    const ids = UUID.test(q) ? [q.toLowerCase()] : null
    // A number that somebody has from elsewhere finds its thing too
    const isIt = (column: 'n.name' | 'name') => (ids ? tx.fragment`true` : holdsWords(tx, column === 'name' ? tx.fragment`name` : tx.fragment`n.name`, q))
    rows = [...await tx.named('audit.things')<Row>`
      with called as (
        select n.id, n.name, ${STILL}::timestamptz as until, true as is_now from (${calledNow(tx, ids, token)}) n where n.name is not null and ${isIt('n.name')}
        union all
        select id, name, until, false from audit_names where ${calledBefore(tx, token)} and ${ids ? tx.fragment`id = ${ids[0]!}::uuid` : isIt('name')}
      ), each as (
        select distinct on (id) id, name, until from called order by id, is_now desc, until desc
      ), first as materialized (
        select id::text as id, name, until from each order by ${beginsWith(tx, tx.fragment`name`, q)} desc, until desc limit ${LOOKED_AT}
      )
      select f.id as target_id, e.target_type as type, e.occurred_at as at, f.until as occurred_at, null as details
      from first f cross join lateral (
        select target_type, occurred_at from audit_events
        where org_id = ${tx.orgId} and length(target_id) <= 200 and target_id = f.id order by occurred_at desc limit 1
      ) e
      order by ${beginsWith(tx, tx.fragment`f.name`, q)} desc, e.occurred_at desc`]
  }
  const nameOf = await namesIn(tx, rows, token, ({ target_id }) => idsIn({ target_id, details: null }))
  return rows.flatMap((row) => {
    const named = nameOf(row)[row.target_id!]
    return named ? [{ id: row.target_id!, type: row.type, named, lastAt: row.at.toISOString() }] : []
  }).slice(0, FOUND)
}
