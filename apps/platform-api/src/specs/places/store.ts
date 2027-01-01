/**
 * RPL-7: the rows of the places of a project and of the state of each feature in them (`project_places`,
 * `feature_place_states`, `feature_place_changes`). A cell that has no row is `not_yet`. Everything here runs under the lock of
 * the project's row when it writes.
 */
import type { OrgTx } from '@nexgile/db'
import type { PlaceState } from '@nexgile/platform-client'
import type { PlaceCell } from '@nexgile/spec-model/places'
import { uuidArray } from '../work-items/rules.ts'

export interface PlaceRow {
  id: string
  name: string
  group: string | null
}

/** Pairs of indexes into the lists `docs` and `places`, which were one state before and are another after. */
export interface ChangedCells {
  docs: string[]
  places: string[]
  sets: Array<{ before: PlaceCell; after: PlaceCell; d: number[]; p: number[] }>
}

export interface ChangeRow {
  id: string
  at: Date
  by: string | null
  state: PlaceState | null
  since: string | null
  stepId: string | null
  stepName: string | null
  features: number
  places: number
  cells: number
  undoneAt: Date | null
  undoneBy: string | null
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const byName = (a: PlaceRow, b: PlaceRow) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)
/** By group and name, those without a group last. */
export const comparePlaces = (a: PlaceRow, b: PlaceRow): number => (a.group === b.group ? byName(a, b) : a.group === null ? 1 : b.group === null ? -1 : collator.compare(a.group, b.group) || (a.group < b.group ? -1 : 1))

export async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.places.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
}

export async function readWord(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('specs.places.word')<{ word: string | null }>`select places_word as word from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.word ?? null
}
export async function writeWord(tx: OrgTx, projectId: string, word: string | null): Promise<void> {
  await tx.named('specs.places.word_set')`update spec_projects set places_word = ${word} where org_id = ${tx.orgId} and id = ${projectId}`
}

export async function hasPlaces(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.places.any')<{ any: boolean }>`select exists (select 1 from project_places where org_id = ${tx.orgId} and project_id = ${projectId}) as any`
  return row!.any
}
export async function readPlaces(tx: OrgTx, projectId: string): Promise<PlaceRow[]> {
  const rows = await tx.named('specs.places.list')<PlaceRow>`select id, name, group_name as "group" from project_places where org_id = ${tx.orgId} and project_id = ${projectId}`
  return rows.sort(comparePlaces)
}
export async function insertPlaces(tx: OrgTx, projectId: string, rows: readonly PlaceRow[], by: string, at: Date): Promise<void> {
  await tx.named('specs.places.insert')`
    insert into project_places (id, org_id, project_id, name, group_name, created_by, created_at, updated_at)
    select w.id, ${tx.orgId}, ${projectId}, w.name, w."group", ${by}, ${at}, ${at} from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, name text, "group" text)`
}
export async function renamePlaceRow(tx: OrgTx, id: string, name: string, at: Date): Promise<void> {
  await tx.named('specs.places.rename')`update project_places set name = ${name}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
export async function groupPlaceRows(tx: OrgTx, ids: readonly string[], group: string | null, at: Date): Promise<void> {
  await tx.named('specs.places.group')`update project_places set group_name = ${group}, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}
/** The place with its states; the transition steps of the project no longer name it. */
export async function deletePlaceRow(tx: OrgTx, projectId: string, id: string, at: Date): Promise<void> {
  await tx.named('specs.places.forget')`
    update parity_steps set places = array_remove(places, ${id}::uuid), version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and project_id = ${projectId} and ${id}::uuid = any(places)`
  await tx.named('specs.places.delete')`delete from project_places where org_id = ${tx.orgId} and id = ${id}`
}

export interface FeatureState extends PlaceCell {
  documentId: string
  places: string[]
}
/** The states of the project's features, or of `documentIds`: each state of a feature with the places that have it. */
export async function readStates(tx: OrgTx, projectId: string, documentIds?: readonly string[]): Promise<FeatureState[]> {
  return tx.named('specs.places.states')<FeatureState>`
    select document_id as "documentId", state, since::text as since, array_agg(place_id::text) as places from feature_place_states
    where org_id = ${tx.orgId} and project_id = ${projectId} ${documentIds ? tx.fragment`and document_id = any(${uuidArray(documentIds)}::uuid[])` : tx.fragment``}
    group by document_id, state, since order by document_id, state, since`
}

/** The project a place belongs to. */
export async function placeProject(tx: OrgTx, placeId: string): Promise<string | null> {
  const [row] = await tx.named('specs.places.project')<{ projectId: string }>`select project_id as "projectId" from project_places where org_id = ${tx.orgId} and id = ${placeId}`
  return row?.projectId ?? null
}
/** The state of each of these features in one place, by the feature document's id; none for a feature that is not yet there. */
export async function statesInPlace(tx: OrgTx, placeId: string, documentIds: readonly string[]): Promise<Map<string, PlaceCell>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('specs.places.in_place')<PlaceCell & { id: string }>`
    select document_id as id, state, since::text as since from feature_place_states where org_id = ${tx.orgId} and place_id = ${placeId} and document_id = any(${uuidArray(documentIds)}::uuid[])`
  return new Map(rows.map(({ id, ...cell }) => [id, cell]))
}

/**
 * Gives each of the cells (indexes into `docs` and `places`) the state. Each cell brings its two ids: were they looked up in the lists by the
 * statement, a plan that is kept would read the lists again for every cell, which took 11 seconds for 50,000.
 */
export async function writeCells(tx: OrgTx, projectId: string, { docs, places }: Pick<ChangedCells, 'docs' | 'places'>, d: readonly number[], p: readonly number[], to: PlaceCell, at: Date): Promise<void> {
  if (d.length === 0) return
  const cells = tx.fragment`
    select document_id, place_id from unnest(${uuidArray(d.map((n) => docs[n]!))}::uuid[], ${uuidArray(p.map((n) => places[n]!))}::uuid[]) as c(document_id, place_id)`
  if (to.state === 'not_yet') {
    // feature by feature: a table that nobody counted yet offers the index of a place for each cell, which reads all features of that place 35,000 times
    await tx.named('specs.places.cells_delete')`
      delete from feature_place_states s using (select document_id, array_agg(place_id) as places from (${cells}) cell group by document_id) c
      where s.org_id = ${tx.orgId} and s.document_id = c.document_id and s.place_id = any(c.places)`
    return
  }
  await tx.named('specs.places.cells_set')`
    insert into feature_place_states (org_id, project_id, document_id, place_id, state, since, updated_at)
    select ${tx.orgId}, ${projectId}, c.document_id, c.place_id, ${to.state}, ${to.since}::date, ${at} from (${cells}) c
    on conflict (org_id, document_id, place_id) do update set state = excluded.state, since = excluded.since, updated_at = excluded.updated_at`
}

export async function insertChange(tx: OrgTx, projectId: string, row: Pick<ChangeRow, 'id' | 'state' | 'since' | 'stepId' | 'stepName' | 'cells'>, cells: ChangedCells, by: string, at: Date, keep: number): Promise<void> {
  await tx.named('specs.places.change_insert')`
    insert into feature_place_changes (id, org_id, project_id, at, by_user, state, since, step_id, step_name, cells, cell_count)
    values (${row.id}, ${tx.orgId}, ${projectId}, ${at}, ${by}, ${row.state}, ${row.since}::date, ${row.stepId}, ${row.stepName}, (${{ v: cells }}::jsonb) -> 'v', ${row.cells})`
  await tx.named('specs.places.changes_trim')`
    delete from feature_place_changes where org_id = ${tx.orgId} and project_id = ${projectId}
      and id in (select id from feature_place_changes where org_id = ${tx.orgId} and project_id = ${projectId} order by at desc, id desc offset ${keep})`
}

export async function readChanges(tx: OrgTx, projectId: string, limit: number): Promise<ChangeRow[]> {
  return tx.named('specs.places.changes')<ChangeRow>`
    select id, at, by_user as by, state, since::text as since, step_id as "stepId", step_name as "stepName", jsonb_array_length(cells -> 'docs') as features,
      jsonb_array_length(cells -> 'places') as places, cell_count as cells, undone_at as "undoneAt", undone_by as "undoneBy"
    from feature_place_changes where org_id = ${tx.orgId} and project_id = ${projectId} order by at desc, id desc limit ${limit}`
}
export async function readChange(tx: OrgTx, projectId: string, id: string): Promise<{ id: string; stepId: string | null; undoneAt: Date | null; cells: ChangedCells } | null> {
  const [row] = await tx.named('specs.places.change')<{ id: string; stepId: string | null; undoneAt: Date | null; cells: ChangedCells }>`
    select id, step_id as "stepId", undone_at as "undoneAt", cells from feature_place_changes where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id}`
  return row ?? null
}
export async function markUndone(tx: OrgTx, id: string, by: string, at: Date): Promise<void> {
  await tx.named('specs.places.change_undone')`update feature_place_changes set undone_at = ${at}, undone_by = ${by} where org_id = ${tx.orgId} and id = ${id}`
}

/** A transition step that is over, names places and was not answered. */
export interface StepRow {
  id: string
  planId: string
  name: string
  doneOn: string
  places: string[]
}
export async function openSteps(tx: OrgTx, projectId: string): Promise<StepRow[]> {
  return tx.named('specs.places.steps')<StepRow>`
    select id, plan_id as "planId", name, done_on::text as "doneOn", places::text[] as places from parity_steps
    where org_id = ${tx.orgId} and project_id = ${projectId} and done_on is not null and places <> '{}' and places_answer is null order by done_on, position, id limit 60`
}
export async function answerStepRow(tx: OrgTx, id: string, answer: 'set' | 'left' | null, at: Date): Promise<void> {
  await tx.named('specs.places.step_answer')`update parity_steps set places_answer = ${answer}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** Which old features each new feature stands for in these plans (nobody dropped them), with the item's id. */
export interface PairRow {
  documentId: string
  planId: string
  itemId: string
}
export async function readPairs(tx: OrgTx, planIds: readonly string[]): Promise<PairRow[]> {
  return tx.named('specs.places.pairs')<PairRow>`
    select distinct t.feature_id as "documentId", t.plan_id as "planId", t.item_id as "itemId" from parity_targets t join parity_items i on i.org_id = t.org_id and i.id = t.item_id
    where t.org_id = ${tx.orgId} and t.plan_id = any(${uuidArray(planIds)}::uuid[]) and t.rule_id is null and t.feature_id is not null and t.gone is null
      and i.level = 'feature' and i.old_name is not null and i.state <> 'dropped'`
}

/** The features of the project that are the old side of one of its own parity plans. */
export async function oldSideHere(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('specs.places.old_side')<{ id: string }>`
    select distinct i.old_feature_id as id from parity_plans p join parity_items i on i.org_id = p.org_id and i.plan_id = p.id
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.old_project_id = p.project_id and i.level = 'feature' and i.old_feature_id is not null and i.old_gone is null`
  return rows.map((r) => r.id)
}
