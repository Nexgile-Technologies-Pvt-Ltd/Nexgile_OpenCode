/**
 * DGN-1: a long run draws the map of the system before it writes (docs/specs/recovery-runs.md#the-map-of-the-system), with nobody at a button:
 *
 * 1. **While it is planned** (`findRunMap`), the rules of "Update from the code" read what builds and starts the project's repositories, all of them and
 *    not only those that the run writes about: the map is one for the product.
 * 2. **After a person started it**, one answer of the agent looks for what the rules cannot see (run-map.ts, work.ts).
 * 3. **Then it is drawn** (`drawRunMap`): the code is read again as it is now, each place that the agent named is looked up, and what is new goes to the
 *    documents. **A project without an overview gets one**, a page of its own with a block for each part. **In a page that exists nothing is written:** what
 *    is new is a suggestion there, and what a person named, placed or rejected stays (from-code/propose.ts).
 *
 * All of it with the rights of the person who started the run: a repository that they may not open is not read, and the run says how many there are.
 * One instance draws at a time (`drawing`, a lease on the run's row). One that is gone in the middle is taken over from: what it suggested is found
 * waiting, and the overview comes in one transaction with the word that it is drawn. When it cannot be drawn, the run goes on without.
 *
 * Logs: `specs.recovery.map_found`, `specs.recovery.map_drawn`, `specs.recovery.map_failed` with ids, codes and counts; never a path, a name or a text.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_BLOCK_LIMITS } from '@nexgile/spec-model/design-blocks'
import { newDesignPageMarkdown } from '@nexgile/spec-model/design-pages'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { hostIn } from '../design-docs/coverage.ts'
import { boxesOfParts, FROM_CODE, newBlockOf, openOf, OVERVIEW_TITLES, overviewOf, proposalsOf, readSystem, requireOverview, suggestParts, type FromCodeEnv, type SystemNow } from '../design-map/from-code/propose.ts'
import type { FoundPart } from '../design-map/from-code/find.ts'
import { readPlaces } from '../design-map/from-code/read-parts.ts'
import { overviewWith } from '../design-map/new-overview.ts'
import type { MapOptions } from '../design-map/read.ts'
import { projectTemplateText, projectWritingStandard } from '../templates.ts'
import { sayWhatIsGone } from './gone-parts.ts'
import { namesOfRun } from './page-rows.ts'
import { pagesOf } from './pages.ts'
import { filesNamed, keptPart, RUN_MAP_LIMITS, withConcluded, type RunMap, type RunMapDrawn } from './run-map.ts'
import { said } from './service.ts'
import { readRun, readRunMap, writeRunMap, type RunRow } from './store.ts'

export interface RunMapEnv extends FromCodeEnv {
  audit: AuditSink
  /** `specs.full_depth`. */
  deepEnabled: (orgId: string, userId: string) => boolean
  personScope: PersonScopeCheck
  mapOptions: (orgId: string) => MapOptions
}

/** Somebody who draws is there for this long; the code of a large product is read in about a minute. */
export const DRAW_LEASE_MS = 300_000
export const DRAW_TRIES = 3
/** Between two of them, when the hosts or the database did not answer. */
const DRAW_WAIT_MS = 45_000
/** Suggestions of one run in documents that exist, below what one source may write in an hour. */
const SUGGESTED_MOST = 150
/** Blocks of a new overview: some room is left for what people add. */
export const OVERVIEW_BLOCKS = DESIGN_BLOCK_LIMITS.blocksPerDocument - 10

const readFor = async (env: RunMapEnv, orgId: string, projectId: string, userId: string): Promise<SystemNow> =>
  readSystem(env, { orgId, projectId }, userId, { ...env.mapOptions(orgId), deep: { readable: (await env.personScope({ orgId, projectId, userId }))?.readable ?? null } })

const seenOf = (seen: SystemNow): Pick<RunMap, 'read' | 'notRead' | 'hidden' | 'broken'> => ({
  read: seen.read,
  notRead: seen.notRead.map((r) => ({ fullName: r.repository.fullName, ...hostIn(r.repository), error: r.error })),
  hidden: seen.hidden,
  broken: seen.broken.slice(0, RUN_MAP_LIMITS.broken),
})
const runs = (p: Pick<FoundPart, 'kind'>) => p.kind === 'application' || p.kind === 'service' || p.kind === 'job'

/** What the rules see for the person who made the run; null: this run draws no map. */
export async function findRunMap(env: RunMapEnv, orgId: string, run: Pick<RunRow, 'id' | 'projectId' | 'kind' | 'createdBy' | 'repositoryIds'>): Promise<RunMap | null> {
  const userId = run.createdBy
  if (run.kind !== 'write' || userId === null || !env.deepEnabled(orgId, userId)) return null
  const seen = await readFor(env, orgId, run.projectId, userId)
  env.logger.info('The parts of a system were found for a recovery run', { event: 'specs.recovery.map_found', run_id: run.id, parts: seen.parts.length, read: seen.read, not_read: seen.notRead.length, hidden: seen.hidden, broken: seen.broken.length })
  const parts = seen.parts.slice(0, RUN_MAP_LIMITS.parts).map((p) => keptPart(p))
  return { state: 'found', at: new Date(env.now()).toISOString(), parts, ...seenOf(seen), said: null, drawing: null, drawn: null, toWrite: pagesOf({ parts }, namesOfRun(run, seen.repositories)).pages.length }
}

interface Claimed {
  run: RunRow & { startedBy: string }
  map: RunMap
  tries: number
}

/** Draws the map of a run that waits for it; true when the run may go on: it is drawn, or it is not to be drawn any more. */
export async function drawRunMap(env: RunMapEnv, orgId: string, runId: string): Promise<boolean> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name: `specs.recovery.map_${name}` })
  const claimed = await inOrg('claim', async (tx): Promise<Claimed | 'over' | null> => {
    const run = await readRun(tx, runId, { lock: true })
    const map = run && (await readRunMap(tx, runId))
    if (run?.state !== 'running' || map?.state !== 'answered') return null
    if (map.drawing && Date.parse(map.drawing.until) > env.now()) return null
    const tries = (map.drawing?.tries ?? 0) + 1
    if (run.startedBy === null || tries > DRAW_TRIES) {
      await writeRunMap(tx, runId, { ...map, state: 'failed', said: null, drawing: null }, new Date(env.now()))
      return 'over'
    }
    await writeRunMap(tx, runId, { ...map, drawing: { until: new Date(env.now() + DRAW_LEASE_MS).toISOString(), tries } }, new Date(env.now()))
    return { run: { ...run, startedBy: run.startedBy }, map, tries }
  })
  if (claimed === null) return false
  if (claimed === 'over') {
    env.logger.warn('The map of a recovery run was not drawn', { event: 'specs.recovery.map_failed', run_id: runId, error: 'tries' })
    return true
  }
  /** Writes what became of it, unless somebody else draws by now. */
  const write = (to: (map: RunMap) => Partial<RunMap>) =>
    inOrg('written', async (tx) => {
      await readRun(tx, runId, { lock: true })
      const now = await readRunMap(tx, runId)
      if (now?.state === 'answered' && now.drawing?.tries === claimed.tries) await writeRunMap(tx, runId, { ...now, ...to(now) }, new Date(env.now()))
    })
  try {
    return await draw(env, orgId, claimed)
  } catch (err) {
    const refused = err instanceof ApiError && err.status < 500 && err.status !== 429
    // what the service refuses, such as a page that is locked, it refuses the next time too
    await write((map) => (refused ? { state: 'failed', said: null, drawing: null } : { drawing: { ...map.drawing!, until: new Date(env.now() + DRAW_WAIT_MS).toISOString() } }))
    env.logger.warn('The map of a recovery run was not drawn', { event: 'specs.recovery.map_failed', run_id: runId, error: err instanceof ApiError ? err.code : err instanceof Error ? err.name : 'error' })
    return refused
  }
}

async function draw(env: RunMapEnv, orgId: string, { run, map, tries }: Claimed): Promise<boolean> {
  const { projectId, startedBy: userId } = run
  const actor = { userId, ...FROM_CODE }
  let seen = await readFor(env, orgId, projectId, userId)
  if (seen.read === 0 && seen.notRead.length > 0) throw new Error('No repository could be read')
  const evidence = map.said && (await readPlaces(env, orgId, seen.mayOpen, filesNamed(map.said), map.said.parts.flatMap((p) => p.code)))

  const plan = () => {
    const named = (parts: readonly FoundPart[]) => new Map([...boxesOfParts(parts, seen.map)].map(([key, box]) => [key, box.name]))
    const { parts, concluded, unproved } = map.said && evidence ? withConcluded(seen.parts, map.said, evidence, named(seen.parts)) : { parts: seen.parts, concluded: 0, unproved: 0 }
    const { proposals, known } = proposalsOf(parts, seen.map)
    return { ...openOf(proposals, seen.earlier), known, concluded, unproved, found: parts, kept: parts.slice(0, RUN_MAP_LIMITS.parts).map((p) => keptPart(p, named(parts).get(p.key))), isSystem: parts.some(runs) }
  }
  const repository = seen.mayOpen[0]?.fullName ?? null
  let p = plan()
  let makesOverview = overviewOf(seen.map) === null && p.isSystem
  // what a page of its own is missing goes there; the rest needs an overview, and nothing that runs needs none
  const inPages = () => (makesOverview || overviewOf(seen.map) === null ? p.open.filter((x) => x.box?.isWritten) : p.open)
  const suggest = async () => {
    const at = overviewOf(seen.map)
    const open = inPages()
    const made = open.length === 0 ? null : await suggestParts(env, actor, { orgId, projectId }, { open, map: seen.map, repository, most: SUGGESTED_MOST })
    return { document: at && { id: at.id, name: at.name, title: at.title }, suggested: (made?.suggested.length ?? 0) + (made?.waiting ?? 0) + p.waiting, left: made?.more ? Math.max(0, open.length - made.suggested.length - made.waiting) : 0 }
  }
  let inOthers = await suggest()
  const gone = await sayWhatIsGone(env, actor, { orgId, projectId, now: new Date(env.now()) }, seen, p.found)

  const drawnOf = (o: { document: RunMapDrawn['document']; isNew: boolean; left: number }): RunMapDrawn => ({ ...o, at: new Date(env.now()).toISOString(), parts: p.kept.length, concluded: p.concluded, suggested: inOthers.suggested, known: p.known, rejected: p.rejected, unproved: p.unproved })
  const end = (o: { document: RunMapDrawn['document']; isNew: boolean; left: number; make?: (tx: OrgTx) => Promise<RunMapDrawn['document']> }) =>
    env.db.withOrg(
      orgId,
      async (tx): Promise<'drawn' | 'gone' | 'other'> => {
        const now = await readRun(tx, run.id, { lock: true })
        const as = await readRunMap(tx, run.id)
        // stopped, or somebody else took it over; one that a person paused ends what works
        if (!now || (now.state !== 'running' && now.state !== 'paused') || as?.state !== 'answered' || as.drawing?.tries !== tries) return 'gone'
        const { make, ...drawn } = o
        const document = make ? await make(tx) : o.document
        // somebody made an overview in this moment: then all of it is a suggestion there
        if (make && document === null) return 'other'
        const at = new Date(env.now())
        await writeRunMap(tx, run.id, { ...as, state: 'drawn', at: at.toISOString(), parts: p.kept, ...seenOf(seen), said: null, drawing: null, drawn: drawnOf({ ...drawn, document }), ...(gone.length > 0 ? { gone } : {}) }, at)
        await said(tx, env.specs, null, run, 'map_drawn')
        return 'drawn'
      },
      { userId, name: 'specs.recovery.map_drawn' },
    )

  let ended: Awaited<ReturnType<typeof end>> = 'other'
  if (makesOverview) {
    const blocks = p.open.filter((x) => !x.box?.isWritten).flatMap((x) => {
      const markdown = newBlockOf(x, { repository, isOwn: false })
      return markdown === null ? [] : [{ kind: x.part.kind, markdown }]
    })
    ended = await end({
      document: null,
      isNew: true,
      left: inOthers.left + Math.max(0, blocks.length - OVERVIEW_BLOCKS),
      make: async (tx) => {
        const own = await projectTemplateText(tx, projectId, 'system-design-overview')
        const { language } = await projectWritingStandard(tx, projectId)
        const made = await requireOverview(env, tx, actor, projectId, (start) => overviewWith(own === undefined ? newDesignPageMarkdown('overview', OVERVIEW_TITLES[language], language) : start, blocks.slice(0, OVERVIEW_BLOCKS)))
        return made.isNew ? { id: made.id, name: made.name, title: made.title } : null
      },
    })
    if (ended === 'other') {
      makesOverview = false
      seen = await readFor(env, orgId, projectId, userId)
      p = plan()
      inOthers = await suggest()
    }
  }
  if (ended === 'other') ended = await end({ document: inOthers.document, isNew: false, left: inOthers.left })
  if (ended !== 'drawn') return false
  env.logger.info('The map of a recovery run was drawn', { event: 'specs.recovery.map_drawn', run_id: run.id, parts: p.kept.length, concluded: p.concluded, unproved: p.unproved, suggested: inOthers.suggested, known: p.known, rejected: p.rejected, new_overview: makesOverview })
  return true
}
