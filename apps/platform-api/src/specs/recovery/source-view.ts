/**
 * SOU-1: the page of a run says what was read of what people wrote, what was not and why ("What I read"), and what is only on paper
 * (docs/specs/recovery-runs.md#what-a-run-reads).
 *
 * Whoever may read the run sees the files that they may open themselves, by name. What they may not open is a number: how many files
 * that are, how many of them the run read, and how many promises rest on them. Of a file that they may open and the run did not read,
 * they are told why, also when it is the rights of the person that the run works for.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_ENDED, RECOVERY_LIMITS, type RecoveryNotRead, type RecoverySourceFile, type RecoverySources, type RecoverySourceTickets } from '@nexgile/platform-client'
import type { ToldSource } from '@nexgile/spec-model/source-trust'
import { knowledgeReadScopes, readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { modelOfJobs } from '../../knowledge/labels/model.ts'
import { ofProject } from '../../knowledge/shared/rule.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { trackersOf, type TrackerRow } from '../../trackers/store.ts'
import { filesLeftOut } from './left-out.ts'
import { filesOfTheTree } from './reading-store.ts'
import { stateOfFile, type FileState } from './source-state.ts'
import { readPromises, readsOfRun, type FileRead } from './source-store.ts'
import { factsOf, filesOf, readableOf, type RunFile } from './sources.ts'
import { readAreas, type RunRow } from './store.ts'

const L = RECOVERY_LIMITS

const countsOf = (told: ToldSource): RecoverySourceFile['counts'] => (told.draft ? 'draft' : (told.level ?? 'working'))

/** Why a file says nothing about now; null: it does. */
function asideOf(told: ToldSource): RecoveryNotRead | null {
  if (told.withdrawn) return 'withdrawn'
  if (told.replaced) return 'replaced'
  return told.holds === 'ended' || told.holds === 'not_yet' ? told.holds : null
}

/** Which of the files the person that the run works for may open, and which of these go to the model. */
interface Theirs {
  open: ReadonlySet<string>
  given: ReadonlySet<string>
}

async function theirsOf(tx: OrgTx, run: Pick<RunRow, 'projectId' | 'startedBy' | 'createdBy'>, files: readonly string[]): Promise<Theirs | null> {
  // before somebody starts it, it is that of whoever planned it
  const userId = run.startedBy ?? run.createdBy
  if (!userId) return null
  const ids = () => readableOf(tx, { userId, projectId: run.projectId }, files)
  return { open: await tx.readForModel(null, ids), given: await tx.readForModel(await modelOfJobs(tx), ids) }
}

function whyNot(file: RunFile, theirs: Theirs | null, out: ReadonlySet<string>, ended: boolean): RecoveryNotRead {
  if (out.has(file.id)) return 'left_out'
  if (theirs && !theirs.open.has(file.id)) return 'not_theirs'
  if (theirs && !theirs.given.has(file.id)) return 'kept'
  // nobody has to do anything about one that does not count any more
  const aside = asideOf(file.told)
  if (aside) return aside
  if (file.status === 'failed' || file.status === 'refused') return 'unreadable'
  if (file.status !== 'ready') return file.status === 'held' ? 'held' : 'in_work'
  return ended ? 'not_opened' : 'waiting'
}

const NOT_READ: FileState = { state: 'not_read', chapters: null, unread: [] }
const READ: FileState = { state: 'read', chapters: null, unread: [] }

/** All files of the project, whoever may open them. A page of a private area is in no project, and is not counted. */
async function allFiles(tx: OrgTx, projectId: string): Promise<Set<string>> {
  return tx.readFilesAs('platform', async () =>
    new Set((await tx.named('specs.recovery.sources.all')<{ id: string }>`select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.status <> 'deleted' and ${ofProject(tx, projectId)}`).map((r) => r.id)),
  )
}

/** The tickets of each tracker, and how many of them were read in full. */
export async function ticketsRead(tx: OrgTx, trackers: readonly TrackerRow[], read: ReadonlyArray<{ trackerId: string }>): Promise<RecoverySourceTickets[]> {
  if (trackers.length === 0) return []
  const counts = await tx.named('specs.recovery.sources.ticket_counts')<{ id: string; n: number }>`
    select tracker_id as id, count(*)::int as n from tracker_items where org_id = ${tx.orgId} and tracker_id = any(${`{${trackers.map((t) => t.id).join()}}`}::uuid[]) and state = 'here' group by tracker_id`
  return trackers.map((t) => ({ id: t.id, kind: t.kind, key: t.key, name: t.name, tickets: counts.find((c) => c.id === t.id)?.n ?? 0, read: read.filter((r) => r.trackerId === t.id).length }))
}

const ORDER = { read: 0, partly: 1, not_read: 2 } as const

/** What a run of `withSources` reads, for `viewerId`. */
export async function sourcesOfRun(tx: OrgTx, run: RunRow, viewerId: string): Promise<RecoverySources> {
  const { projectId } = run
  const reads = await readsOfRun(tx, run.id)
  // the tree was made of all that people wrote: a file is read by then, also when no page needed it once more
  const forTree = await filesOfTheTree(tx, run.id)
  const readIds = new Set([...forTree, ...reads.files.map((r) => r.fileId)])
  const scopes = await knowledgeReadScopes(tx, viewerId, projectId)
  const mine = scopes.org || scopes.projectId ? await filesOf(tx, { userId: viewerId, projectId }, { withUnread: true }) : []
  const all = await allFiles(tx, projectId)
  const closed = [...all].filter((id) => !mine.some((f) => f.id === id))

  const read = mine.filter((f) => readIds.has(f.id))
  // SRC-6.3: a file whose source could not say just now who may open it is not named either
  const shown = [...read, ...mine.filter((f) => !readIds.has(f.id))].slice(0, L.sourceFiles)
  const open = await readableKnowledgeFiles(tx, viewerId, shown.map((f) => f.id), { inProject: projectId, whenUnchecked: 'leave_out' })
  const named = shown.filter((f) => open.has(f.id))
  const { facts, states } = await tx.readFilesAs({ userId: viewerId }, async () => ({ facts: await factsOf(tx, named), states: await statesOf(tx, named, reads.files, forTree) }))
  const left = named.filter((f) => states.get(f.id)!.state === 'not_read')
  const theirs = left.length > 0 ? await theirsOf(tx, run, left.map((f) => f.id)) : null
  const out = new Set(left.length > 0 ? await filesLeftOut(tx, run) : [])
  const ended = RECOVERY_ENDED.includes(run.state)
  const files = named.map((f): RecoverySourceFile => {
    const { state, chapters } = states.get(f.id)!
    const { pages, seconds } = facts.get(f.id)!
    return { id: f.id, name: f.name, kind: f.kind, day: f.day, dated: f.written, pages, seconds, counts: countsOf(f.told), state, why: state === 'not_read' ? whyNot(f, theirs, out, ended) : null, chapters: state === 'partly' ? chapters : null }
  })
  files.sort((a, b) => ORDER[a.state] - ORDER[b.state])

  const trackers = await trackersOf(tx, projectId)
  return {
    written: run.isNew ? await writtenOf(tx, run.id) : [],
    files,
    moreFiles: mine.length - shown.length,
    closed: { files: closed.length + shown.length - named.length, read: closed.filter((id) => readIds.has(id)).length },
    tickets: await ticketsRead(tx, trackers, reads.tickets),
    ...(await onPaper(tx, run, viewerId, trackers)),
  }
}

/** What of the project itself the tree was made of, as it was written down when the run was planned. */
async function writtenOf(tx: OrgTx, runId: string): Promise<RecoverySources['written']> {
  return tx.named('specs.recovery.sources.written')<RecoverySources['written'][number]>`
    select r ->> 'kind' as kind, r ->> 'name' as name from recovery_runs cross join lateral jsonb_array_elements(tree -> 'read') with ordinality as x(r, n)
    where org_id = ${tx.orgId} and id = ${runId} and r ->> 'kind' in ('page', 'description', 'answers') order by n`
}

async function statesOf(tx: OrgTx, files: readonly RunFile[], reads: readonly FileRead[], forTree: ReadonlySet<string>): Promise<Map<string, FileState>> {
  const out = new Map<string, FileState>()
  for (const f of files) out.set(f.id, forTree.has(f.id) ? READ : reads.some((r) => r.fileId === f.id) ? await stateOfFile(tx, f.id, reads) : NOT_READ)
  return out
}

async function onPaper(tx: OrgTx, run: RunRow, viewerId: string, trackers: readonly TrackerRow[]): Promise<Pick<RecoverySources, 'onPaper' | 'moreOnPaper' | 'closedOnPaper'>> {
  const promises = await readPromises(tx, run.id, { open: true })
  if (promises.length === 0) return { onPaper: [], moreOnPaper: 0, closedOnPaper: 0 }
  const files = await readableKnowledgeFiles(tx, viewerId, promises.flatMap((p) => (p.fileId ? [p.fileId] : [])), { countingIn: run.projectId, whenUnchecked: 'leave_out' })
  const open = promises.filter((p) => p.fileId === null || files.has(p.fileId))
  const areas = new Map((await readAreas(tx, run.id, {})).map((a) => [a.id, a.name]))
  return {
    onPaper: open.slice(0, L.onPaper).map((p) => {
      const tracker = trackers.find((t) => t.id === p.trackerId)
      return {
        id: p.id,
        says: p.says,
        quote: p.quote,
        file: p.fileId ? { id: p.fileId, name: files.get(p.fileId)!.name, version: p.fileVersion, headings: p.headingPath } : null,
        ticket: p.ticketKey ? { key: p.ticketKey, comment: p.comment, url: tracker ? ticketAddress(tracker.address, p.ticketKey) : null } : null,
        area: (p.areaId && areas.get(p.areaId)) ?? null,
      }
    }),
    moreOnPaper: Math.max(0, open.length - L.onPaper),
    closedOnPaper: promises.length - open.length,
  }
}
