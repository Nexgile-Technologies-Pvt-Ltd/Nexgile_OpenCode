/**
 * The pull request of one branch that is brought into another one (BLD-9, docs/agents/bring-into.md#as-a-pull-request).
 *
 * The request has a branch of its own at the host: one commit on top of the target, with everything that comes and with what a person decided. So what
 * somebody merges there is what people saw in Studio. When the source has something newer, the same request gets one commit more. When the target went on
 * meanwhile, there is a new request, and the old one is closed: no host takes a commit with two parents from outside.
 *
 * - `studio.promotions.request` (payload `{ promotionId }`): makes the request, puts something newer into it, looks at it, or closes it. Every step is kept as soon as
 *   the host has done it: a job that dies goes on where the last one was. The job never merges. Once somebody has, the round of the target takes it in
 *   (git/round.ts), like every other change of the repository.
 * - `studio.promotions.requests`, every minute: asks for those that nobody has looked at. Where the host tells of each merge by itself, that is only a second look.
 */
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { lineOfSecret } from '@nexgile/agent-spec/secrets'
import { wholeText, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { STUDIO_PROMOTION_PROBLEMS, type StudioPromotionProblem } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { GitHostBranchMovedError, gitBlobSha } from '../../specs/repo-sync/git-host.ts'
import type { BranchActor, BranchEnv } from '../branches/service.ts'
import { commitOn, folderAt, freeName, writing, type FolderPlace } from '../git/commit.ts'
import { hostOf, PLACE_WAIT_MS, type StudioGitEnv } from '../git/env.ts'
import { ATTRIBUTES_FILE, ATTRIBUTES_TEXT } from '../git/folder.ts'
import { askGit, findLink, type LinkRow } from '../git/links.ts'
import { OWN_BRANCHES } from '../git/outside.ts'
import { PASSING, problemOfHost, type ProblemFacts } from '../git/problems.ts'
import type { InOrg } from '../git/versions.ts'
import { uuidList } from '../lists.ts'
import { findProject } from '../projects/store.ts'
import { endWithout } from './arrive.ts'
import { placeOf, valuesToKeep } from '../ways/conditions.ts'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import { Branches } from './branches.ts'
import { isTaken, keepRequest, leaveOver, leftOf, letGo, takePromotion, waitingAt, type PromotionRequest, type PromotionRow, type RequestBranch } from './store.ts'
import { changesBetween } from './trees.ts'

export const REQUEST_JOB = 'studio.promotions.request'
export const REQUESTS_JOB = 'studio.promotions.requests'
const EVERY_SECONDS = 60
/** Requests of one sweep: those looked at longest ago go first. */
const BATCH = 300
const DAY_MS = 86_400_000
/** So long after the last look somebody looks again: where the host tells of a merge by itself, and where it does not. */
const TOLD_MS = 10 * 60_000
const UNTOLD_MS = 45_000
/** The first wait after a host that did not answer, and the longest. */
const SOONEST_MS = 20_000
const LATEST_MS = 10 * 60_000
const AFTER_MS = 5_000
const TITLE_CHARS = 200
const NAMED_FILES = 20

const NOBODY = { userId: null, audit: { type: 'webhook', id: null }, meta: { requestId: null, ip: null, userAgent: null } } as const

/** `key`: two of the same ask only once. */
export async function askRequest(queue: JobQueue, tx: OrgTx, promotionId: string, key: string = crypto.randomUUID(), runAt?: Date): Promise<void> {
  await queue.enqueue({ kind: REQUEST_JOB, payload: { promotionId }, dedupeKey: `${REQUEST_JOB}:${promotionId}:${key}`, ...(runAt && { runAt }) }, tx)
}

/** A person ends one that waits. Nobody wants its pull request any more, so the job closes it at the host. */
export async function takeBack(env: BranchEnv, tx: OrgTx, by: BranchActor, row: PromotionRow): Promise<void> {
  const { request } = row
  await endWithout(env, tx, by, row, 'withdrawn', request && { ...request, branch: null, isBehind: false, problem: null, older: leftOf(request) })
  if (request) await askRequest(env.queue, tx, row.id)
}

/** A branch is deleted: what waits to come from it, or to go into it, ends with it. */
export async function takeBackAt(env: BranchEnv, tx: OrgTx, by: BranchActor, branchId: string): Promise<void> {
  for (const row of await waitingAt(tx, branchId)) if (!row.request?.isMerged) await takeBack(env, tx, by, row)
}

/** A person changed or ended it while the job worked on it. */
class TakenAway extends Error {
  override readonly name = 'TakenAway'
}
class Stopped extends Error {
  override readonly name = 'Stopped'
  constructor(readonly problem: { code: StudioPromotionProblem; said?: string; files?: Array<{ path: string; line: number }> }) {
    super(problem.code)
  }
}

/** Those that the job tries again by itself. */
const AGAIN: ReadonlySet<StudioPromotionProblem> = new Set(['target_behind', 'not_answering', 'rate_limited'])
const isKnown = (code: string): code is StudioPromotionProblem => (STUDIO_PROMOTION_PROBLEMS as readonly string[]).includes(code)

const latin = (name: string, max: number): string => name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '')
export const requestBranchName = ({ id, sourceName, targetName }: Pick<PromotionRow, 'id' | 'sourceName' | 'targetName'>): string =>
  `${OWN_BRANCHES}${latin(sourceName, 40) || 'branch'}-into-${latin(targetName, 40) || 'branch'}-${id.replaceAll('-', '').slice(-8)}`

/** What the request says. The words are in English, as everything that Studio writes into Git. */
export function requestWords(row: Pick<PromotionRow, 'sourceName' | 'sourceVersion' | 'targetName' | 'message' | 'askedByName' | 'decisions'>, about: { title: string; address: string; files: number }): { title: string; body: string; commit: string } {
  const what = `Bring "${row.sourceName}" into "${row.targetName}"`
  const name = `${about.title}: ${row.message || what}`
  const by = row.askedByName ? `${row.askedByName} asks for it.` : 'Whoever asked for it left.'
  const decided = row.decisions.length === 0 ? [] : [`Both branches had changed ${row.decisions.length === 1 ? 'one place' : `${row.decisions.length} places`}. A person decided about each in Studio.`]
  const facts = [`${what}: version ${row.sourceVersion} of the project "${about.title}" in Nexgile Studio, ${about.files} ${about.files === 1 ? 'file' : 'files'}.`, by, ...decided]
  return {
    title: name.length <= TITLE_CHARS ? name : `${wholeText(name.slice(0, TITLE_CHARS - 1))}…`,
    body: [facts.join(' '), `What changes in words and as a picture, and who said yes: ${about.address}`].join('\n\n'),
    commit: [row.message || what, facts.join(' ')].join('\n\n'),
  }
}

export async function workOnRequest(env: StudioGitEnv, orgId: string, id: string): Promise<void> {
  if (!env.enabled(orgId) || !env.hasBranches(orgId)) return
  const inOrg: InOrg = (fn) => env.db.withOrg(orgId, fn, { name: REQUEST_JOB })
  const leaseId = crypto.randomUUID()
  const held = await inOrg(async (tx) => {
    const row = await takePromotion(tx, id, leaseId, new Date(env.now()))
    // another job has it now, and may have looked at the host before what this one was asked for
    if (!row && (await isTaken(tx, id))) await askRequest(env.queue, tx, id, `after:${Math.floor(env.now() / AFTER_MS)}`, new Date(env.now() + AFTER_MS))
    return row && { row, link: await findLink(tx, row.targetId), main: (await findProject(tx, row.projectId))! }
  })
  if (!held) return
  const work = new Work(env, inOrg, orgId, leaseId, held.row, held.link)
  try {
    if (held.main.deletedAt) return
    await work.run()
  } catch (err) {
    if (!(err instanceof TakenAway)) {
      const facts = err instanceof Stopped ? err.problem : err instanceof GitHostBranchMovedError ? { code: 'not_answering' as const } : problemOfHost(err, false)
      if (!facts) throw err
      // whoever took it away asked for a job of their own, which may have found this one at work
      if (await work.stop(facts)) return
    }
    await inOrg((tx) => askRequest(env.queue, tx, id))
  } finally {
    await inOrg((tx) => letGo(tx, id, leaseId, new Date(env.now())))
  }
}

class Work {
  private request: PromotionRequest

  constructor(
    private readonly env: StudioGitEnv, private readonly inOrg: InOrg, private readonly orgId: string, private readonly leaseId: string,
    private readonly row: PromotionRow, private readonly link: LinkRow | null,
  ) {
    this.request = row.request!
  }

  async run(): Promise<void> {
    const { link, row } = this
    if (!link || link.removed) throw new Stopped({ code: 'repository_gone' })
    const place: FolderPlace = { ...hostOf(this.env, this.orgId, link), provider: link.provider, folder: link.folder }
    if (row.state === 'open') {
      if (this.request.number === null) await this.make(place, link)
      else if (await this.look(place)) await this.putNewer(place, link)
    }
    // a new one is there before the old one goes: whoever follows the old one finds the way
    for (const one of [...this.request.older]) await this.close(place, link, one)
  }

  private get now(): Date {
    return new Date(this.env.now())
  }

  private async keep(change: Partial<PromotionRequest>): Promise<void> {
    const next = { ...this.request, ...change }
    if (!(await this.inOrg((tx) => keepRequest(tx, this.row.id, this.leaseId, this.now, next)))) throw new TakenAway()
    this.request = next
  }

  /** Why it does not go on. False when somebody took it away meanwhile. */
  async stop(facts: ProblemFacts | Stopped['problem']): Promise<boolean> {
    const code = isKnown(facts.code) ? facts.code : 'refused'
    const files = (facts.files ?? []).flatMap(({ path, line }) => (line === undefined ? [] : [{ path, line }])).slice(0, NAMED_FILES)
    const before = this.request.problem?.code === code ? this.request.problem.since : this.now.toISOString()
    const wait = Math.min(LATEST_MS, Math.max(SOONEST_MS, this.env.now() - Date.parse(before)))
    const retryAt = AGAIN.has(code) ? (('retryAt' in facts && facts.retryAt) || new Date(this.env.now() + wait)) : null
    this.env.logger.info('A pull request of Studio does not go on', { event: 'studio.promotions.stopped', org_id: this.orgId, project_id: this.row.projectId, provider: this.link?.provider ?? null, problem: code })
    try {
      await this.keep({ problem: { code, since: before, said: facts.said?.slice(0, 400) ?? null, files, retryAt: retryAt?.toISOString() ?? null } })
    } catch (err) {
      if (err instanceof TakenAway) return false
      throw err
    }
    if (retryAt) await this.inOrg((tx) => askRequest(this.env.queue, tx, this.row.id, `again:${this.leaseId}`, retryAt))
    return true
  }

  // ── making it ──────────────────────────────────────────────────────────────

  /** The commit of the target on which the branch stands: the one that holds its newest version, so that nothing else comes along. */
  private async baseOf(link: LinkRow): Promise<{ version: number; commit: string }> {
    const target = await this.inOrg((tx) => findProject(tx, link.projectId))
    const { commit, version, together } = link.place
    if (!target || link.start || commit === null || together !== null || version !== target.version) throw new Stopped({ code: 'target_behind' })
    return { version, commit }
  }

  /** The words of the files that the commit needs, and those that go. */
  private async contentOn(base: { version: number }, also: ReadonlySet<string>): Promise<{ texts: Map<string, string>; gone: string[]; total: number }> {
    const { row, env, orgId } = this
    return env.places.hold({ orgId, userId: null, waitMs: PLACE_WAIT_MS }, () => this.inOrg(async (tx) => {
      const trees = (await Branches.of(tx, row.projectId)).trees()
      const target = { branch: row.targetId, version: base.version }
      const [from, into] = [await placeOf(tx, row.projectId, row.sourceId, row.sourceName), await placeOf(tx, row.projectId, row.targetId, row.targetName)]
      const sides = await trees.keeping(await trees.sides(target, { branch: row.sourceId, version: row.sourceVersion }), await valuesToKeep(tx, row.projectId, from, into))
      const { files, conflicts } = await trees.join(sides, row.decisions)
      if (conflicts.length > 0) throw new Stopped({ code: 'both_changed' })
      const changes = changesBetween(await trees.of(target), files)
      if (changes.length === 0) throw new Stopped({ code: 'nothing_new' })
      const paths = new Set([...changes.map(({ path }) => path), ...also])
      const texts = await trees.texts(files, paths)
      const secrets = [...texts].flatMap(([path, words]) => { const line = lineOfSecret(words); return line === null ? [] : [{ path, line }] })
      // it never gets into Git, where it would stay for good
      if (secrets.length > 0) throw new Stopped({ code: 'secret', files: secrets })
      return { texts, gone: [...paths].filter((path) => !texts.has(path)), total: changes.length }
    }))
  }

  private async about(): Promise<{ title: string; address: string }> {
    const { row, env } = this
    return this.inOrg(async (tx) => {
      const [org] = await tx.named('studio.git.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
      const { title } = (await findProject(tx, row.projectId))!
      return { title, address: new URL(`/o/${encodeURIComponent(org!.slug)}/studio/projects/${row.targetId}/git?bring=${row.id}`, env.publicUrl).href }
    })
  }

  private async make(place: FolderPlace, link: LinkRow): Promise<void> {
    const { host, ref } = place
    const base = await this.baseOf(link)
    const { texts, gone, total } = await this.contentOn(base, new Set())
    const words = requestWords(this.row, { ...(await this.about()), files: total })
    // kept before there is a branch: a job that is stopped now finds it again
    if (this.request.branch === null) await this.keep({ branch: await freeName(place, requestBranchName(this.row)), base, commit: null })
    const branch = this.request.branch!
    const there = await host.getBranchHead(ref, branch)
    // one that stands on an older commit of the target was left by a job that died: the next one begins again beside it
    if (there && there.commitSha !== base.commit && this.request.base?.commit !== base.commit) {
      await this.keep({ branch: null, commit: null, base: null, older: leftOf({ ...this.request, commit: there.commitSha }) })
      return this.make(place, link)
    }
    const commit = there && there.commitSha !== base.commit ? there.commitSha : await this.commit(place, { branch, isThere: there !== null, parentSha: base.commit, texts, gone, message: words.commit })
    await this.keepMade({ commit, base, headSha: commit })
    const pull = (await host.findOpenPullRequest(ref, branch, link.branch)) ?? (await writing(() => host.openPullRequest(ref, { head: branch, base: link.branch, title: words.title, body: words.body })))
    await this.keepMade({ ...pull, isBehind: false, problem: null })
  }

  /** What is at the host now is closed again when a person took it back at the same moment. */
  private async keepMade(change: Partial<PromotionRequest>): Promise<void> {
    try {
      await this.keep(change)
    } catch (err) {
      if (!(err instanceof TakenAway)) throw err
      const { number, url, branch, commit } = { ...this.request, ...change }
      await this.inOrg((tx) => leaveOver(tx, this.row.id, { number, url, branch: branch!, commit }))
      throw err
    }
  }

  private async commit(place: FolderPlace, one: Omit<Parameters<typeof commitOn>[1], 'gone'> & { gone: readonly string[] }): Promise<string> {
    const { host, ref } = place
    const parent = await host.getCommit(ref, one.parentSha)
    if (!parent) throw new GitHostBranchMovedError(one.branch)
    const folder = await folderAt(place, parent.treeSha)
    const texts = new Map([...one.texts].filter(([path, words]) => folder.files.get(path) !== gitBlobSha(bytesOfWords(words))))
    const gone = one.gone.filter((path) => folder.files.has(path) || folder.links.includes(path))
    if (texts.size + gone.length === 0) return one.parentSha
    // nothing says yet how the ends of lines are kept there
    if (folder.files.size === 0 && place.folder !== '' && !folder.hasAttributes) texts.set(ATTRIBUTES_FILE, ATTRIBUTES_TEXT)
    return commitOn(place, { ...one, texts, gone })
  }

  /** The source has something newer, or somebody decided again. */
  private async putNewer(place: FolderPlace, link: LinkRow): Promise<void> {
    if (!this.request.isBehind) return
    const base = await this.baseOf(link)
    const { branch, commit, base: before } = this.request
    if (branch === null || commit === null || before?.commit !== base.commit) {
      await this.keep({ number: null, url: null, branch: null, commit: null, base: null, headSha: null, older: leftOf(this.request) })
      return this.make(place, link)
    }
    const { host, ref } = place
    const there = await host.getCommit(ref, commit)
    const [now, was] = [there && (await folderAt(place, there.treeSha)), await host.getCommit(ref, base.commit)]
    const old = was && (await folderAt(place, was.treeSha))
    // a file that the last commit changed, and the new one does not, is again as the target has it
    const changed = new Set([...(now?.files.keys() ?? []), ...(old?.files.keys() ?? [])].filter((path) => now?.files.get(path) !== old?.files.get(path)))
    const { texts, gone, total } = await this.contentOn(base, changed)
    const words = requestWords(this.row, { ...(await this.about()), files: total })
    const next = await this.commit(place, { branch, isThere: true, parentSha: commit, texts, gone, message: words.commit })
    await this.keep({ commit: next, headSha: next, isBehind: false, problem: null })
    await writing(() => host.updatePullRequestBody(ref, this.request.number!, words.body))
  }

  // ── what becomes of it ─────────────────────────────────────────────────────

  /** True while it is open. */
  private async look({ host, ref }: FolderPlace): Promise<boolean> {
    const now = await host.readPullRequest?.(ref, this.request.number!)
    if (now?.state === 'open') {
      if (now.headSha !== this.request.headSha || (this.request.problem && !this.request.isBehind)) await this.keep({ headSha: now.headSha, ...(!this.request.isBehind && { problem: null }) })
      return true
    }
    if (now?.state === 'merged') {
      if (!this.request.isMerged) await this.keep({ isMerged: true, isBehind: false, headSha: now.headSha, problem: null })
      await this.inOrg((tx) => askGit(this.env.queue, tx, this.row.targetId))
      return false
    }
    await this.inOrg(async (tx) => {
      if (!(await keepRequest(tx, this.row.id, this.leaseId, this.now, this.request))) throw new TakenAway()
      await endWithout(this.env, tx, NOBODY, this.row, 'closed', { ...this.request, headSha: now?.headSha ?? this.request.headSha, problem: null })
    })
    return false
  }

  /** One that nobody wants any more. Its branch goes too, when nobody else pushed to it. A host that says no to this has the last word. */
  private async close({ host, ref }: FolderPlace, link: LinkRow, one: RequestBranch): Promise<void> {
    try {
      const number = one.number ?? (await host.findOpenPullRequest(ref, one.branch, link.branch))?.number ?? null
      if (number !== null && (await host.readPullRequest?.(ref, number))?.state === 'open') await host.closePullRequest(ref, number)
      const head = await host.getBranchHead(ref, one.branch)
      if (head && (one.commit === null || head.commitSha === one.commit)) await host.deleteBranch(ref, one.branch, head.commitSha)
    } catch (err) {
      const why = problemOfHost(err, true)
      if (!why || PASSING.has(why.code)) throw err
      this.env.logger.info('A host does not let Studio close its own pull request', { event: 'studio.promotions.not_closed', org_id: this.orgId, project_id: this.row.projectId, provider: link.provider, problem: why.code })
    }
    await this.keep({ older: this.request.older.filter(({ branch }) => branch !== one.branch) })
  }
}

/** Asks for the pull requests that nobody looked at for a while. */
export async function sweepRequests(env: Pick<StudioGitEnv, 'enabled' | 'hasBranches' | 'queue'>, db: Db, now: Date): Promise<number> {
  const before = (ms: number): Date => new Date(now.getTime() - ms)
  const due = await dueWhereOn(BATCH, (orgId) => env.enabled(orgId) && env.hasBranches(orgId), (without, limit) => db.system(
    'studio.git',
    (tx) => tx.named('studio.promotions.due')<{ orgId: string; id: string }>`
      select r.org_id as "orgId", r.id from studio_promotions r
        join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
        join studio_git_links l on l.org_id = r.org_id and l.project_id = r.target_id
        join repositories h on h.org_id = l.org_id and h.id = l.repository_id and h.removed_at is null
      where r.request is not null and (r.state = 'open' or jsonb_array_length(r.request->'older') > 0) and (r.lease_until is null or r.lease_until < ${now})
        and coalesce((r.request->'problem'->>'retryAt')::timestamptz, ${now}) <= ${now}
        and (r.looked_at is null or r.looked_at < case when r.request->'problem'->>'retryAt' is null and (h.provider = 'github' or h.push_reported_at >= ${before(DAY_MS)}) then ${before(TOLD_MS)}::timestamptz else ${before(UNTOLD_MS)}::timestamptz end)
        and r.org_id <> all(${uuidList(tx, without)})
      order by r.looked_at nulls first, r.id limit ${limit}`,
    { name: 'studio.promotions.due' },
  ))
  const slot = Math.floor(now.getTime() / 1000 / EVERY_SECONDS)
  for (const { orgId, id } of due) {
    await db.withOrg(orgId, (tx) => askRequest(env.queue, tx, id, `sweep:${slot}`), { name: REQUESTS_JOB })
  }
  return due.length
}

export function registerPromotionJobs(registry: JobRegistry, env: () => StudioGitEnv): void {
  if (registry.has(REQUEST_JOB)) return
  registry.register(REQUEST_JOB, {
    samplePayload: { promotionId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${REQUEST_JOB} needs the job's organisation`)
      await workOnRequest(env(), ctx.orgId, String(payload.promotionId))
    },
  })
  registry.register(REQUESTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 2,
    async handler(_payload, ctx) {
      const asked = await sweepRequests(env(), ctx.db, ctx.now())
      if (asked > 0) ctx.log.info('Pull requests of Studio are looked at', { event: REQUESTS_JOB, requests: asked })
    },
  })
}
