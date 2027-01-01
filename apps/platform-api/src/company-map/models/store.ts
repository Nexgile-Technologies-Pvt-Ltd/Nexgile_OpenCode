/** The models that came into the company map (DRF-4; migration 0797_company_map_models.sql says what each column is for). */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { COMPANY_MODEL_LIMITS as L, type CompanyModelFormat, type CompanyModelFrom } from '@nexgile/platform-client'
import { textList } from '../../studio/lists.ts'
import type { OpenSources } from '../access.ts'

/** What somebody said about a number that the map had already. */
export interface Remembered {
  /** Of what the model says there. As soon as it says something else, people are asked again. */
  digest: string
  choice: 'ours' | 'both'
  /** The entry that the map had: `number/turnover`. */
  entry: string
}
export interface ModelRow {
  name: string
  format: CompanyModelFormat
  repositoryId: string | null
  branch: string | null
  path: string | null
  commit: string | null
  numbersTaken: number
  numbersLeft: number
  takenBy: string | null
  takenAt: Date
}
/** Whoever may ask each of the sources in which its tables are. */
const isVisible = (tx: OrgTx, open: OpenSources): SqlFragment => (open.all ? tx.fragment`true` : tx.fragment`m.sources <@ ${textList(tx, [...open.keys])}`)

/** The one that came in last first. */
export async function visibleModels(tx: OrgTx, open: OpenSources): Promise<ModelRow[]> {
  const rows = await tx.named('company_models.list')<ModelRow>`
    select m.name, m.format, m.repository_id as "repositoryId", m.branch, m.path, m.commit_id as commit, m.numbers_taken as "numbersTaken", m.numbers_left as "numbersLeft", m.taken_by as "takenBy", m.taken_at as "takenAt"
    from company_map_models m where m.org_id = ${tx.orgId} and ${isVisible(tx, open)} order by m.taken_at desc, m.name limit ${L.models}`
  return rows.map((row) => ({ ...row }))
}

/** By the place of a number in the model. What is in it about an entry that somebody does not see is not for them. */
export async function rememberedChoices(tx: OrgTx, name: string): Promise<Map<string, Remembered>> {
  const [row] = await tx.named('company_models.choices')<{ choices: Record<string, Remembered> }>`select choices from company_map_models where org_id = ${tx.orgId} and name = ${name}`
  return new Map(Object.entries(row?.choices ?? {}))
}

export interface NewModel {
  name: string
  format: CompanyModelFormat
  from: CompanyModelFrom
  sources: readonly string[]
  numbers: { taken: number; left: number }
  choices: ReadonlyMap<string, Remembered>
  by: string
  at: Date
}
/** A newer file takes the place of the one before. Of more models than the limit the oldest ones go out of this list. Their entries stay in the map. */
export async function keepModel(tx: OrgTx, { name, format, from, sources, numbers, choices, by, at }: NewModel): Promise<void> {
  const { repositoryId = null, branch = null, path = null, commit = null } = from.kind === 'repository' ? from : {}
  await tx.named('company_models.keep')`
    insert into company_map_models (org_id, name, format, came_from, repository_id, branch, path, commit_id, sources, numbers_taken, numbers_left, choices, taken_by, taken_at)
    values (${tx.orgId}, ${name}, ${format}, ${from.kind}, ${repositoryId}, ${branch}, ${path}, ${commit}, ${textList(tx, sources)}, ${numbers.taken}, ${numbers.left}, ${JSON.stringify(Object.fromEntries(choices))}::text::jsonb, ${by}, ${at})
    on conflict (org_id, name) do update set format = excluded.format, came_from = excluded.came_from, repository_id = excluded.repository_id, branch = excluded.branch, path = excluded.path, commit_id = excluded.commit_id,
      sources = excluded.sources, numbers_taken = excluded.numbers_taken, numbers_left = excluded.numbers_left, choices = excluded.choices, taken_by = excluded.taken_by, taken_at = excluded.taken_at`
  await tx.named('company_models.oldest_out')`
    delete from company_map_models m where m.org_id = ${tx.orgId} and m.name in (select o.name from company_map_models o where o.org_id = ${tx.orgId} order by o.taken_at desc, o.name offset ${L.models})`
}
