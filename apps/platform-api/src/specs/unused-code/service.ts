/**
 * DBR-8 (#1019): code that is probably never used (docs/specs/unused-code.md): looking at a repository, importing what production
 * called, putting code back, and what a run leaves out for it. The routes decide who may.
 */
import type { OrgTx } from '@nexgile/db'
import {
  UNUSED_CODE_LIMITS,
  type CheckedUsageList,
  type CheckUsageListBody,
  type ImportUsageListBody,
  type KeepUnusedCodeBody,
  type UnusedCode,
  type UnusedCodeItem,
  type UnusedCodeLooked,
  type UnusedCodeView,
  type UsageList,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import type { ConnectedCode } from '../code-uses/machine.ts'
import type { SpecsChangeActor } from '../store.ts'
import { askUnused, type LookDeps } from './ask.ts'
import { classify, filesLeftOut, keptId, type Classified, type ListSaid } from './classify.ts'
import { readTable } from '../table-text/thread.ts'
import { entriesOf, UsageListRefused, type ReadUsageFile } from './list-file.ts'
import { deleteList, insertList, keptOf, listJson, listsOf, lockProject, lookOf, putBack, sayOfLooks, takeBack, thingsOf, writeLook, type KeptRow, type ListRow, type LookRow } from './store.ts'

/** The kill switch: nobody looks, imports or puts back, and nothing is left out of a run; what is stored stays. */
export const UNUSED_CODE_FLAG = 'specs.unused_code'

const L = UNUSED_CODE_LIMITS
const DAY_MS = 24 * 3_600_000

export interface UnusedCodeEnv {
  events: SpecsEventContext
  now: () => number
  onLimit?: (limit: string) => void
}

// ── what is known of a repository ────────────────────────────────────────────

export interface KnownCode {
  look: LookRow
  lists: ListRow[]
  kept: KeptRow[]
  all: Classified[]
}

/** What the last look at a repository, the lists and the people say of its code; null when nobody looked yet. */
export async function knownCode(tx: OrgTx, projectId: string, connectionId: string): Promise<KnownCode | null> {
  const look = await lookOf(tx, projectId, connectionId)
  if (!look) return null
  const lists = await listsOf(tx, projectId)
  const kept = await keptOf(tx, projectId, connectionId)
  const said = lists.flatMap((l): ListSaid[] => (look.said[l.id] ? [{ name: l.name, from: l.from, to: l.to, calls: look.said[l.id]!.calls }] : []))
  return { look, lists, kept, all: classify(thingsOf(look), said, new Set(kept.map(keptId))) }
}

/** The files that a run over a repository's code leaves out, by path: everything in them is probably unused, and nobody put anything back. */
export async function unusedFiles(tx: OrgTx, projectId: string, connectionId: string): Promise<string[]> {
  const known = await knownCode(tx, projectId, connectionId)
  return known ? filesLeftOut(known.all).map((f) => f.file).sort() : []
}

const viewOf = (of: Classified): UnusedCodeView => (of.isKept ? 'kept' : of.class)
const byPlace = (a: Classified, b: Classified) => (a.thing.file < b.thing.file ? -1 : a.thing.file > b.thing.file ? 1 : a.thing.line - b.thing.line)

export interface PageQuery {
  view: UnusedCodeView
  search: string
  offset: number
}

export async function page(tx: OrgTx, projectId: string, repo: (ConnectedCode & { connectionId: string }) | null, query: PageQuery): Promise<Omit<UnusedCode, 'allowed'>> {
  const known = repo && (await knownCode(tx, projectId, repo.connectionId))
  const lists = known?.lists ?? (await listsOf(tx, projectId))
  const counts: UnusedCode['counts'] = { probably_unused: 0, candidate: 0, not_seen: 0, used: 0, kept: 0 }
  for (const of of known?.all ?? []) counts[viewOf(of)]++
  const left = filesLeftOut(known?.all ?? [])
  const words = query.search.toLowerCase().split(/\s+/).filter((word) => word !== '')
  const has = ({ thing }: Classified) => {
    const text = `${thing.in ?? ''}.${thing.name} ${thing.file}`.toLowerCase()
    return words.every((word) => text.includes(word))
  }
  const found = (known?.all ?? []).filter((of) => viewOf(of) === query.view && has(of)).sort(byPlace)
  const commit = known?.look.commit ?? null
  const url = (file: string, line: number) => codeUrl(repo!, file, line, commit)
  const put = new Map((known?.kept ?? []).map((k) => [keptId(k), k]))
  return {
    repository: repo && { id: repo.connectionId, fullName: repo.fullName },
    look: known && {
      commit,
      at: known.look.lookedAt.toISOString(),
      by: known.look.lookedBy ? { id: known.look.lookedBy, name: known.look.lookedByName } : null,
      files: known.look.files,
      cut: known.look.cut,
      named: known.look.named.map((n) => ({ ...n, url: url(n.file, n.line), at: n.at.file === null ? null : { file: n.at.file, line: n.at.line ?? 1, url: url(n.at.file, n.at.line ?? 1), ...(n.at.name ? { name: n.at.name } : {}) } })),
      namedTotal: known.look.namedTotal,
    },
    lists: lists.map((l) => listJson(l, known ? (known.look.said[l.id] ?? { matched: 0 }) : null)),
    counts,
    leftOut: { files: left.length, lines: left.reduce((n, f) => n + f.lines, 0) },
    short: (known?.all ?? []).some((of) => of.leftOut && of.notSeen!.short),
    items: found.slice(query.offset, query.offset + L.page).map((of): UnusedCodeItem => {
      const { thing } = of
      const kept = put.get(keptId(thing))
      return {
        name: thing.name,
        what: thing.what,
        in: thing.in,
        file: thing.file,
        line: thing.line,
        url: url(thing.file, thing.line),
        lines: thing.lines,
        why: of.why,
        by: thing.by,
        runs: thing.runs && { ...thing.runs, url: url(thing.runs.file, thing.runs.line) },
        class: of.class,
        seen: of.seen,
        notSeen: of.notSeen,
        leftOut: of.leftOut,
        kept: kept ? { by: kept.by, at: kept.at.toISOString() } : null,
      }
    }),
    total: found.length,
  }
}

/** Looks at a repository anew. No transaction is open while the agent's machine is asked. */
export async function look(deps: LookDeps & { now: () => number }, of: { orgId: string; projectId: string; userId: string }, repo: ConnectedCode & { connectionId: string }, opts: { timeoutMs?: number } = {}): Promise<UnusedCodeLooked> {
  const answer = await askUnused(deps, of, repo, opts)
  if (answer.state !== 'answered') return answer
  await deps.db.withOrg(
    of.orgId,
    async (tx) => {
      await lockProject(tx, of.projectId)
      // it may have been disconnected meanwhile
      const [there] = await tx.named('specs.unused_code.connected')`select 1 from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${of.projectId} and id = ${repo.connectionId} for key share`
      if (!there) throw new ApiError('not_found')
      await writeLook(tx, of.projectId, repo.connectionId, answer, { userId: of.userId, at: new Date(deps.now()) })
    },
    { userId: of.userId, name: 'specs.unused_code.look_write' },
  )
  return { state: 'answered', commit: answer.commit, found: answer.foundTotal }
}

// ── lists ────────────────────────────────────────────────────────────────────

const bytesOf = (body: { file: { content: string } }) => Buffer.from(body.file.content, 'base64')

/** The rows of the file; before a transaction, because a large one is read beside the event loop. */
export const readList = (body: { file: { content: string }; sheet?: string | undefined }): Promise<ReadUsageFile> => readTable('usageList', bytesOf(body), body.sheet)

/** What the file holds. Nothing is stored. */
export function checkList(read: ReadUsageFile): CheckedUsageList {
  const { entries, dropped } = entriesOf(read, read.kind, null)
  // those that were called most say best what the file is about
  const sample = [...entries].filter((e) => e.name !== '').sort((a, b) => b.calls - a.calls).slice(0, L.sample)
  return { format: read.format, sheets: read.sheets, sheet: read.sheet, kind: read.kind, entries: entries.length, seen: entries.filter((e) => e.calls > 0).length, dropped, sample, from: read.from, to: read.to }
}

type ImportBody = Omit<ImportUsageListBody, 'name'> & { name: string }

/** Refuses a period that ends before it begins, or in the future. */
export function checkPeriod(env: Pick<UnusedCodeEnv, 'now'>, body: Pick<ImportBody, 'from' | 'to'>): void {
  if (body.to < body.from) throw new UsageListRefused('period')
  // today where the day begins first: the person's day may be ahead of the server's
  if (body.to > new Date(env.now() + DAY_MS).toISOString().slice(0, 10)) throw new UsageListRefused('future')
}

export async function importList(tx: OrgTx, env: UnusedCodeEnv, actor: SpecsChangeActor, projectId: string, body: ImportBody, read: ReadUsageFile): Promise<UsageList> {
  const now = new Date(env.now())
  checkPeriod(env, body)
  if ((read.format === 'table') === (body.kind === 'coverage')) throw new UsageListRefused('other_kind')
  const { entries, dropped } = entriesOf(read, body.kind, body.from)
  await lockProject(tx, projectId)
  if ((await listsOf(tx, projectId)).length >= L.lists) {
    env.onLimit?.('usage_lists_per_project')
    throw new ApiError('limit_reached', `A project has at most ${L.lists} lists of calls.`, { details: { limit: 'usage_lists_per_project', max: L.lists } })
  }
  const id = Bun.randomUUIDv7()
  await insertList(tx, projectId, { id, name: body.name, kind: body.kind, format: read.format, from: body.from, to: body.to, entries, importedBy: actor.userId, importedAt: now })
  await sayOfLooks(tx, projectId, { id, kind: body.kind, entries })
  await recordSpecsEvent(tx, env.events, {
    projectId, verb: 'specs.usage_list.imported', objectType: 'usage_list', objectId: id, source: 'person', actorUserId: actor.userId, meta: actor.meta,
    data: { project_id: projectId, list_id: id, kind: body.kind, names: entries.length, called: entries.filter((e) => e.calls > 0).length, dropped, days: Math.round((Date.parse(body.to) - Date.parse(body.from)) / DAY_MS) + 1 },
  })
  return listJson((await listsOf(tx, projectId)).find((l) => l.id === id)!, null)
}

export async function removeList(tx: OrgTx, env: UnusedCodeEnv, actor: SpecsChangeActor, projectId: string, listId: string): Promise<void> {
  await lockProject(tx, projectId)
  const name = await deleteList(tx, projectId, listId)
  if (name === null) throw new ApiError('not_found')
  await recordSpecsEvent(tx, env.events, { projectId, verb: 'specs.usage_list.removed', objectName: name, objectType: 'usage_list', objectId: listId, source: 'person', actorUserId: actor.userId, meta: actor.meta, data: { project_id: projectId, list_id: listId } })
}

// ── putting back ─────────────────────────────────────────────────────────────

/** Puts a piece of code that the last look found back into the runs, or takes that back. Saying the same again changes nothing. */
export async function keep(tx: OrgTx, env: UnusedCodeEnv, actor: SpecsChangeActor, projectId: string, body: KeepUnusedCodeBody): Promise<void> {
  await lockProject(tx, projectId)
  const of = { file: body.file, in: body.in, name: body.name }
  let isNew: boolean
  if (body.kept) {
    const row = await lookOf(tx, projectId, body.repository)
    if (!row || !thingsOf(row).some((thing) => keptId(thing) === keptId(of))) throw new ApiError('not_found')
    if ((await keptOf(tx, projectId, body.repository)).length >= L.kept) {
      env.onLimit?.('unused_code_kept')
      throw new ApiError('limit_reached', `At most ${L.kept} pieces of code of a repository are put back.`, { details: { limit: 'unused_code_kept', max: L.kept } })
    }
    isNew = await putBack(tx, projectId, body.repository, of, { userId: actor.userId, at: new Date(env.now()) })
  } else isNew = await takeBack(tx, body.repository, of)
  if (!isNew) return
  await recordSpecsEvent(tx, env.events, { projectId, verb: 'specs.unused_code.marked', objectType: 'spec_project', objectId: projectId, eventType: 'unused_code.changed', source: 'person', actorUserId: actor.userId, meta: actor.meta, data: { project_id: projectId, connection_id: body.repository, kept: body.kept } })
}
