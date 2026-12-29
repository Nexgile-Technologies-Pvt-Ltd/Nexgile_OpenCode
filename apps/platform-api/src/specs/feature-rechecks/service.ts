/**
 * RUL-7: what changed in the code since the rules of a project's features were read, and what the agent said of it
 * (docs/specs/feature-rechecks.md).
 *
 * - A look (`createRecheck`) costs nothing: the worker compares the code (look.ts). A person then has the features read
 *   that may do something else now (`startRecheck`, reading.ts), and may stop that: what is being read is finished.
 * - A project has one look at work (the unique index `feature_rechecks_active_key`, 409 `recheck_active`). Only the
 *   newest is shown; it takes the place of the ones before once it is done (look.ts).
 * - Whoever changes a look holds its row.
 * - Audit entries and activity hold ids, codes and counts, never a path, a name or a rule.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { FeatureRecheck, FeatureRecheckItem, LatestFeatureRecheck, RecheckFinding, RecheckRefusal, TakenRecheckLines } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { peopleOf } from '../parity/reads.ts'
import { estimateOf } from '../recovery/estimate.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { commitsOf, writeCommits } from './commits.ts'
import { said } from './events.ts'
import { queueLook } from './look.ts'
import { queueReading } from './reading.ts'
import { insertRecheck, latestRecheck, readItems, readRecheck, saidOfChanges, suggestionsOf, waitingSources, writeItem, writeRecheck, type RecheckItemRow, type RecheckRow, type RightSource, type SaidOfChange } from './store.ts'

const refused = (reason: RecheckRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const active = () => refused('recheck_active', 'The code of this project is being looked at already.')
const iso = (at: Date | null) => at?.toISOString() ?? null

// ---- changes ----

export async function createRecheck(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<RecheckRow> {
  const id = Bun.randomUUIDv7()
  if (!(await insertRecheck(tx, { id, projectId, createdBy: actor.userId, at: new Date(ctx.now()) }))) throw active()
  await queueLook(tx, id, ctx.now())
  const recheck = (await readRecheck(tx, id))!
  await said(tx, ctx, actor, recheck, 'created')
  return recheck
}

/** The newest look of the project, locked for a change; an older one is over. */
async function openRecheck(tx: OrgTx, projectId: string, id: string): Promise<RecheckRow> {
  const recheck = await readRecheck(tx, id, { projectId, lock: true })
  if (!recheck) throw new ApiError('not_found')
  if ((await latestRecheck(tx, projectId))?.id !== recheck.id) throw refused('recheck_state', 'Somebody looked again since.')
  return recheck
}

const toRead = (items: readonly RecheckItemRow[]) => items.filter((i) => i.state === 'waiting' || i.state === 'failed')
const mayStart = (recheck: RecheckRow, items: readonly RecheckItemRow[]) => (recheck.state === 'ready' || recheck.state === 'stopped' || recheck.state === 'done') && toRead(items).length > 0
const mayStop = (recheck: RecheckRow) => recheck.state === 'looking' || recheck.state === 'reading'

/** Has the features read that wait and those that failed. `ready` refuses while the project's agent has no AI connection. */
export async function startRecheck(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, id: string): Promise<RecheckRow> {
  const recheck = await openRecheck(tx, projectId, id)
  const items = await readItems(tx, id)
  if (!mayStart(recheck, items)) throw refused('recheck_state', 'No feature waits to be read.', { state: recheck.state })
  await ready()
  const at = new Date(ctx.now())
  for (const item of items) if (item.state === 'failed') await writeItem(tx, { ...item, state: 'waiting', agentJobId: null, error: null }, at)
  const next: RecheckRow = { ...recheck, state: 'reading', error: null, startedBy: actor.userId, startedAt: at, endedAt: null }
  await writeRecheck(tx, next, at).catch((err: unknown) => {
    // somebody asked for a new look at this moment
    throw sqlState(err) === '23505' ? active() : err
  })
  await queueReading(tx, id)
  await said(tx, ctx, actor, recheck, 'started', { features: toRead(items).length })
  return next
}

/** Somebody says that the rules of a feature are right as the code is now: the next look compares from here. */
export async function settleFeature(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string, documentId: string): Promise<RecheckRow> {
  const recheck = await openRecheck(tx, projectId, id)
  const items = await readItems(tx, id)
  const item = items.find((i) => i.documentId === documentId.toLowerCase())
  if (!item) throw new ApiError('not_found')
  if (item.settled) return recheck
  if (item.state === 'reading' || item.commits.length === 0) throw refused('recheck_state', 'The feature is being read, or its code could not be compared.')
  const at = new Date(ctx.now())
  // what a push took away after the look is still new
  await writeCommits(tx, projectId, commitsOf(item), recheck.lookedAt ?? at)
  await writeItem(tx, { ...item, settled: true, ...(item.state === null ? {} : { state: 'done' as const, error: null }) }, at)
  await said(tx, ctx, actor, recheck, 'settled', { features: 1 })
  const over = (recheck.state === 'ready' || recheck.state === 'stopped') && items.every((i) => i.id === item.id || i.state === null || i.state === 'done')
  if (!over) return recheck
  const next: RecheckRow = { ...recheck, state: 'done', error: null, endedAt: at }
  await writeRecheck(tx, next, at)
  return next
}

export async function stopRecheck(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<RecheckRow> {
  const recheck = await openRecheck(tx, projectId, id)
  if (!mayStop(recheck)) throw refused('recheck_state', 'Nothing is being looked at or read.', { state: recheck.state })
  const next: RecheckRow = { ...recheck, state: 'stopped', error: null }
  await writeRecheck(tx, next, new Date(ctx.now()))
  await said(tx, ctx, actor, recheck, 'stopped')
  return next
}

// ---- answers ----

/** What a person may do with the looks of a project. */
export interface RecheckViewer {
  enabled: boolean
  mayLook: boolean
  /** Whether an agent may read here at all: where the organisation uses no AI, what changed is shown and people read it. */
  hasAgent: boolean
}

type Decided = (suggestionId: string) => boolean

/** Evidence whose new lines a person can take over: of the rules that are right, and of those whose new words were accepted. */
const sourcesToTake = (item: RecheckItemRow, accepted: Decided): RightSource[] => [
  ...item.rights.sources,
  ...item.findings.flatMap((f) => (f.suggestionId !== null && accepted(f.suggestionId) ? f.sources : [])),
]

const askedJson = (person: { id: string; name: string | null } | null, said: SaidOfChange | undefined): RecheckFinding['asked'] => (person ? [{ ...person, ...(said ? { said } : {}) }] : [])

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)

export async function recheckJson(tx: OrgTx, recheck: RecheckRow, viewer: RecheckViewer): Promise<FeatureRecheck> {
  const items = await readItems(tx, recheck.id)
  const features = new Map(
    (
      await tx.named('specs.feature_rechecks.features')<{ id: string; name: string; title: string }>`
        select d.id, coalesce(d.name, 'feature') as name, d.title from feature_recheck_items i join spec_documents d on d.org_id = i.org_id and d.id = i.document_id and d.deleted_at is null
        where i.org_id = ${tx.orgId} and i.recheck_id = ${recheck.id}`
    ).map((d) => [d.id, d]),
  )
  const suggestions = await suggestionsOf(tx, items.flatMap((i) => i.findings.flatMap((f) => f.suggestionId ?? [])))
  const accepted: Decided = (id) => suggestions.get(id) === 'accepted'
  const waiting = await waitingSources(tx, items.flatMap((i) => sourcesToTake(i, accepted)))
  const asked = items.flatMap((i) => i.findings.flatMap((f) => f.asked))
  const names = await peopleOf(tx, [recheck.createdBy, recheck.startedBy, ...asked])
  const saidOf = await saidOfChanges(tx, items.map((i) => i.documentId), [...new Set(asked)])
  const person = (id: string | null) => {
    const p = names(id)
    return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
  }
  const shown = items.flatMap((i): FeatureRecheckItem[] => {
    // a feature that was deleted since has nothing to say any more
    const feature = features.get(i.documentId)
    if (!feature) return []
    return [
      {
        feature,
        verdict: i.verdict,
        reason: i.reason,
        files: { moved: i.filesMoved, changed: i.filesChanged, gone: i.filesGone },
        evidence: { found: i.evidenceFound, lost: i.evidenceLost },
        commits: i.commits.map(({ repository, from, to }) => ({ repository, from, to })),
        state: i.state,
        error: i.error,
        jobId: i.agentJobId,
        findings: i.findings.map((finding): RecheckFinding => {
          const { verdict, ref, before, after, why, suggestionId, decided } = finding
          const status = suggestionId === null ? undefined : suggestions.get(suggestionId)
          return { verdict, ref, before, after, why, suggestion: status ? { id: suggestionId!, status } : null, ...(decided === undefined ? {} : { decided }), asked: finding.asked.flatMap((id) => askedJson(person(id), saidOf(i.documentId, finding, id))) }
        }),
        right: i.rights.rules,
        rightWaiting: sourcesToTake(i, accepted).filter((s) => waiting.has(s.sourceId)).length,
        unsaid: i.unsaid,
        settled: i.settled,
        costUsd: i.costUsd,
      },
    ]
  })
  const left = items.filter((i) => i.state !== null && i.state !== 'done' && features.has(i.documentId))
  // what a gone file did is read as well
  const readFiles = (i: Pick<RecheckItemRow, 'filesChanged' | 'filesGone'>) => i.filesChanged + i.filesGone
  const files = sum(left, readFiles)
  // a feature that cost nothing, such as one a person said to be right, does not count (estimateOf)
  const ended = items.filter((i) => i.state === 'done').map((i) => ({ files: Math.max(1, readFiles(i)), costUsd: i.costUsd }))
  const range = ({ lowUsd, highUsd }: ReturnType<typeof estimateOf>) => ({ lowUsd, highUsd })
  const may = viewer.enabled && viewer.mayLook
  const mayRead = may && viewer.hasAgent && mayStart(recheck, items)
  return {
    id: recheck.id,
    state: recheck.state,
    error: recheck.error,
    createdBy: person(recheck.createdBy),
    startedBy: person(recheck.startedBy),
    createdAt: recheck.createdAt.toISOString(),
    lookedAt: iso(recheck.lookedAt),
    endedAt: iso(recheck.endedAt),
    items: shown,
    estimate:
      left.length === 0 || !viewer.hasAgent
        ? null
        : {
            ...range(estimateOf({ spentUsd: 0, ended, left: { areas: left.length, files } })),
            features: left.length,
            files,
            whole: { ...range(estimateOf({ spentUsd: 0, ended: [], left: { areas: recheck.fullFeatures, files: recheck.files } })), features: recheck.fullFeatures, files: recheck.files },
          },
    spentUsd: sum(items, (i) => i.costUsd),
    allowed: !may ? [] : [...(mayRead ? (['start'] as const) : []), ...(mayStop(recheck) ? (['stop'] as const) : [])],
  }
}

export async function latestJson(tx: OrgTx, projectId: string, viewer: RecheckViewer): Promise<LatestFeatureRecheck> {
  const recheck = await latestRecheck(tx, projectId)
  return { recheck: recheck && (await recheckJson(tx, recheck, viewer)), enabled: viewer.enabled, mayLook: viewer.enabled && viewer.mayLook }
}

// ---- the lines of now ----

/** The evidence of a feature that a person can say holds, as the agent found it. */
export async function linesToTake(tx: OrgTx, projectId: string, id: string, documentId: string): Promise<RightSource[]> {
  const recheck = await readRecheck(tx, id, { projectId })
  const item = recheck && (await readItems(tx, id)).find((i) => i.documentId === documentId.toLowerCase())
  if (!item) throw new ApiError('not_found')
  const suggestions = await suggestionsOf(tx, item.findings.flatMap((f) => f.suggestionId ?? []))
  const sources = sourcesToTake(item, (s) => suggestions.get(s) === 'accepted')
  const waiting = await waitingSources(tx, sources)
  return sources.filter((s) => waiting.has(s.sourceId))
}

/** Refusals about one piece of evidence: somebody decided it meanwhile, or its lines changed again. */
const OWN: ReadonlySet<string> = new Set(['conflict', 'not_found'])

/** Has each source rest on its lines of now (`confirm`, RUL-1.2), one after the other. */
export async function takeLines(sources: readonly RightSource[], confirm: (source: RightSource) => Promise<unknown>): Promise<TakenRecheckLines> {
  let taken = 0
  for (const source of sources) {
    try {
      await confirm(source)
      taken++
    } catch (err) {
      if (!(err instanceof ApiError) || !OWN.has(err.code)) throw err
    }
  }
  return { taken, left: sources.length - taken }
}
