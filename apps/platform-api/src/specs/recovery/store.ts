/**
 * RPO-7.1: the rows of long recovery runs and their areas (`recovery_runs`, `recovery_areas`). Whoever changes a run or one
 * of its areas holds the run's row.
 */
import type { OrgTx } from '@nexgile/db'
import type { ModelWord, RecoveryAreaState, RecoveryError, RecoveryPath, RecoveryPause, RecoveryRepository, RecoveryRunKind, RecoveryRunState, RecoveryRunWay } from '@nexgile/platform-client'
import type { SystemPageKind } from '@nexgile/spec-model/design-pages'
import { textArray } from '../../modules/oauth/clients.ts'
import { ofClosedProject } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { RunMap } from './run-map.ts'
import type { AwayModel, RunModels } from './step-models.ts'

/** Files of Knowledge, and sources with all of their files. */
export interface LeftOutOfRun {
  files: string[]
  sources: string[]
}

export interface RunRow {
  id: string
  projectId: string
  /** OLD-3: `check` writes nothing, and checks rules that are there. */
  kind: RecoveryRunKind
  /** WHL-1: `tree`: its work is cut along one tree of features, which is made first. */
  way: RecoveryRunWay
  /** WHL-7: nothing of the product is built, and its tree is made of what people wrote for it. */
  isNew: boolean
  state: RecoveryRunState
  pause: RecoveryPause | null
  error: RecoveryError | null
  filesPerArea: number
  withCovered: boolean
  withTests: boolean
  withUnused: boolean
  /** SOU-1: its answers read what people wrote too (sources.ts). */
  withSources: boolean
  /** The connections a person chose; null: all. */
  repositoryIds: string[] | null
  /** WHL-6: what of Knowledge a person said that it does not read (left-out.ts); null: nothing. */
  leftOut: LeftOutOfRun | null
  budgetUsd: number | null
  /** What one area may cost at most, where somebody said what all steps of an old system may cost together (OLD-1); null: what the installation says. */
  areaMaxUsd: number | null
  spentUsd: number
  createdBy: string | null
  /** Who started it or had it go on last: the agent works as this person. */
  startedBy: string | null
  /** Tries that failed one after another. */
  failures: number
  /** What was told already (notices.ts): the areas that became ready until then, the budget that is mostly spent, and that a day's limit was reached. */
  readyToldAt: Date | null
  budgetToldUsd: number | null
  dayTold: boolean
  /** WHL-2: one higher with each change of the tree (tree-store.ts); 0: the run has none, and works through areas. */
  treeVersion: number
  /** How hard the work is, as a person said it; null: the run is from before there were words, and takes the default model (step-models.ts). */
  modelWord: ModelWord | null
  /** TIM-3: the models that it began with, those that it waits for, and whether a weaker one may do their work meanwhile. */
  models: RunModels | null
  away: AwayModel[]
  mayBeWeaker: boolean
  /** DGN-1: how far it is with the map of the system (`readRunMap` has all of it); null: it draws none. */
  mapState: RunMap['state'] | null
  /** DGN-2: its rows for the pages of the system's design are made; before that, how many it will write by what is known. */
  hasPages: boolean
  pagesToWrite: number
  createdAt: Date
  /** WHL-1: when the reading was over and the tree was there. A run that is paused before that goes on reading. */
  readAt: Date | null
  startedAt: Date | null
  endedAt: Date | null
}

/** Whether the run is still at its reading: it reads, or it was paused while it did. */
export const isReading = (run: Pick<RunRow, 'way' | 'state' | 'readAt'>): boolean => run.way === 'tree' && run.readAt === null && (run.state === 'reading' || run.state === 'paused')

/** WHL-1: the branch of the tree that an area is (cut.ts). */
export interface AreaBranch {
  /** The features it writes, each behind the one above it, and those beside it that its pages link to: ids of the tree's rows. */
  features: string[]
  neighbours: string[]
  /** Its places in other repositories than the area's own. */
  others: Array<{ repositoryId: string; repositoryName: string; commitSha: string | null; paths: RecoveryPath[] }>
  /** WHL-7: it writes no feature but these pages of the product itself, by their names (product-pages.ts), and all others wait for it. */
  product?: string[]
}

/** What a row writes that is no area of code: a page of the system's design (DGN-2), or the designs of the features of one area (`features`, DGN-3). */
export type RunPageKind = SystemPageKind | 'features'

/**
 * `key`: of a part on the run's map (`OVERVIEW_KEY` for the overview); of `features` the area (`designsKey`). `name`: the file name of the page's document;
 * a row of `features` writes several, so its name is that of none.
 */
export interface AreaPage {
  kind: RunPageKind
  key: string
  name: string
}

export interface AreaRow {
  id: string
  position: number
  repositoryId: string | null
  repositoryName: string
  name: string
  paths: RecoveryPath[]
  files: number
  state: RecoveryAreaState
  reason: string | null
  commitSha: string | null
  costUsd: number
  /** WHL-3: what the whole branch may cost, when a person said so. */
  maxCostUsd: number | null
  tries: number
  lastError: string | null
  documents: number
  questions: number
  changedFiles: number | null
  /** SOU-1: what its files are about, of a run that reads what people wrote. */
  words: string[]
  /** DGN-2: it is a page of the system's design, about this part of the run's map, and the file name of its document; null: an area of code. */
  page: AreaPage | null
  /** What its answers suggested in a document that existed before. */
  suggested: number
  startedAt: Date | null
  finishedAt: Date | null
  version: number
  /** Of a run whose work is cut along its tree. */
  branch: AreaBranch | null
}

const RUN = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", kind, way, is_new as "isNew", state, pause, error, files_per_area as "filesPerArea", with_covered as "withCovered", with_tests as "withTests", with_unused as "withUnused", with_sources as "withSources", repository_ids::text[] as "repositoryIds", left_out as "leftOut",
  budget_usd::float8 as "budgetUsd", area_max_usd::float8 as "areaMaxUsd", spent_usd::float8 as "spentUsd", created_by as "createdBy", started_by as "startedBy", failures, ready_told_at as "readyToldAt", budget_told_usd::float8 as "budgetToldUsd", day_told as "dayTold", tree_version as "treeVersion", model_word as "modelWord", models, away, may_be_weaker as "mayBeWeaker", map ->> 'state' as "mapState", (map ->> 'pages') is not null as "hasPages", coalesce((map ->> 'toWrite')::int, 0) as "pagesToWrite", created_at as "createdAt", read_at as "readAt", started_at as "startedAt", ended_at as "endedAt"`

/** The runs of a project, the newest first. */
export async function readRuns(tx: OrgTx, projectId: string, limit: number): Promise<RunRow[]> {
  return tx.named('specs.recovery.runs')<RunRow>`
    select ${RUN(tx)} from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc limit ${limit}`
}

/** The run of a project that has not ended. */
export async function readActiveRun(tx: OrgTx, projectId: string): Promise<RunRow | null> {
  const [run] = await tx.named('specs.recovery.active')<RunRow>`
    select ${RUN(tx)} from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} and ended_at is null`
  return run ?? null
}

/** Of each project that has the Git repository: the newest run that ended, when it finished an area there. */
export async function lastEndedRuns(tx: OrgTx, gitRepositoryId: string): Promise<string[]> {
  const rows = await tx.named('specs.recovery.last_ended')<{ id: string }>`
    select r.id from spec_project_repositories c
    cross join lateral (select id from recovery_runs where org_id = c.org_id and project_id = c.project_id and ended_at is not null and started_at is not null order by created_at desc, id desc limit 1) r
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and not ${ofClosedProject(tx, tx.fragment`c.org_id`, tx.fragment`c.project_id`)}
      and exists (select 1 from recovery_areas a where a.org_id = c.org_id and a.run_id = r.id and a.state = 'done' and a.commit_sha is not null)
    group by r.id order by r.id`
  return rows.map((r) => r.id)
}

/** A run by its id; `projectId` absent: of any project (a job). The lock does not hold up an area that adds a document to the run's list. */
export async function readRun(tx: OrgTx, runId: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<RunRow | null> {
  const [run] = await tx.named('specs.recovery.run')<RunRow>`
    select ${RUN(tx)} from recovery_runs where org_id = ${tx.orgId} and id = ${runId.toLowerCase()} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return run ?? null
}

/** Adds the run unless the project has one that has not ended. */
export async function insertRun(tx: OrgTx, run: Partial<Pick<RunRow, 'kind' | 'way' | 'state' | 'isNew' | 'leftOut'>> & Pick<RunRow, 'id' | 'projectId' | 'filesPerArea' | 'withCovered' | 'withTests' | 'withUnused' | 'repositoryIds' | 'budgetUsd' | 'createdAt'> & { createdBy: string; withSources?: boolean } & Partial<Pick<RunRow, 'modelWord' | 'mayBeWeaker'>>): Promise<boolean> {
  const rows = await tx.named('specs.recovery.run_insert')<{ id: string }>`
    insert into recovery_runs (id, org_id, project_id, kind, way, is_new, started_by, state, files_per_area, with_covered, with_tests, with_unused, with_sources, repository_ids, left_out, budget_usd, model_word, may_be_weaker, created_by, created_at, updated_at)
    values (${run.id}, ${tx.orgId}, ${run.projectId}, ${run.kind ?? 'write'}, ${run.way ?? 'areas'}, ${run.isNew ?? false}, ${run.way === 'tree' ? run.createdBy : null}, ${run.state ?? 'planning'}, ${run.filesPerArea}, ${run.withCovered}, ${run.withTests}, ${run.withUnused}, ${run.withSources ?? false}, ${run.repositoryIds === null ? null : uuidArray(run.repositoryIds)}::uuid[], nullif((${{ v: run.leftOut ?? null }}::jsonb) -> 'v', 'null'::jsonb), ${run.budgetUsd}, ${run.modelWord ?? null}, ${run.mayBeWeaker ?? false}, ${run.createdBy}, ${run.createdAt}, ${run.createdAt})
    on conflict (org_id, project_id) where ended_at is null do nothing
    returning id`
  return rows.length > 0
}

/** Writes what of a run changes while it goes on; the version of its tree is counted where the tree changes (tree-store.ts). */
export async function writeRun(tx: OrgTx, run: RunRow, at: Date): Promise<void> {
  await tx.named('specs.recovery.run_update')`
    update recovery_runs set state = ${run.state}, pause = ${run.pause}, error = ${run.error}, budget_usd = ${run.budgetUsd}, area_max_usd = ${run.areaMaxUsd}, spent_usd = ${run.spentUsd}, started_by = ${run.startedBy}, failures = ${run.failures}, ready_told_at = ${run.readyToldAt}, budget_told_usd = ${run.budgetToldUsd},
      day_told = ${run.dayTold}, model_word = ${run.modelWord}, models = nullif((${{ v: run.models }}::jsonb) -> 'v', 'null'::jsonb), away = (${{ v: run.away }}::jsonb) -> 'v', may_be_weaker = ${run.mayBeWeaker}, read_at = ${run.readAt}, started_at = ${run.startedAt}, ended_at = ${run.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${run.id}`
}

/** What the plan found in each repository, whether there is any code at all, and when. */
export async function writePlanned(tx: OrgTx, runId: string, repositories: readonly RecoveryRepository[], at: Date, isNew = false): Promise<void> {
  await tx.named('specs.recovery.planned')`
    update recovery_runs set is_new = ${isNew}, repositories = (${{ v: repositories }}::jsonb) -> 'v', planned_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId}`
}

/** DGN-1: what the run knows of the system; null: a run without a map. */
export async function readRunMap(tx: OrgTx, runId: string): Promise<RunMap | null> {
  const [row] = await tx.named('specs.recovery.map')<{ map: RunMap | null }>`select map from recovery_runs where org_id = ${tx.orgId} and id = ${runId}`
  return row?.map ?? null
}

/** All of a run's map but its parts, which are many. */
export type RunMapHead = Omit<RunMap, 'parts' | 'said'> & { found: number }
const HEAD = (tx: OrgTx) => tx.fragment`(map - 'parts' - 'said') || jsonb_build_object('found', jsonb_array_length(map -> 'parts')) as map`

export async function readRunMapHead(tx: OrgTx, runId: string): Promise<RunMapHead | null> {
  const [row] = await tx.named('specs.recovery.map_head')<{ map: RunMapHead }>`select ${HEAD(tx)} from recovery_runs where org_id = ${tx.orgId} and id = ${runId} and map is not null`
  return row?.map ?? null
}

/** The last run that drew the map of this project, and whether a run made one of these overviews. */
export async function readDrawnMap(tx: OrgTx, projectId: string, overviews: readonly string[]): Promise<{ id: string; map: RunMapHead; madeMap: boolean } | null> {
  const [row] = await tx.named('specs.recovery.map_drawn')<{ id: string; map: RunMapHead; madeMap: boolean }>`
    select id, ${HEAD(tx)}, exists (
      select 1 from recovery_runs m where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.map -> 'drawn' ->> 'isNew' = 'true' and (m.map -> 'drawn' -> 'document' ->> 'id')::uuid = any(${uuidArray(overviews)}::uuid[])) as "madeMap"
    from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} and map ->> 'state' = 'drawn' order by map -> 'drawn' ->> 'at' desc, id desc limit 1`
  return row ?? null
}

/** `writeRun` leaves it as it is. Whoever writes it holds the run's row. */
export async function writeRunMap(tx: OrgTx, runId: string, map: RunMap, at: Date): Promise<void> {
  await tx.named('specs.recovery.map_write')`update recovery_runs set map = (${{ v: map }}::jsonb) -> 'v', updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId}`
}

export async function readRepositories(tx: OrgTx, runId: string): Promise<RecoveryRepository[]> {
  const [row] = await tx.named('specs.recovery.repositories')<{ repositories: RecoveryRepository[] }>`
    select repositories from recovery_runs where org_id = ${tx.orgId} and id = ${runId}`
  return row?.repositories ?? []
}

const AREA = (tx: OrgTx) => tx.fragment`
  id, position, repository_id as "repositoryId", repository_name as "repositoryName", name, paths, files, state, reason, commit_sha as "commitSha", cost_usd::float8 as "costUsd", max_cost_usd::float8 as "maxCostUsd", tries,
  last_error as "lastError", documents, questions, changed_files as "changedFiles", words,
  case when page is not null then jsonb_build_object('kind', page, 'key', page_key, 'name', page_name) end as page, suggested, started_at as "startedAt", finished_at as "finishedAt", version, branch`

/** Areas in the order of the run, from the position after `after`; `codeOnly`: without the pages of the design (DGN-2). */
export async function readAreas(tx: OrgTx, runId: string, opts: { state?: RecoveryAreaState; repositoryId?: string; after?: number; limit?: number; codeOnly?: boolean } = {}): Promise<AreaRow[]> {
  return tx.named('specs.recovery.areas')<AreaRow>`
    select ${AREA(tx)} from recovery_areas
    where org_id = ${tx.orgId} and run_id = ${runId} and position > ${opts.after ?? 0}
      and (${opts.state ?? null}::text is null or state = ${opts.state ?? null}) and (${opts.repositoryId ?? null}::uuid is null or repository_id = ${opts.repositoryId ?? null}::uuid)
      and (page is null or not ${opts.codeOnly ?? false})
    order by position, id limit ${opts.limit ?? null}`
}

export async function readArea(tx: OrgTx, runId: string, areaId: string): Promise<AreaRow | null> {
  const [area] = await tx.named('specs.recovery.area')<AreaRow>`
    select ${AREA(tx)} from recovery_areas where org_id = ${tx.orgId} and run_id = ${runId} and id = ${areaId.toLowerCase()}`
  return area ?? null
}

/** The areas' order and states, without what they hold. */
export async function readOrder(tx: OrgTx, runId: string): Promise<Array<Pick<AreaRow, 'id' | 'position' | 'state'>>> {
  return tx.named('specs.recovery.order')<Pick<AreaRow, 'id' | 'position' | 'state'>>`
    select id, position, state from recovery_areas where org_id = ${tx.orgId} and run_id = ${runId} order by position, id`
}

export async function writeOrder(tx: OrgTx, runId: string, ids: readonly string[]): Promise<void> {
  await tx.named('specs.recovery.order_write')`
    update recovery_areas a set position = o.n::int from unnest(${uuidArray(ids)}::uuid[]) with ordinality as o(id, n)
    where a.org_id = ${tx.orgId} and a.run_id = ${runId} and a.id = o.id and a.position <> o.n`
}

export type NewArea = Pick<AreaRow, 'id' | 'position' | 'repositoryId' | 'repositoryName' | 'name' | 'paths' | 'files' | 'state' | 'reason' | 'commitSha'> & Partial<Pick<AreaRow, 'words' | 'branch' | 'page' | 'lastError'>>

/** Areas in one statement: a chunk with the many file names of flat folders stays a few megabytes. */
const AREAS_AT_ONCE = 200

export async function insertAreas(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, areas: readonly NewArea[], at: Date): Promise<void> {
  for (let i = 0; i < areas.length; i += AREAS_AT_ONCE) {
    await tx.named('specs.recovery.areas_insert')`
      insert into recovery_areas (id, org_id, project_id, run_id, position, repository_id, repository_name, name, paths, files, state, reason, last_error, commit_sha, words, branch, page, page_key, page_name, created_at, updated_at)
      select w.id, ${tx.orgId}, ${run.projectId}, ${run.id}, w.position, r.id, w."repositoryName", w.name, w.paths, w.files, w.state, w.reason, w."lastError", w."commitSha", coalesce(w.words, '{}'), nullif(w.branch, 'null'::jsonb), w.page ->> 'kind', w.page ->> 'key', w.page ->> 'name', ${at}, ${at}
      from jsonb_to_recordset((${{ v: areas.slice(i, i + AREAS_AT_ONCE) }}::jsonb) -> 'v')
        as w(id uuid, position int, "repositoryId" uuid, "repositoryName" text, name text, paths jsonb, files int, state text, reason text, "lastError" text, "commitSha" text, words text[], branch jsonb, page jsonb)
      -- a repository that was disconnected while its files were read has no row any more
      left join spec_project_repositories r on r.org_id = ${tx.orgId} and r.id = w."repositoryId"`
  }
}

/** Writes an area as another version of it. */
export async function writeArea(tx: OrgTx, area: AreaRow, at: Date): Promise<void> {
  await tx.named('specs.recovery.area_update')`
    update recovery_areas set name = ${area.name}, paths = (${{ v: area.paths }}::jsonb) -> 'v', files = ${area.files}, state = ${area.state}, reason = ${area.reason}, commit_sha = ${area.commitSha},
      cost_usd = ${area.costUsd}, max_cost_usd = ${area.maxCostUsd}, tries = ${area.tries}, last_error = ${area.lastError}, documents = ${area.documents}, questions = ${area.questions}, suggested = ${area.suggested}, words = ${textArray(area.words)}::text[], started_at = ${area.startedAt}, finished_at = ${area.finishedAt},
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${area.id}`
}

export async function deleteArea(tx: OrgTx, areaId: string): Promise<void> {
  await tx.named('specs.recovery.area_delete')`delete from recovery_areas where org_id = ${tx.orgId} and id = ${areaId}`
}

/** All areas of a run that has not started. */
/** How many files of each area changed since the run read them. */
export async function writeChangedFiles(tx: OrgTx, counts: ReadonlyArray<{ id: string; files: number }>): Promise<void> {
  if (counts.length === 0) return
  await tx.named('specs.recovery.changed_files')`
    update recovery_areas a set changed_files = w.files from jsonb_to_recordset((${{ v: counts }}::jsonb) -> 'v') as w(id uuid, files int) where a.org_id = ${tx.orgId} and a.id = w.id`
}

/** The areas of these runs by state, with their files; `pages`: and how many pages of the design there are (DGN-2). */
export async function countAreas(tx: OrgTx, runIds: readonly string[]): Promise<Array<{ runId: string; state: RecoveryAreaState; areas: number; files: number; pages: number }>> {
  if (runIds.length === 0) return []
  return tx.named('specs.recovery.counts')<{ runId: string; state: RecoveryAreaState; areas: number; files: number; pages: number }>`
    select run_id as "runId", state, count(*) filter (where page is null)::int as areas, sum(files)::int as files, count(page)::int as pages
    from recovery_areas where org_id = ${tx.orgId} and run_id = any(${uuidArray(runIds)}::uuid[]) group by run_id, state`
}

/**
 * DGN-3: how many rows for the designs of features are still to be made (feature-designs.ts), by run: one for each area that is still to be written, and for each
 * that proposed features and no design. An area whose features are there already may turn out to need none.
 */
export async function countDesignsToCome(tx: OrgTx, runIds: readonly string[]): Promise<Map<string, number>> {
  if (runIds.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.designs_to_come')<{ runId: string; n: number }>`
    select a.run_id as "runId", count(*)::int as n from recovery_areas a
    where a.org_id = ${tx.orgId} and a.run_id = any(${uuidArray(runIds)}::uuid[]) and a.page is null
      and (a.state in ('waiting', 'running') or (a.state in ('done', 'failed')
        and exists (select 1 from recovery_documents d where d.org_id = a.org_id and d.area_id = a.id and d.kind = 'feature')
        and not exists (select 1 from recovery_documents d where d.org_id = a.org_id and d.area_id = a.id and d.kind = 'system_design')))
      and not exists (select 1 from recovery_areas p where p.org_id = a.org_id and p.run_id = a.run_id and p.page_key = 'designs:' || a.id)
      and (a.branch is null or exists (select 1 from unnest(array(select x::uuid from jsonb_array_elements_text(a.branch -> 'features') x)) b (id) join recovery_features f on f.org_id = a.org_id and f.id = b.id where not f.later))
    group by a.run_id`
  return new Map(rows.map((r) => [r.runId, r.n]))
}

/** What the areas of a run asked in all, and a mark that is another whenever one of them changed: also when a push after the run is counted, which gives an area no new version. */
export async function sumAreas(tx: OrgTx, runId: string): Promise<{ questions: number; mark: string }> {
  const [row] = await tx.named('specs.recovery.sums')<{ questions: number; mark: string }>`
    select coalesce(sum(questions), 0)::int as questions, concat_ws('.', count(*), sum(version), sum(hashtextextended(concat(id, ':', changed_files), 0))) as mark
    from recovery_areas where org_id = ${tx.orgId} and run_id = ${runId}`
  return row!
}

/** What the areas that ended cost, for the estimate: done, or failed after its tries. */
export async function readCosts(tx: OrgTx, runId: string): Promise<Array<{ files: number; costUsd: number }>> {
  return tx.named('specs.recovery.costs')<{ files: number; costUsd: number }>`
    select files, cost_usd::float8 as "costUsd" from recovery_areas where org_id = ${tx.orgId} and run_id = ${runId} and state in ('done', 'failed') and files > 0`
}

/** DGN-2: what the pages that ended cost, each, with the word of the models that wrote it last (TIM-3). */
export async function readPageCosts(tx: OrgTx, runId: string): Promise<Array<{ usd: number; word: ModelWord | null }>> {
  return tx.named('specs.recovery.page_costs')<{ usd: number; word: ModelWord | null }>`
    select a.cost_usd::float8 as usd, (select j.model ->> 'word' from recovery_jobs j where j.org_id = a.org_id and j.area_id = a.id order by j.started_at desc limit 1) as word
    from recovery_areas a where a.org_id = ${tx.orgId} and a.run_id = ${runId} and a.state in ('done', 'failed') and a.page is not null`
}
