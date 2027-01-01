/**
 * DRF-2 (#2447): the procedures and functions of a database, as it has them written down, for whoever looks where the company counts today (docs/cloud/company-map-drafts.md).
 *
 * Only their text is asked for, as the check of a connection asks how a view is made: with the account of the connection, or with that of the person where each has their own. None of them is ever
 * run, because one can change something, and nothing of their text is kept or written down. The text can name what a person may not see, so it goes to nobody: whoever calls this takes out of it
 * only what lies over tables that are open for them.
 */
import { asText, ConnectionLost } from '@nexgile/agent-ontology/from-sql'
import type { Routine, RoutineSystem } from '@nexgile/agent-ontology/from-queries'
import { type DataEnv, isThere, openPlace } from './env.ts'
import { ownAccountOf } from './own-accounts.ts'
import { openWithOwn } from './own-sign-in.ts'
import { notReady } from './ask.ts'
import * as store from './store.ts'
import type { SystemKind } from './statement/systems.ts'
import type { HowItWas } from './turns.ts'
import { longestOf } from './turns-said.ts'

export interface StoredRoutine extends Routine { schema: string; name: string }

/** More of them are not looked at, in the order of their names. */
const MOST = 500
/** One that is longer is a program and no report. */
const MOST_LETTERS = 200_000
/** As long as any question of a draft waits for its turn. */
const TURN_WAITS_MS = 60_000
/** What counts nothing is left where it is. */
const COUNTS = '(sum|count|count_big|avg|min|max)[[:space:]]*[(]'

interface Asks {
  routines: string
  /** With `schema`, `name`, `parameter`, `type`, in the order of a call. */
  parameters?: string
}
const ASKS: Readonly<Record<RoutineSystem, Asks>> = {
  // what comes with an extension is no work of the company
  postgresql: {
    routines: `select schema, name, text, given from (
        select n.nspname::text as schema, p.proname::text as name, p.oid, case when p.prosrc = '' then pg_get_functiondef(p.oid) else p.prosrc end as text,
          (select coalesce(json_agg(json_build_array(coalesce(p.proargnames[a.n], ''), format_type(a.type, null)) order by a.n), '[]')::text from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality a(type, n)) as given
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
        where l.lanname in ('sql', 'plpgsql') and p.prokind in ('f', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%' and p.prorettype <> 'trigger'::regtype
          and not exists (select from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') offset 0) r
      where length(text) <= ${MOST_LETTERS} and text ~* '${COUNTS}' order by schema, name, oid limit ${MOST}`,
  },
  // without the right to see how it is made, and for one that is encrypted, the definition is null
  sqlserver: {
    routines: `select top (${MOST}) s.name as [schema], o.name as name, m.definition as text from sys.sql_modules m join sys.objects o on o.object_id = m.object_id join sys.schemas s on s.schema_id = o.schema_id
      where o.type in ('P', 'FN', 'IF', 'TF') and o.is_ms_shipped = 0 and m.definition is not null and len(m.definition) <= ${MOST_LETTERS}
        and (m.definition like '%sum%(%' or m.definition like '%count%(%' or m.definition like '%avg%(%' or m.definition like '%min%(%' or m.definition like '%max%(%') order by s.name, o.name`,
    parameters: `select s.name as [schema], o.name as name, p.name as parameter, type_name(p.system_type_id) as type from sys.parameters p join sys.objects o on o.object_id = p.object_id join sys.schemas s on s.schema_id = o.schema_id
      where o.type in ('P', 'FN', 'IF', 'TF') and o.is_ms_shipped = 0 and p.parameter_id > 0 order by s.name, o.name, p.parameter_id`,
  },
}
/** Of the others nobody reads them here. */
const isAsked = (system: SystemKind): system is RoutineSystem => Object.hasOwn(ASKS, system)

/** Empty: there is none that counts, this kind of system is not asked for them, or its account may not read them. Rejects when the source is not reached, and with a `NoTurn` when its turn did not come. */
export async function routinesOf(env: DataEnv, { orgId, userId, manages }: { orgId: string; userId: string; manages: boolean }, connectionId: string, signal: AbortSignal): Promise<StoredRoutine[]> {
  const found = await env.db.withOrg(orgId, async (tx) => {
    const row = await store.connectionFor(tx, connectionId, { userId, manages })
    if (!row || !isThere(env, orgId, row) || notReady(row) !== null || !isAsked(row.system)) return null
    const isOwn = row.rowRules.by === 'own_account'
    const own = isOwn ? await ownAccountOf(tx, row.id, userId) : null
    return isOwn && own === null ? null : { row, system: row.system, own }
  }, { name: 'data_connections.routines' })
  if (!found) return []
  const { row, system, own } = found
  // it is work for the source like any other question, so it takes a turn (ACR-9)
  const turn = await env.turns.take({ orgId, connectionId, id: Bun.randomUUIDv7(), userId, isProgram: false, limitMs: longestOf(row), waitMs: TURN_WAITS_MS }, signal)
  let how: HowItWas = null
  let rows: Record<string, unknown>[]
  let given: Map<string, Record<string, unknown>[]> | null
  try {
    const connection = env.sessions.asking({ ...(own ? openWithOwn(env, orgId, row, own) : openPlace(env, orgId, row)), turn }, signal)
    const { routines, parameters } = ASKS[system]
    rows = await connection.query(routines, [])
    given = parameters && rows.length > 0 ? Map.groupBy(await connection.query(parameters, []), (one) => JSON.stringify([one.schema, one.name])) : null
    how = 'there'
  } catch (error) {
    if (error instanceof ConnectionLost) how = 'away'
    throw error
  } finally {
    turn.give(how)
  }
  return rows.flatMap((one) => {
    const [schema, name, text] = [asText(one.schema), asText(one.name), asText(one.text)]
    if (!schema || !name || !text) return []
    const listed = given ? (given.get(JSON.stringify([schema, name])) ?? []).map((part): [string, string] => [asText(part.parameter) ?? '', asText(part.type) ?? '']) : (JSON.parse(asText(one.given) ?? '[]') as [string, string][])
    return [{ schema, name, system, text, parameters: listed.map(([called, type]) => ({ name: called, type })) }]
  })
}
