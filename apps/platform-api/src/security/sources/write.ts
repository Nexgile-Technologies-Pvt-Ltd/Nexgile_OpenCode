/**
 * What was said here is written at the scanner (SCN-3). First it is asked how the entry stands there: so what is there already is not written twice, also after a
 * copy of the platform was killed between the writing and its own note of it. It counts as written only when the scanner shows it. A refusal is shown with its
 * reason, and tried again when somebody says something about the finding, or changes the key.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodeFindingState } from '@nexgile/platform-client'
import { withoutSecrets } from '../findings/clean.ts'
import { repositoryOf } from '../findings/take.ts'
import type { SourcesEnv } from './env.ts'
import { askForWriting, noteSaid } from './said.ts'
import { isLasting, SourceTrouble, type SourceProblem, type ThereState, type Wanted } from './scanner.ts'
import { holdSource, isByRepository, type ProjectRow, readProject, readSource } from './store.ts'

interface WantedRow {
  projectId: string
  key: string
  findingId: string
  wantsAt: Date
  tries: number
  state: CodeFindingState
  reason: string | null
  until: Date | null
  repositoryId: string
}

/** No longer than a copy needs for its writes: when it is killed, another one goes on after that. */
const HOLD_MS = 10 * 60_000
/** Asked again after 1, 2, 4, … minutes, and at most after an hour. */
const pause = (tries: number): number => Math.min(3_600_000, 60_000 * 2 ** tries)

/** Writes what is to be written; answers how many states the scanner shows now, or until when another copy holds the scanner. */
export async function writeThere(env: SourcesEnv, orgId: string, sourceId: string, signal?: AbortSignal): Promise<number | { heldUntil: Date }> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  const from = new Date(env.now())
  if (!env.findings.isOn(orgId)) return 0
  const begun = await inOrg('security.source_write_begin', async (tx) => {
    const source = await readSource(tx, sourceId, { lock: true })
    if (!source?.writesBack || source.isPaused) return null
    const heldUntil = await holdSource(tx, sourceId, 'writing', from, HOLD_MS)
    return heldUntil ? { heldUntil } : { source }
  })
  if (!begun) return 0
  if (!begun.source) return { heldUntil: begun.heldUntil }
  const { source } = begun
  const projects = new Map<string, ProjectRow | null>()
  let [written, next]: [number, number | null] = [0, null]
  try {
    for (let n = 0; n < env.limits.writes && !signal?.aborted && env.now() < from.getTime() + HOLD_MS / 2; n++) {
      const row = await inOrg('security.source_write_next', (tx) => nextOf(tx, sourceId, from))
      if (!row) return written
      const project = projects.get(row.projectId) ?? (await inOrg('security.source_write_project', (tx) => readProject(tx, row.projectId)))
      projects.set(row.projectId, project)
      const wanted: Wanted = { state: row.state === 'not_a_problem' || row.state === 'accepted' ? row.state : 'open', reason: row.reason === null ? null : withoutSecrets(row.reason), until: row.until }
      const note = (now: { state?: ThereState; refused?: SourceProblem | 'not_taken' }, isWritten = false) => inOrg('security.source_write_end', (tx) => endOf(env, tx, source.name, row, wanted, now, isWritten))
      try {
        const repository = await inOrg('security.source_write_repository', (tx) => repositoryOf(tx, row.repositoryId))
        const reader = await env.readerOf(orgId, source, repository)
        const there = { ...project!, key: isByRepository(source.kind) ? repository.fullName : project!.key }
        if (!reader.say) {
          await note({ refused: 'not_switched_on' })
          continue
        }
        const stands = async () => (await reader.look(there, [row.key])).get(row.key)?.state
        const was = await stands()
        // repaired, or deleted there: there is nothing to say any more
        if (was === wanted.state || was === 'fixed' || was === 'gone') {
          await note({ state: was }, was === wanted.state && row.tries > 0)
          continue
        }
        await reader.say(there, row.key, wanted)
        const now = await stands()
        if (now === wanted.state) {
          written++
          await note({ state: now }, true)
        } else if (row.tries + 1 >= env.limits.tries) await note({ refused: 'not_taken' })
        else next = Math.min(next ?? Infinity, await again(env, orgId, row))
      } catch (error) {
        if (!(error instanceof SourceTrouble)) throw error
        env.logger.info('A state was not written at a scanner', { event: 'security.source.write_trouble', org_id: orgId, source_id: sourceId, kind: source.kind, problem: error.problem, op: error.op, status: error.status })
        if (error.problem === 'wait') {
          next = Math.max(error.until ?? 0, env.now() + 1_000)
          return written
        }
        if (error.problem === 'key_refused' || error.problem === 'address_refused' || error.problem === 'connection_gone' || isLasting(error.problem) || row.tries + 1 >= env.limits.tries) await note({ refused: error.problem })
        else next = Math.min(next ?? Infinity, await again(env, orgId, row))
      }
    }
    // there may be more than one job writes
    next ??= env.now()
    return written
  } finally {
    await inOrg('security.source_write_release', async (tx) => {
      await tx.named('security.source_write_release')`update security_sources set writing_until = null where org_id = ${orgId} and id = ${sourceId}`
      const [left] = await tx.named('security.source_write_left')<{ n: number }>`
        select count(*)::int as n from security_source_entries e join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id and p.source_id = ${sourceId} where e.org_id = ${orgId} and e.wants is not null`
      if (left!.n > 0) await askForWriting(env.queue, tx, sourceId, new Date(Math.max(next ?? 0, env.now() + 1_000)))
    })
  }
}

/** The one that waits longest and was not tried since `from`, with how the finding stands now: that is what is written. */
async function nextOf(tx: OrgTx, sourceId: string, from: Date): Promise<WantedRow | null> {
  const [row] = await tx.named('security.source_wanted')<WantedRow>`
    select e.project_id as "projectId", e.key, e.finding_id as "findingId", e.wants_at as "wantsAt", e.tries, f.state, f.state_reason as reason, f.accepted_ends_at as until, f.repository_id as "repositoryId"
    from security_source_entries e join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id and p.source_id = ${sourceId} join security_findings f on f.org_id = e.org_id and f.id = e.finding_id
    where e.org_id = ${tx.orgId} and e.wants is not null and (e.tries = 0 or e.wants_at <= ${from}) order by e.wants_at, e.project_id, e.key limit 1`
  return row ?? null
}

/** It is tried again later; answers when. `wants_at` moves on, so that the others have their turn. */
async function again(env: SourcesEnv, orgId: string, row: WantedRow): Promise<number> {
  const at = env.now() + pause(row.tries)
  await env.db.withOrg(orgId, (tx) => tx.named('security.source_write_again')`
    update security_source_entries set tries = tries + 1, wants_at = ${new Date(at)} where org_id = ${orgId} and project_id = ${row.projectId} and key = ${row.key} and wants_at = ${row.wantsAt}`, { name: 'security.source_write_again' })
  return at
}

/** The scanner shows it, or does not take it. When somebody said something else meanwhile, that is written next. */
async function endOf(env: SourcesEnv, tx: OrgTx, source: string, row: WantedRow, wanted: Wanted, { state, refused }: { state?: ThereState; refused?: string }, isWritten: boolean): Promise<void> {
  const done = await tx.named('security.source_write_end')<{ key: string }>`
    update security_source_entries set wants = null, wants_at = null, tries = 0, refused = ${refused ?? null}, written_at = case when ${state ?? null}::text is null then written_at else ${new Date(env.now())} end, state = coalesce(${state ?? null}, state), said = case when ${state ?? null}::text in ('not_a_problem', 'accepted') then ${wanted.reason?.slice(0, 2_000) ?? null} end
    where org_id = ${tx.orgId} and project_id = ${row.projectId} and key = ${row.key} and wants_at = ${row.wantsAt} returning key`
  if (done.length === 0) {
    if (!state) return
    await tx.named('security.source_write_state')`update security_source_entries set state = ${state}, written_at = ${new Date(env.now())} where org_id = ${tx.orgId} and project_id = ${row.projectId} and key = ${row.key}`
    // their word was held against what the scanner showed before: against this it may be something to write
    await noteSaid(tx, { queue: env.queue, now: new Date(env.now()) }, [row.findingId])
    return
  }
  if (!isWritten && !refused) return
  await env.findings.audit.record({
    action: 'security.state_written', orgId: tx.orgId, target: { type: 'security_finding', id: row.findingId }, outcome: refused ? 'failure' : 'success', actor: { type: 'system', id: null },
    details: { repositoryId: row.repositoryId, source: source.slice(0, 100), state: wanted.state, ...(refused ? { refused } : {}) },
  }, tx)
}
