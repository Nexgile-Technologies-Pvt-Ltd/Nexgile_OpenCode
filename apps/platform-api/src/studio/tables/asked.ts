/**
 * The tables and numbers of a business map in one small answer (DAT-4, docs/agents/questions.md), so that a page shows them as groups and finds
 * a column while somebody types. A draft can hold anything in any field: what is no name of a column or a table is left out here, and the entry
 * itself says what is wrong.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_TABLES_LIMITS as L, type StudioAsked, type StudioMapKind, type StudioMapState } from '@nexgile/platform-client'
import { currentMap } from '../ontology/catch-up.ts'
import { openProject } from '../projects/service.ts'

interface Row { kind: StudioMapKind; id: string; title: string; state: StudioMapState; digest: string | null; content: Fields; checks: { digest?: unknown; results?: unknown } | null }
type Fields = Readonly<Record<string, unknown>>

const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => text(one) !== null) : [])
const SAID = ['formula', 'where', 'unit', 'day', 'known'] as const

function checksOf({ checks, digest }: Row): 'passed' | 'failed' | null {
  if (checks === null || digest === null || checks.digest !== digest || !Array.isArray(checks.results)) return null
  return checks.results.some((one) => fields(one).outcome === 'failed') ? 'failed' : 'passed'
}
const end = (value: unknown) => { const { object, fields: names } = fields(value); return { object: text(object), fields: texts(names) } }

export async function askedIn(tx: OrgTx, projectId: string): Promise<StudioAsked> {
  await currentMap(tx, await openProject(tx, projectId))
  const rows = await tx.named('studio.tables.asked')<Row>`
    select e.kind, e.entry_id as id, e.title, e.state, e.digest, e.content, e.about->'checks' as checks
    from studio_map_entries e where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state <> 'removed' and e.kind in ('object', 'number', 'link')
      and (e.kind <> 'object' or json_typeof(e.content->'questions') = 'object')
    order by e.kind desc, lower(e.title), e.entry_id limit ${3 * L.asked + 1}`
  const [counted] = await tx.named('studio.tables.others_in_map')<{ n: number }>`
    select count(*)::int as n from studio_map_entries e where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state <> 'removed' and e.kind in ('rule', 'read', 'action', 'example')`
  const head = (row: Row) => ({ id: row.id, title: row.title, state: row.state, checks: checksOf(row) })
  const of = (kind: StudioMapKind) => rows.filter((row) => row.kind === kind)

  let room: number = L.columns
  const tables = of('object').map((row) => {
    const { connection, also } = fields(row.content.questions)
    const all = Object.entries(fields(row.content.fields))
    const columns = all.length <= room ? all.map(([name, field]) => ({ name, title: text(fields(field).title), column: text(fields(field).column) })) : []
    room -= all.length
    return { ...head(row), table: text(row.content.table), connection: text(connection), also: texts(also), columns }
  })
  const numbers = of('number').map((row) => ({
    ...head(row), owner: text(row.content.owner), object: text(row.content.object), also: texts(row.content.also),
    says: Object.fromEntries(SAID.flatMap((name) => (row.content[name] === undefined ? [] : [[name, row.content[name]]]))),
  }))
  const isAsked = new Set(tables.map(({ id }) => id))
  const links = of('link').flatMap(({ id, title, state, content }) => {
    const [from, to] = [end(content.from), end(content.to)]
    return from.object !== null && to.object !== null && isAsked.has(from.object) && isAsked.has(to.object)
      ? [{ id, title, state, from: { object: from.object, fields: from.fields }, to: { object: to.object, fields: to.fields } }] : []
  })
  return {
    tables: tables.slice(0, L.asked), numbers: numbers.slice(0, L.asked), links: links.slice(0, L.asked), others: counted!.n,
    more: rows.length > 3 * L.asked || room < 0 || [tables, numbers, links].some((all) => all.length > L.asked),
  }
}
