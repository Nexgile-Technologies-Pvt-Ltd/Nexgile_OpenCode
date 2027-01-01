/**
 * What leaves a list of demands as a file (SCP-1): all of its demands with their answers as CSV, and a copy of the
 * customer's Excel file with the answers in its own columns (`workbook.ts`).
 *
 * The CSV is UTF-8 with a byte order mark, a header row and CRLF line ends, as the other exports. Each cell goes through
 * `csvCell`, so none can start a formula, whatever the source or an answer begins with. A file's name is there only for
 * who may open it. The Excel file is read with the person's own right to open it, in the version the list was made from; one
 * that stays in its document system (SRC-11) is read there, while it is still that version.
 * Nothing is stored; each export is an audit entry.
 *
 * SCP-7: for a regulation the CSV has the title of each control and the state Nexgile worked out, in the project that asks.
 * What an auditor gets is another file, made from a frozen release (`../controls/auditor-export.ts`).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, DEMAND_WORKBOOK_MEDIA_TYPE, type ClauseDelivery, type Demand, type DemandState, type DemandWorkbook, type FillDemandWorkbookBody } from '@nexgile/platform-client'
import { csvFile, csvName, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { versionObject } from '../../knowledge/files.ts'
import { OriginalAway, readOriginal, type Originals } from '../../knowledge/originals.ts'
import { ANSWER_MS } from '../../knowledge/pictures/bytes.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { loadControls } from '../controls/chain.ts'
import { findOrgKnowledgeProject } from '../org-knowledge-project.ts'
import type { SpecsChangeActor } from '../store.ts'
import { englishWords, type Words } from '../work-items/export-csv.ts'
import { requirementName } from './links.ts'
import { DemandsRefused } from './source.ts'
import { allDemands, requireList, type ListRow } from './store.ts'
import { describeWorkbook, fillWorkbook } from './workbook.ts'

export const DEMAND_EXPORT_COLUMNS = ['number', 'demand', 'kind', 'state', 'answer', 'reason', 'requirements', 'owner', 'due', 'chapter', 'file', 'row'] as const
/** After them for a contract (SCP-2). */
export const CLAUSE_EXPORT_COLUMNS = ['deliverable', 'delivery', 'accepted', 'proof', 'acceptance', 'penalty'] as const
type ExportColumn = (typeof DEMAND_EXPORT_COLUMNS)[number] | (typeof CLAUSE_EXPORT_COLUMNS)[number] | 'title'
/** The words of a control's state, by its demand (SCP-7). */
export type ControlWords = (demand: Demand) => string | null

export const DEMAND_STATE_KEYS: Readonly<Record<DemandState, string>> = {
  open: 'specs.demands.state.open',
  met: 'specs.demands.state.met',
  partly_met: 'specs.demands.state.partlyMet',
  refused: 'specs.demands.state.refused',
  not_a_demand: 'specs.demands.state.notADemand',
}
const DELIVERY_KEYS: Readonly<Record<ClauseDelivery, string>> = {
  not_started: 'specs.demands.delivery.notStarted',
  in_work: 'specs.demands.delivery.inWork',
  done: 'specs.demands.delivery.done',
  accepted: 'specs.demands.delivery.accepted',
}

/** The requirements that answer a demand now, as a customer reads them. */
const answeredBy = (d: Demand): string[] => d.requirements.filter((r) => r.status === 'accepted' && !r.isGone).map(requirementName)

/** One cell's value; null for an empty cell. */
export function demandExportValue(column: ExportColumn, d: Demand, files: ReadonlyMap<string, { name: string }>, words: Words = englishWords): string | null {
  switch (column) {
    case 'number':
      return d.number === null ? null : csvName(d.number)
    case 'title':
      return d.title
    case 'demand':
      return d.text
    case 'kind':
      return words(`specs.demands.kind.${d.kind}`)
    case 'state':
      return words(DEMAND_STATE_KEYS[d.state])
    case 'answer':
      return d.answer || null
    case 'reason':
      return d.reason || null
    case 'requirements':
      return answeredBy(d).join('\n') || null
    case 'owner':
      return d.ownerName
    case 'due':
      return d.dueOn
    case 'chapter':
      return d.headingPath.join(' > ') || null
    case 'file':
      return (d.fileId && files.get(d.fileId)?.name) || null
    case 'row':
      return d.row === null ? null : String(d.row)
    case 'deliverable':
      return d.clause?.deliverable ?? null
    case 'delivery':
      // a clause that names nothing to deliver has work only when somebody answers it
      return d.clause && (d.clause.deliverable !== null || d.clause.work.total > 0 || d.clause.accepted) ? words(DELIVERY_KEYS[d.clause.delivery]) : null
    case 'accepted':
      return d.clause?.accepted?.on ?? null
    case 'proof':
      return d.clause?.accepted?.proof ?? null
    case 'acceptance':
      return d.clause?.acceptance ?? null
    case 'penalty':
      return typeof d.clause?.hasPenalty === 'boolean' ? words(d.clause.hasPenalty ? 'specs.demands.penalty.yes' : 'specs.demands.penalty.no') : null
  }
}

/** `controlWords`: the demands are the controls of a regulation. */
export function demandsCsv(demands: readonly Demand[], files: ReadonlyMap<string, { name: string }>, { isContract = false, controlWords = null, words = englishWords, separator }: { isContract?: boolean; controlWords?: ControlWords | null; words?: Words; separator?: CsvSeparator | undefined } = {}): string {
  const [number, ...rest] = DEMAND_EXPORT_COLUMNS
  const columns: ExportColumn[] = [number, ...(controlWords ? ['title' as const] : []), ...rest, ...(isContract ? CLAUSE_EXPORT_COLUMNS : [])]
  const header = columns.map((c) => words(`specs.demands.export.columns.${c}`))
  const rows = demands.map((d) => columns.map((c) => (c === 'state' && controlWords ? controlWords(d) : demandExportValue(c, d, files, words))))
  return csvFile([header, ...rows], separator)
}

async function recordExport(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor, list: ListRow, format: 'csv' | 'xlsx', demands: number): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: list.projectId,
    objectType: 'demand_list',
    objectId: list.id,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demand_list.exported',
    data: { project_id: list.projectId, format, demands },
  })
}

/**
 * What the state column says for the controls of a list in a project. The organisation's own answer to its list (the
 * project is the one its knowledge files have) says only whether a control is relevant: it has no requirements there.
 */
async function wordsOfControls(tx: OrgTx, list: ListRow, projectId: string, today: string, words: Words = englishWords): Promise<ControlWords> {
  if ((await findOrgKnowledgeProject(tx))?.id === projectId) return (d) => (d.kind === 'information' ? null : words(d.state === 'not_a_demand' ? 'specs.controls.answer.notRelevant' : 'specs.controls.answer.relevant'))
  const controls = (await loadControls(tx, { listId: list.id, projectIds: [projectId] }, today)).get(projectId)!
  return (d) => {
    const control = controls.get(d.id)
    return control ? words(`specs.controls.state.${control.state}`) : null
  }
}

/** Every listed demand of a list as CSV, in the order of the source. `controlsDay`: today, while the states of controls are worked out. */
export async function exportCsv(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor, projectId: string, listId: string, controlsDay: string | null, separator?: CsvSeparator): Promise<{ csv: string; fileName: string }> {
  const list = await requireList(tx, projectId, listId)
  const demands = await allDemands(tx, list)
  const files = await readableKnowledgeFiles(tx, actor.userId, demands.flatMap((d) => d.fileId ?? []), { countingIn: projectId })
  await recordExport(tx, ctx, actor, list, 'csv', demands.length)
  const controlWords = list.kind === 'regulation' && controlsDay !== null ? await wordsOfControls(tx, list, projectId, controlsDay) : null
  return { csv: demandsCsv(demands, files, { isContract: list.kind === 'contract', controlWords, separator }), fileName: `${list.name}.csv` }
}

export interface WorkbookEnv {
  db: Db
  objects: Pick<ObjectsService, 'read'>
  originals: Pick<Originals, 'read'>
  withOrg: <T>(fn: (tx: OrgTx) => Promise<T>) => Promise<T>
}

interface CustomerFile {
  list: ListRow
  demands: Demand[]
  bytes: Uint8Array
  name: string
  version: number
}

/** A demand's row in this version of the file; one that only an older version has got none. */
const rowIn = (d: Demand, version: number): number | null => (d.fileVersion === version ? d.row : null)

/** The Excel file a list was made from, in the version that was read, with the list's demands of it. */
async function customerFile(env: WorkbookEnv, orgId: string, userId: string, projectId: string, listId: string, fileId: string): Promise<CustomerFile> {
  const { list, demands, object, version } = await env.withOrg(async (tx) => {
    const list = await requireList(tx, projectId, listId)
    const demands = (await allDemands(tx, list)).filter((d) => d.fileId === fileId)
    const version = Math.max(...demands.map((d) => d.fileVersion ?? 0))
    if (!(await readableKnowledgeFiles(tx, userId, [fileId], { countingIn: projectId, whenUnchecked: 'refuse' })).has(fileId)) throw new DemandsRefused('not_found')
    if (version < 1) throw new DemandsRefused(list.fileIds.includes(fileId) ? 'none_taken' : 'not_found')
    const object = await versionObject(tx, fileId, version, { atSource: true })
    if (object.contentType !== DEMAND_WORKBOOK_MEDIA_TYPE) throw new DemandsRefused('not_excel')
    if (object.sizeBytes > DEMAND_LIMITS.workbookBytes) throw new DemandsRefused('too_large', { max: DEMAND_LIMITS.workbookBytes })
    return { list, demands, object, version }
  })
  const limits = { maxBytes: DEMAND_LIMITS.workbookBytes, size: object.sizeBytes, timeoutMs: ANSWER_MS }
  const bytes = await readOriginal(env, env.db, { orgId, fileId, version, objectId: object.objectId }, limits).catch((err: unknown) => {
    throw err instanceof OriginalAway ? new DemandsRefused(err.problem === 'changed' ? 'changed' : 'source_away') : err
  })
  return { list, demands, version, name: object.name, bytes }
}

/** What an answer is called in the file when the file says nothing about it: what is open or no demand is left empty. */
const wordsFor = (words: Words): Record<DemandState, string> => ({ open: '', met: words(DEMAND_STATE_KEYS.met), partly_met: words(DEMAND_STATE_KEYS.partly_met), refused: words(DEMAND_STATE_KEYS.refused), not_a_demand: '' })

export async function readWorkbookOf(env: WorkbookEnv, at: { orgId: string; projectId: string; listId: string }, userId: string, fileId: string): Promise<DemandWorkbook> {
  const { bytes, demands, version } = await customerFile(env, at.orgId, userId, at.projectId, at.listId, fileId)
  return { fileId, ...describeWorkbook(bytes, demands.map((d) => ({ headingPath: d.headingPath, row: rowIn(d, version) })), wordsFor(englishWords)) }
}

export async function fillCustomerFile(
  env: WorkbookEnv,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor,
  at: { orgId: string; projectId: string; listId: string },
  body: FillDemandWorkbookBody,
): Promise<{ bytes: Uint8Array; fileName: string }> {
  const { bytes, demands, list, name, version } = await customerFile(env, at.orgId, actor.userId, at.projectId, at.listId, body.fileId)
  const result = fillWorkbook(
    bytes,
    demands.map((d) => ({ headingPath: d.headingPath, row: rowIn(d, version), state: d.state, answer: d.answer, requirement: answeredBy(d).join('\n'), reason: d.reason })),
    body,
  )
  await env.withOrg((tx) => recordExport(tx, ctx, actor, list, 'xlsx', result.filled))
  return { bytes: result.bytes, fileName: name }
}
