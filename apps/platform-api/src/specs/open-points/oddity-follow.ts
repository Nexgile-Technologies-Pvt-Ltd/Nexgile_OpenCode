/**
 * MAP-5: the places of oddities follow their code through pushes to the default branch (docs/specs/oddities.md#after-a-push), on every
 * host, as the evidence of rules does (rule-evidence/pushes.ts), whose way of finding lines again it uses (`followCode`).
 *
 * - **The push.** For each project with an oddity in the repository, one job `specs.oddities.push` for a push.
 * - **The job** goes from the commit a place was last read at to the head the branch has by then. Of a file that the push did not touch
 *   only the commit is written. Else the file is read at both:
 *   - The lines stand there, at whatever number, in a file with whatever name: the place has them where they are now. A whole file
 *     that has another name now is followed too.
 *   - Other lines stand where they were: the place has those, the history says so (`code_changed`), and who looks after it is asked.
 *   - Nothing does, and no other file of the push has them: `gone_at`, `code_gone` in the history, and they are asked, once. When a later
 *     push brings the lines back, the place is there again.
 *
 * Followed are those that a person accepted, but for what is to be fixed: its code is meant to change, and its bug says when it did.
 *
 * Two pushes at once cannot undo each other: a place is written only while it is at the commit it was read at. What the host did not
 * answer is tried again. Log: `specs.oddities.followed` with counts and a short commit, never a path.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { redactSecretsInText, REDACTED_VALUE } from '@nexgile/shared/utils/redaction'
import { codeText, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { findOpenProject, readOnlyRow } from '../authz.ts'
import type { DeputiesAt } from '../deputies/store.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, hostFailure, READS_AT_ONCE, type CodeCheckEnv, type CodeRepository } from '../rule-evidence/check.ts'
import { codeFileLines, codeFileText } from '../rule-evidence/file-text.ts'
import { fileChange, fits, followCode, isTelling, newPlace } from '../rule-evidence/follow.ts'
import { storedLines } from '../rule-evidence/rows.ts'
import { notifyLookAgain } from './notify.ts'
import { placeWords } from './oddity-rows.ts'
import { insertEvent, pointRows } from './store.ts'

export const ODDITY_PUSH_SUBSCRIBER = 'specs.oddities.pushes'
export const ODDITY_PUSH_JOB = 'specs.oddities.push'
/** With the worker's backoff (20 s, doubled each time, at most an hour) about four hours. */
const MAX_ATTEMPTS = 12
/** Commits one run compares with the head; places read at others follow with the next push. */
const BASES = 40
/** Files of a push that are looked through for lines that left their own. */
const FILES_LOOKED_THROUGH = 40

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ── the push ────────────────────────────────────────────────────────────────

export interface OddityPushOptions {
  bus: GitEventBus
  db: Db
  /** The kill switches `specs.oddities` and `specs.open_points` for an organisation. */
  enabled: (orgId: string) => boolean
  queue?: JobQueue
}

/** The points whose code a push can change: `p` is a row of `open_points`. */
const isFollowed = (tx: OrgTx) => tx.fragment`(p.kind = 'oddity' and p.state in ('open', 'decided') and p.verdict is distinct from 'fix')`

/** Queues a job for each project with an oddity in the repository that was pushed to; answers the projects. Any number of times. */
export async function oddityJobsForPush(o: Omit<OddityPushOptions, 'bus'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push || push.branch === null || !repositoryId || !o.enabled(e.orgId)) return []
  const queue = o.queue ?? createJobQueue(o.db)
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const projects = await tx.named('specs.oddities.push_projects')<{ projectId: string }>`
        select c.project_id as "projectId" from spec_project_repositories c join spec_projects j on j.org_id = c.org_id and j.id = c.project_id and j.archived_at is null and not ${readOnlyRow(tx, tx.fragment`j`)}
        where c.org_id = ${tx.orgId} and c.git_repository_id = ${repositoryId}
          and exists (select 1 from open_point_code x join open_points p on p.org_id = x.org_id and p.id = x.point_id where x.org_id = c.org_id and x.repository_id = c.id and ${isFollowed(tx)})
        order by c.project_id`
      for (const { projectId } of projects) {
        await queue.enqueue({ kind: ODDITY_PUSH_JOB, orgId: e.orgId, payload: { projectId, repositoryId }, dedupeKey: `specs-oddities-push:${projectId}:${repositoryId}:${pushKey(commit, e.deliveryId)}`, maxAttempts: MAX_ATTEMPTS }, tx)
      }
      return projects.map((p) => p.projectId)
    },
    { name: ODDITY_PUSH_SUBSCRIBER },
  )
}

const subscribed = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); again on the same bus takes the place of the first. Returns what removes it. */
export function followOddityPushes(o: OddityPushOptions): () => void {
  subscribed.get(o.bus)?.()
  const off = o.bus.subscribe(ODDITY_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await oddityJobsForPush(o, e)
  })
  const remove = () => {
    off()
    if (subscribed.get(o.bus) === remove) subscribed.delete(o.bus)
  }
  subscribed.set(o.bus, remove)
  return remove
}

// ── the job ─────────────────────────────────────────────────────────────────

export interface OddityFollowEnv extends CodeCheckEnv {
  notifier?: SpecsNotifier | undefined
  deputies?: ((orgId: string) => DeputiesAt) | undefined
}

export interface FollowedOddities {
  /** Places whose file was looked at. */
  looked: number
  moved: number
  changed: number
  gone: number
  back: number
}

/** A place as a push finds it. */
interface Place {
  pointId: string
  position: number
  path: string
  /** Null for the whole file. */
  lineFrom: number | null
  lineTo: number | null
  commit: string | null
  text: string | null
  goneAt: Date | null
}

type Now = { is: 'here' | 'changed'; path: string; range: CodeRange | null; text: string | null } | { is: 'gone' } | { is: 'unread' }

/** `exists`: it holds no text, or too much of it. */
type FileAt = string[] | 'exists' | null

/** One run's reads: each file once for each commit. */
class Files {
  private readonly read = new Map<string, Promise<FileAt>>()
  private readonly slot = atMost(READS_AT_ONCE)
  constructor(
    private readonly host: GitHostClient,
    private readonly ref: RepoRef,
    private readonly codePage: CodeRepository['codePage'],
  ) {}
  at(commit: string, path: string): Promise<FileAt> {
    const key = JSON.stringify([commit, path])
    let file = this.read.get(key)
    if (!file) {
      file = this.slot(async () => {
        const got = await this.host.readFileAt(this.ref, commit, path, CODE_FILE_MAX_BYTES)
        if (!got) return null
        const text = got.bytes && codeFileText(path, got.bytes, this.codePage)
        return text === null ? 'exists' : codeFileLines(path, text)
      })
      this.read.set(key, file)
    }
    return file
  }
}

const linesIn = (file: FileAt): string[] | null => (Array.isArray(file) ? file : null)
const extensionOf = (path: string) => /\.[^./]*$/.exec(path)?.[0] ?? ''
/** Lines as they are kept: with their credentials masked, when the kept ones are. */
const like = (words: string, lines: string[] | null): string[] | null => (lines && words.includes(REDACTED_VALUE) ? redactSecretsInText(lines.join('\n')).split('\n') : lines)

/** Where a place is at the head. `changes`: what the push changed, when the host says it. */
async function placeAt(files: Files, p: Place, changes: readonly ComparedFileChanges[], base: string | null, head: string): Promise<Now> {
  const path = changes.find((f) => f.status === 'renamed' && f.previousPath === p.path)?.path ?? p.path
  const after = await files.at(head, path)
  if (p.lineFrom === null) return after === null ? { is: 'gone' } : { is: 'here', path, range: null, text: null }
  // nobody could read the lines when they were named: there is nothing to look for
  const words = p.text
  if (words === null || after === 'exists') return { is: 'unread' }
  const at = { from: p.lineFrom, to: p.lineTo ?? p.lineFrom }
  const read = (lines: readonly string[], range: CodeRange) => storedLines(redactSecretsInText(codeText(lines, range)))
  const before = after === null || base === null ? null : linesIn(await files.at(base, p.path))
  const change = after && fileChange(like(words, before), like(words, after)!)
  // a place that was read with the numbers of a mainframe's cards still has them
  const said = (lines: readonly string[]) => cardCode(p.path, lines).of(words)
  let found: Now = { is: 'gone' }
  if (change) {
    const now = followCode(change, said(before ?? after), at)
    if (now.state === 'here') return { is: 'here', path, range: now.range, text: words }
    // what somebody wrote where lines had been taken away is not those lines
    if (now.state === 'changed' && p.goneAt === null) found = { is: 'changed', path, range: now.range, text: read(after, now.range) }
  }
  if (!isTelling(words, found.is === 'changed')) return found
  const others = changes.filter((f) => f.status !== 'removed' && f.status !== 'unchanged' && f.path !== path && extensionOf(f.path) === extensionOf(p.path)).slice(0, FILES_LOOKED_THROUGH)
  for (const f of others) {
    const there = linesIn(await files.at(head, f.path))
    if (!there) continue
    const was = f.status === 'added' || base === null ? null : linesIn(await files.at(base, f.previousPath ?? f.path))
    const range = newPlace(fileChange(like(words, was), like(words, there)!), said(before ?? there))
    if (range && fits(range)) return { is: 'here', path: f.path, range, text: words }
  }
  return found
}

/** Follows the oddities of a project in a Git repository to the head of its default branch. See the head of the file. */
export async function followOddities(env: OddityFollowEnv, orgId: string, input: { projectId: string; repositoryId: string }): Promise<FollowedOddities> {
  const counts: FollowedOddities = { looked: 0, moved: 0, changed: 0, gone: 0, back: 0 }
  const { projectId, repositoryId } = input
  const repo = await env.db.withOrg(orgId, async (tx) => ((await findOpenProject(tx, projectId)) && (await codeRepositories(tx, projectId)).find((r) => r.gitRepositoryId === repositoryId)) || null, { name: 'specs.oddities.push_repository' })
  if (!repo || repo.silent) return counts
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const head = await host.getBranchHead(ref, repo.defaultBranch ?? 'main')
  if (!head) return counts
  const files = new Files(host, ref, repo.codePage)
  const behind = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.oddities.behind')<Place>`
      select x.point_id as "pointId", x.position, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.commit_sha as commit, x.lines as text, x.gone_at as "goneAt"
      from open_point_code x join open_points p on p.org_id = x.org_id and p.id = x.point_id
      where x.org_id = ${tx.orgId} and x.repository_id = ${repo.id} and x.commit_sha is distinct from ${head.commitSha} and ${isFollowed(tx)}
      order by x.point_id, x.position`,
    { name: 'specs.oddities.behind' },
  )
  const byBase = [...Map.groupBy(behind, (p) => p.commit)].slice(0, BASES)
  const now = new Map<string, Array<{ place: Place; now: Now }>>()
  for (const [base, places] of byBase) {
    const compared = base === null ? null : ((await host.compareCommits?.(ref, base, head.commitSha)) ?? null)
    const changes = compared?.files ?? []
    // a push that dropped commits, or one of very many files: the comparison does not list all of them
    const all = compared && !compared.truncated && (compared.status === 'ahead' || compared.status === 'identical') ? new Set(changes.flatMap((f) => [f.path, ...(f.previousPath ? [f.previousPath] : [])])) : null
    for (const place of places) {
      let found: Now
      // it was there at `base`, also one that is gone: its commit is the last that had it
      if (all && !all.has(place.path)) found = { is: 'here', path: place.path, range: place.lineFrom === null ? null : { from: place.lineFrom, to: place.lineTo ?? place.lineFrom }, text: place.text }
      else {
        counts.looked++
        found = await placeAt(files, place, changes, base, head.commitSha)
      }
      if (found.is !== 'unread') now.set(place.pointId, [...(now.get(place.pointId) ?? []), { place, now: found }])
    }
  }
  for (const [pointId, places] of now) await env.db.withOrg(orgId, (tx) => write(tx, env, pointId, places, head.commitSha, counts), { name: 'specs.oddities.push_write' })
  if (behind.length > 0) env.logger.info('Oddities followed a push', { event: 'specs.oddities.followed', org_id: orgId, project_id: projectId, repository_id: repo.id, commit: head.commitSha.slice(0, 12), ...counts })
  return counts
}

/** Writes where the places of one oddity are, and asks who looks after it when their code is not what it was. */
async function write(tx: OrgTx, env: OddityFollowEnv, pointId: string, places: ReadonlyArray<{ place: Place; now: Now }>, commit: string, counts: FollowedOddities): Promise<void> {
  const [point] = await pointRows(tx, tx.fragment`p.id = ${pointId} and ${isFollowed(tx)}`)
  if (!point) return
  const at = new Date(env.now())
  let changed = 0
  let gone = 0
  for (const { place, now } of places) {
    if (now.is === 'unread') continue
    const mine = tx.fragment`org_id = ${tx.orgId} and point_id = ${pointId} and position = ${place.position} and path = ${place.path} and commit_sha is not distinct from ${place.commit}`
    const words = placeWords(place)
    if (now.is === 'gone') {
      // the commit stays the last one that had it
      const rows = place.goneAt ? [] : await tx.named('specs.oddities.push_gone')`update open_point_code set gone_at = ${at} where ${mine} and gone_at is null returning 1`
      if (rows.length === 0) continue
      gone++
      await insertEvent(tx, point, { userId: null, source: 'system' }, { event: 'code_gone', body: `${words} (${commit.slice(0, 7)})` }, at)
      continue
    }
    const rows = await tx.named('specs.oddities.push_here')`
      update open_point_code set path = ${now.path}, line_from = ${now.range?.from ?? null}, line_to = ${now.range?.to ?? null}, lines = ${now.text}, commit_sha = ${commit}, gone_at = null where ${mine} returning 1`
    if (rows.length === 0) continue
    if (place.goneAt) counts.back++
    else if (now.is === 'here' && (now.path !== place.path || now.range?.from !== (place.lineFrom ?? undefined))) counts.moved++
    if (now.is === 'changed') {
      changed++
      await insertEvent(tx, point, { userId: null, source: 'system' }, { event: 'code_changed', body: `${words} (${commit.slice(0, 7)})` }, at)
    }
  }
  counts.changed += changed
  counts.gone += gone
  if (gone > 0 || changed > 0) await notifyLookAgain(tx, env, point, { why: gone > 0 ? 'code_gone' : 'code_changed', key: commit })
}

export function registerOddityPushJob(registry: JobRegistry, deps: { env: () => OddityFollowEnv; enabled: (orgId: string) => boolean }): void {
  if (registry.has(ODDITY_PUSH_JOB)) return
  registry.register(ODDITY_PUSH_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002' },
    maxAttempts: MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const { projectId, repositoryId } = payload
      if (!ctx.orgId || typeof projectId !== 'string' || !UUID.test(projectId) || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || !deps.enabled(ctx.orgId)) return
      const env = deps.env()
      try {
        await followOddities(env, ctx.orgId, { projectId, repositoryId })
      } catch (err) {
        const later = hostFailure(err, env.now())
        if (later instanceof Date) throw new RetryJobAt(later, 'the host asks to wait')
        if (later === 'backoff') throw err
        // no access: the next push after someone gave it back goes on from the same commit
        env.logger.warn('A repository could not be read to follow oddities', { event: 'specs.oddities.host_silent', repository_id: repositoryId, error: err instanceof Error ? err.name : 'unknown' })
      }
    },
  })
}
