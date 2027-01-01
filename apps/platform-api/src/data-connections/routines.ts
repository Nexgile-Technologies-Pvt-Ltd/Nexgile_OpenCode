/**
 * DRF-2 (#2447): the procedures and functions of a database, as it has them written down, for whoever looks where the company counts today (docs/cloud/company-map-drafts.md).
 *
 * These are the questions to its catalogue, one for each kind of database, and what comes back. They are asked as every other question is, by `ask` with `ofCatalogue` (ask.ts): only for their text, as
 * the check of a connection asks how a view is made. None of them is ever run, because one can change something, and nothing of their text is kept or written down. The text can name what a person
 * may not see, so it goes to nobody: whoever asks takes out of it only what lies over tables that are open for them.
 */
import { asText } from '@nexgile/agent-ontology/from-sql'
import type { Routine, RoutineSystem } from '@nexgile/agent-ontology/from-queries'
import type { SystemKind } from './statement/systems.ts'

export interface StoredRoutine extends Routine { schema: string; name: string }

/** More of them are not looked at, in the order of their names. */
const MOST = 500
/** One that is longer is a program and no report. */
const MOST_LETTERS = 200_000
/** Of all of them together, so that they fit into one answer (MAX_ANSWER_BYTES), which has other bytes for a letter than some databases. */
const MOST_BYTES = 2_500_000
/** What counts nothing is left where it is. */
const COUNTS = '(sum|count|count_big|avg|min|max)[[:space:]]*[(]'

/** Each gives `schema`, `name`, `text` and `given`, which is a JSON list of the name and the type of each parameter in the order of a call. */
export const ROUTINES: Readonly<Record<RoutineSystem, string>> = {
  // what comes with an extension is no work of the company
  postgresql: `select schema, name, text, given from (
      select schema, name, oid, text, given, sum(octet_length(text)) over (order by schema, name, oid) as together from (
        select n.nspname::text as schema, p.proname::text as name, p.oid, case when p.prosrc = '' then pg_get_functiondef(p.oid) else p.prosrc end as text,
          (select coalesce(json_agg(json_build_array(coalesce(p.proargnames[a.n], ''), format_type(a.type, null)) order by a.n), '[]')::text from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality a(type, n)) as given
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
        where l.lanname in ('sql', 'plpgsql') and p.prokind in ('f', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%' and p.prorettype <> 'trigger'::regtype
          and not exists (select from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') offset 0) r
      where length(text) <= ${MOST_LETTERS} and text ~* '${COUNTS}') r
    where together <= ${MOST_BYTES} order by schema, name, oid limit ${MOST}`,
  // without the right to see how it is made, and for one that is encrypted, the definition is null
  sqlserver: `select top (${MOST}) r.[schema], r.name, r.text, (select p.name as n, type_name(p.system_type_id) as t from sys.parameters p where p.object_id = r.id and p.parameter_id > 0 order by p.parameter_id for json path) as given
    from (select s.name as [schema], o.name as name, o.object_id as id, m.definition as text, sum(cast(datalength(m.definition) as bigint)) over (order by s.name, o.name rows unbounded preceding) as together
      from sys.sql_modules m join sys.objects o on o.object_id = m.object_id join sys.schemas s on s.schema_id = o.schema_id
      where o.type in ('P', 'FN', 'IF', 'TF') and o.is_ms_shipped = 0 and m.definition is not null and len(m.definition) <= ${MOST_LETTERS}
        and (m.definition like '%sum%(%' or m.definition like '%count%(%' or m.definition like '%avg%(%' or m.definition like '%min%(%' or m.definition like '%max%(%')) r
    where r.together <= ${MOST_BYTES} order by r.[schema], r.name`,
}
/** What the record of questions says. */
export const ROUTINES_SAID = '-- How the procedures and functions of this database are written. None of them was run, and nothing of their text was kept.'
/** Of the others nobody reads them here. */
export const asksForRoutines = (system: SystemKind): system is RoutineSystem => Object.hasOwn(ROUTINES, system)

export const routinesIn = (system: RoutineSystem, rows: readonly Record<string, unknown>[]): StoredRoutine[] =>
  rows.flatMap((one) => {
    const [schema, name, text] = [asText(one.schema), asText(one.name), asText(one.text)]
    if (!schema || !name || !text) return []
    const given = JSON.parse(asText(one.given) ?? '[]') as ([string, string] | { n: string; t: string })[]
    return [{ schema, name, system, text, parameters: given.map((part) => (Array.isArray(part) ? { name: part[0], type: part[1] } : { name: part.n, type: part.t })) }]
  })
