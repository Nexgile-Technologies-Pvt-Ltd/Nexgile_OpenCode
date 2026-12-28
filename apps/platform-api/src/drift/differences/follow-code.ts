/**
 * DFT-1: the differences follow their code through pushes to the default branch (`drift.differences.push`), on every host,
 * as the evidence of rules does (specs/rule-evidence/pushes.ts, whose subscription this copies).
 *
 * The job goes from the commit a place was last read at to the head the branch has by then. Of a file the push did not touch
 * only the commit is written. Else the file is read at the head, and the code is looked for by its name (`KEEP_DAYS`), or by the shape
 * of its lines:
 *   - It stands there, at whatever line, or in the file that took its place: the place has the new lines.
 *   - Its line says something else: what it says and the value it comes to follow. When all sides come to one value the
 *     difference is **gone**, with the commit; when one that was gone is not in step any more it is open again.
 *   - It is nowhere: the place says so (`gone_at`), and the difference stays for the next check of the agent.
 * A place that was kept without its extract, because the host did not answer (check-code.ts), is read whatever the push touched.
 *
 * DFT-2: the differences of a pull request that is not merged stand at its own commits. `followPullRequest` brings them to its new
 * head after the check of that head: what its author repaired, or took out again, is gone.
 *
 * Two pushes at once cannot undo each other: a place is written only while it is at the commit it was read at. What the
 * host did not answer is tried again. Log: `drift.differences.followed` with counts and a short commit, never a path.
 */
import type { OrgTx } from '@nexgile/db'
import { codeLinesOf } from '@nexgile/spec-model/code-evidence'
import { followValue, locateCode } from '@nexgile/spec-model/differences'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import { findLiveProject } from '../../specs/authz.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { atMost, CODE_FILE_MAX_BYTES, codeRepositories, hostFailure, READS_AT_ONCE, type CodeRepository } from '../../specs/rule-evidence/check.ts'
import { codeFileText } from '../../specs/rule-evidence/file-text.ts'
import type { DifferencesEnv } from './env.ts'
import { outcome } from './follow-text.ts'
import { askToFollow, askToMark, askToTell, DIFFERENCES_PUSH_JOB, PUSH_ATTEMPTS } from './queue.ts'
import { changed, endDifference, openAgain, SYSTEM } from './states.ts'
import { isShownOtherwise, lockRows, placesOf, type PlaceRow } from './store.ts'
import { codeSide } from './words.ts'

export const DIFFERENCES_PUSH_SUBSCRIBER = 'drift.differences.pushes'
/** Commits one run compares with the head; places read at others follow with the next push. */
const BASES = 40
/** Files of a push that are looked through for code that left its own. */
const FILES_LOOKED_THROUGH = 40

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ---- the push ----

export interface PushOptions {
  bus: GitEventBus
  db: DifferencesEnv['db']
  enabled: (orgId: string) => boolean
}

/** Queues a job for each project with a difference in the repository that was pushed to; answers the projects. Any number of times. */
export async function differenceJobsForPush(o: Omit<PushOptions, 'bus'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push || push.branch === null || !repositoryId || !o.enabled(e.orgId)) return []
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const projects = await tx.named('drift.differences.push_projects')<{ projectId: string }>`
        select c.project_id as "projectId" from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
        where c.org_id = ${tx.orgId} and c.git_repository_id = ${repositoryId} and exists (select 1 from drift_difference_places x where x.org_id = c.org_id and x.project_id = c.project_id and x.repository_id = c.git_repository_id)
        order by c.project_id`
      for (const { projectId } of projects) {
        await askToFollow(tx, { projectId, repositoryId }, pushKey(commit, e.deliveryId))
      }
      return projects.map((p) => p.projectId)
    },
    { name: DIFFERENCES_PUSH_SUBSCRIBER },
  )
}

const subscribed = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); again on the same bus takes the place of the first. Returns what removes it. */
export function followDifferencePushes(o: PushOptions): () => void {
  subscribed.get(o.bus)?.()
  const off = o.bus.subscribe(DIFFERENCES_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await differenceJobsForPush(o, e)
  })
  const remove = () => {
    off()
    if (subscribed.get(o.bus) === remove) subscribed.delete(o.bus)
  }
  subscribed.set(o.bus, remove)
  return remove
}

// ---- the job ----

export interface Followed {
  /** Places whose file was read. */
  looked: number
  gone: number
  opened: number
}

interface Found {
  path: string
  lines: string[]
  line: number
}

/** The files of one commit, each read once. */
class Files {
  private readonly read = new Map<string, Promise<string[] | null | 'unread'>>()
  private readonly slot = atMost(READS_AT_ONCE)
  constructor(
    private readonly host: GitHostClient,
    private readonly ref: RepoRef,
    private readonly commit: string,
    private readonly codePage: CodeRepository['codePage'],
  ) {}
  /** Null: no such file; `unread`: it holds no text, or too much of it. */
  lines(path: string): Promise<string[] | null | 'unread'> {
    let file = this.read.get(path)
    if (!file) {
      file = this.slot(async () => {
        const got = await this.host.readFileAt(this.ref, this.commit, path, CODE_FILE_MAX_BYTES)
        if (!got) return null
        const text = got.bytes && codeFileText(path, got.bytes, this.codePage)
        return text === null ? 'unread' : codeLinesOf(text)
      })
      this.read.set(path, file)
    }
    return file
  }
}

const extensionOf = (path: string) => /\.[^./]*$/.exec(path)?.[0] ?? ''
const isNamed = (p: PlaceRow) => p.names.some((n) => !n.endsWith('()'))

/** Where a place's code stands at the head: null when it is in none of the files the push changed; `unread` when its file cannot be read. */
async function find(files: Files, changes: readonly ComparedFileChanges[] | null, p: PlaceRow): Promise<Found | null | 'unread'> {
  const renamed = changes?.find((f) => f.status === 'renamed' && f.previousPath === p.path)?.path
  const path = renamed ?? p.path!
  const lines = await files.lines(path)
  if (lines === 'unread') return 'unread'
  const line = lines && locateCode(lines, p, p.lineFrom!)
  if (lines && line) return { path, lines, line }
  // it may have moved to another file: only a name is telling enough to look for it there, and only when one file has it
  if (!isNamed(p)) return null
  const others = (changes ?? []).filter((f) => f.status !== 'removed' && f.status !== 'unchanged' && f.path !== path && extensionOf(f.path) === extensionOf(p.path!)).slice(0, FILES_LOOKED_THROUGH)
  const found: Found[] = []
  for (const f of others) {
    const there = await files.lines(f.path)
    const at = there && there !== 'unread' ? locateCode(there, p, 1) : null
    if (at) found.push({ path: f.path, lines: there as string[], line: at })
  }
  return found.length === 1 ? found[0]! : null
}

/** A place as its code stands at the head. */
function placeNow(p: PlaceRow, found: Found, commit: string, at: Date): PlaceRow {
  const size = p.lineTo! - p.lineFrom! + 1
  // the line it is known by, in the lines that were kept
  const own = (locateCode((p.says ?? '').split('\n'), p, 1) ?? 1) - 1
  const from = Math.max(1, found.line - own)
  const to = Math.min(found.lines.length, Math.max(found.line, from + size - 1))
  const said = codeSide(found.lines.slice(from - 1, to).join('\n'), from, { file: found.lines })
  const place: PlaceRow = { ...p, commit, path: found.path, lineFrom: said?.lineFrom ?? from, lineTo: said?.lineTo ?? to, goneAt: null }
  if (!said || said.says === p.says) return place
  // read for the first time (check-code.ts)
  if (p.says === null) return { ...place, says: said.says }
  const value = p.value === null || p.says === null ? null : followValue(p.says, said.says, p.value, 'code')
  return { ...place, says: said.says, value, since: at, byUserId: null, byName: null, changedAt: at }
}

/** Follows a project's differences in a Git repository to the head of its default branch. See the head of the file. */
export async function followCodeOfDifferences(env: DifferencesEnv, orgId: string, input: { projectId: string; repositoryId: string }): Promise<Followed> {
  const counts: Followed = { looked: 0, gone: 0, opened: 0 }
  const { projectId, repositoryId } = input
  const repo = await env.db.withOrg(orgId, async (tx) => ((await findLiveProject(tx, projectId)) && (await codeRepositories(tx, projectId)).find((r) => r.gitRepositoryId === repositoryId)) || null, { name: 'drift.differences.push_repository' })
  if (!repo || repo.silent) return counts
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const head = await host.getBranchHead(ref, repo.defaultBranch ?? 'main')
  if (!head) return counts
  const files = new Files(host, ref, head.commitSha, repo.codePage)
  const behind = await env.db.withOrg(
    orgId,
    (tx) => tx.named('drift.differences.behind')<{ id: string; commit: string }>`
      select x.difference_id as id, x.commit_sha as commit from drift_difference_places x join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id
      where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id = ${repositoryId} and (x.commit_sha <> ${head.commitSha} or x.says is null) and not d.before_merge and d.ended_why is distinct from 'same'
      order by x.commit_sha, x.difference_id`,
    { name: 'drift.differences.behind' },
  )
  const byBase = new Map<string, string[]>()
  for (const b of behind) byBase.set(b.commit, [...(byBase.get(b.commit) ?? []), b.id])
  for (const [base, ids] of [...byBase].slice(0, BASES)) {
    const compared = (await host.compareCommits?.(ref, base, head.commitSha)) ?? null
    // a push that dropped commits, or one of very many files: the comparison does not list all of them
    const all = compared && !compared.truncated && (compared.status === 'ahead' || compared.status === 'identical') ? new Set(compared.files.flatMap((f) => [f.path, ...(f.previousPath ? [f.previousPath] : [])])) : null
    for (const id of new Set(ids)) {
      const read = await env.db.withOrg(orgId, async (tx) => (await placesOf(tx, [id])).get(id) ?? [], { name: 'drift.differences.push_places' })
      const now = new Map<number, PlaceRow>()
      const at = new Date(env.now())
      for (const p of read) {
        if (p.repositoryId !== repositoryId || p.commit !== base) continue
        // code that was not found any more may have come back in any file, and nobody has read one that is kept without its extract
        if (all && !all.has(p.path!) && p.goneAt === null && p.says !== null) {
          now.set(p.position, { ...p, commit: head.commitSha })
          continue
        }
        counts.looked++
        const found = await find(files, compared?.files ?? null, p)
        if (found === 'unread') continue
        now.set(p.position, found ? placeNow(p, found, head.commitSha, at) : { ...p, commit: head.commitSha, goneAt: p.goneAt ?? at })
      }
      if (now.size > 0) await env.db.withOrg(orgId, (tx) => write(tx, env, id, base, now, { repositoryId, commit: head.commitSha, projectId, at }, counts), { name: 'drift.differences.push_write' })
    }
  }
  if (behind.length > 0) env.logger.info('Differences followed a push', { event: 'drift.differences.followed', org_id: orgId, project_id: projectId, repository_id: repositoryId, commit: head.commitSha.slice(0, 12), ...counts })
  return counts
}

/** The differences of a pull request that is not merged, at its new head `commit`; those that the check of this head `found` itself are left alone. */
export async function followPullRequest(env: DifferencesEnv, orgId: string, input: { projectId: string; repositoryId: string; number: number; commit: string; found: ReadonlySet<string> }): Promise<Followed> {
  const counts: Followed = { looked: 0, gone: 0, opened: 0 }
  const { projectId, repositoryId, commit } = input
  const { repo, behind } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      repo: (await codeRepositories(tx, projectId)).find((r) => r.gitRepositoryId === repositoryId),
      behind: await tx.named('drift.differences.behind_pull_request')<{ id: string }>`
        select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.pr_repository_id = ${repositoryId} and d.pr_number = ${input.number} and d.before_merge and d.state <> 'gone' order by d.id`,
    }),
    { name: 'drift.differences.behind_pull_request' },
  )
  const left = behind.filter((d) => !input.found.has(d.id))
  if (!repo || repo.silent || left.length === 0) return counts
  const files = new Files(env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, commit, repo.codePage)
  for (const { id } of left) {
    const read = await env.db.withOrg(orgId, async (tx) => (await placesOf(tx, [id])).get(id) ?? [], { name: 'drift.differences.push_places' })
    const now = new Map<number, PlaceRow>()
    const at = new Date(env.now())
    let base: string | null = null
    for (const p of read) {
      // code of an earlier head: all places of one check stand at one commit
      if (p.repositoryId !== repositoryId || p.commit === null || p.commit === commit || (base !== null && p.commit !== base)) continue
      base = p.commit
      counts.looked++
      const found = await find(files, null, p)
      if (found !== 'unread') now.set(p.position, found ? placeNow(p, found, commit, at) : { ...p, commit, goneAt: p.goneAt ?? at })
    }
    if (base !== null && now.size > 0) await env.db.withOrg(orgId, (tx) => write(tx, env, id, base!, now, { repositoryId, commit, projectId, at, isPullRequest: true }, counts), { name: 'drift.differences.push_write' })
  }
  env.logger.info('Differences followed a pull request', { event: 'drift.differences.followed', org_id: orgId, project_id: projectId, repository_id: repositoryId, commit: commit.slice(0, 12), ...counts })
  return counts
}

async function write(tx: OrgTx, env: DifferencesEnv, id: string, base: string, now: ReadonlyMap<number, PlaceRow>, push: { repositoryId: string; commit: string; projectId: string; at: Date; isPullRequest?: true }, counts: Followed): Promise<void> {
  const difference = (await lockRows(tx, [id])).get(id)
  if (!difference || difference.beforeMerge !== Boolean(push.isPullRequest)) return
  const before = (await placesOf(tx, [id])).get(id) ?? []
  let isNews = false
  let isOther = false
  const after: PlaceRow[] = []
  for (const p of before) {
    const next = now.get(p.position)
    // another run, or a check, wrote it since it was read
    if (!next || p.repositoryId !== push.repositoryId || p.commit !== base || p.path === null) {
      after.push(p)
      continue
    }
    after.push(next)
    isNews ||= next.says !== p.says || (next.goneAt === null) !== (p.goneAt === null)
    isOther ||= isShownOtherwise(p, next)
    await tx.named('drift.differences.follow_code')`
      update drift_difference_places set commit_sha = ${next.commit}, path = ${next.path}, line_from = ${next.lineFrom}, line_to = ${next.lineTo}, says = ${next.says}, value = ${next.value}, since = ${next.since},
        by_user_id = ${next.byUserId}, by_name = ${next.byName}, changed_at = ${next.changedAt}, gone_at = ${next.goneAt}
      where org_id = ${tx.orgId} and difference_id = ${id} and position = ${p.position}`
  }
  // a pull request that no longer has the code has nothing to decide; on the default branch it may only have another name
  const isTakenOut = Boolean(push.isPullRequest) && after.some((p) => p.kind === 'code') && after.every((p) => p.kind !== 'code' || p.goneAt !== null)
  const became = isTakenOut ? 'gone' : isNews ? outcome(difference, before, after) : null
  if (became === 'gone') {
    await endDifference(tx, env.events, SYSTEM, difference, { why: 'agree', repositoryId: push.repositoryId, commit: push.commit }, push.at)
    counts.gone++
  } else if (became === 'open') {
    await openAgain(tx, env.events, SYSTEM, difference, 'code', push.at)
    await askToTell(tx, push.projectId, `push:${push.repositoryId}:${push.commit}`, push.at.getTime())
    counts.opened++
  } else if (isNews) await tx.named('drift.differences.touch')`update drift_differences set ${changed(tx, push.at)} where org_id = ${tx.orgId} and id = ${id}`
  // it still differs, in another way or in other lines: its marks say so
  if (became === null && isOther && !difference.beforeMerge) await askToMark(tx, id, { by: null })
}

export function registerDifferencePushJob(registry: JobRegistry, envOf: () => DifferencesEnv): void {
  if (registry.has(DIFFERENCES_PUSH_JOB)) return
  registry.register(DIFFERENCES_PUSH_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002' },
    maxAttempts: PUSH_ATTEMPTS,
    async handler(payload, ctx) {
      const { projectId, repositoryId } = payload
      if (!ctx.orgId || typeof projectId !== 'string' || !UUID.test(projectId) || typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return
      const env = envOf()
      if (!env.enabled(ctx.orgId)) return
      try {
        await followCodeOfDifferences(env, ctx.orgId, { projectId, repositoryId })
      } catch (err) {
        const later = hostFailure(err, env.now())
        if (later instanceof Date) throw new RetryJobAt(later, 'the host asks to wait')
        if (later === 'backoff') throw err
        // no access: the next push after someone gave it back goes on from the same commit
        env.logger.warn('A repository could not be read to follow differences', { event: 'drift.differences.host_silent', repository_id: repositoryId, error: err instanceof Error ? err.name : 'unknown' })
      }
    },
  })
}
