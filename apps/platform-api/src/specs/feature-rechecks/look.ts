/**
 * RUL-7 steps 2 and 3: the job `specs.recheck.look` compares the code of every feature with what it was when its rules
 * were last known to be right (commits.ts), and sorts the features:
 *
 * - `unchanged`: none of its files is another one. `moved`: its code is elsewhere, was cut into other files or is
 *   formatted differently, and says the same (differences.ts). Both are settled here: the commit of now is kept.
 * - `changed`: the agent has to read the difference (reading.ts). Only the names of the files are kept.
 * - `gone`: it had code, and none of it is left. The document stays.
 * - `unknown`, with a reason: nothing to compare with, or the repository cannot be read.
 *
 * Evidence is brought up to now before (`followEvidence`), so what only moved names its new lines without an agent. When
 * a push took lines of the evidence away since then, the rule has to be looked at, also where the difference says
 * nothing (a comment that was the evidence). Evidence that a push marked as changed and that is only written differently
 * by the rule of this look (other quotes, a line broken differently, a comment behind the code) is no such loss: in a
 * feature that says the same, its lines of now take its place (`isWrittenDifferently`).
 *
 * A feature with code in several repositories is what the worst of them says. A repository whose list of files is still
 * being read, and a host that asks for a later try, make the whole look wait. It fails only when no repository can be
 * read. A feature with more changed files than `RECHECK_LIMITS.filesPerFeature` is not compared, and one look reads
 * `filesPerLook` files: the features after that wait for the next one, which starts from what this one settled.
 *
 * Logs hold ids, codes and counts, never a path or a name.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { RECHECK_LIMITS, type RecheckReason, type RecheckVerdict } from '@nexgile/platform-client'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { exclusionsOf, headCode, isCodeFile, readProject, unreadable, type CoverageEnv, type ProjectLinks } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { documentsAboutReleases } from '../design-docs/document-release.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { changesOfTrees, renamesOf } from '../new-code/changes.ts'
import { compare, earlierFiles } from '../new-code/look.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, READS_AT_ONCE, type CodeCheckEnv } from '../rule-evidence/check.ts'
import { codeFileLines, codeFileText } from '../rule-evidence/file-text.ts'
import { followEvidence } from '../rule-evidence/pushes.ts'
import { takeLinesOfNow } from '../rule-evidence/rows.ts'
import { readCommits, rememberFirstCommits, writeCommits, type FeatureCommit } from './commits.ts'
import { differencesOf, mayHaveMoved, signsInOrder, type Differences, type FilePair } from './differences.ts'
import { said, type RecheckEvents } from './events.ts'
import { filesOfFeature, otherPairs, type FeatureCode, type PairToRead, type TwoTrees } from './feature-files.ts'
import { deleteOlder, insertItems, readRecheck, writeRecheck, type ComparedCommits, type NewItem, type StoredPair } from './store.ts'

export const RECHECK_LOOK_JOB = 'specs.recheck.look'
/** The first list of a large repository's files takes some minutes, and the look waits for it. */
export const RECHECK_LOOK_ATTEMPTS = 60

/** Features whose files are compared at the same time, and in memory together. */
const FEATURES_AT_ONCE = 8

export interface RecheckLookEnv extends CoverageEnv, RecheckEvents {
  evidence: CodeCheckEnv
  /** The kill switch `specs.feature_rechecks` for an organisation. */
  rechecksEnabled: (orgId: string) => boolean
  /** That of the evidence, `specs.rule_evidence`: while it is off, evidence stays where it is. */
  followsEvidence: (orgId: string) => boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a look at the code is queued in the transaction of the request only')
    },
  }),
)

export async function queueLook(tx: OrgTx, recheckId: string, now: number): Promise<void> {
  await IN_TX.enqueue({ kind: RECHECK_LOOK_JOB, payload: { recheckId }, dedupeKey: `specs-recheck-look:${recheckId}`, runAt: new Date(now), maxAttempts: RECHECK_LOOK_ATTEMPTS }, tx)
}

// ── reading files at two commits ────────────────────────────────────────────

/** The files of pairs at both commits; one that holds no text, or too much of it, is left out. `slot`: of whoever reads for several features at once. */
export async function readPairs(host: GitHostClient, ref: RepoRef, repo: Pick<ProjectRepository, 'codePage'>, commits: { from: string; to: string }, pairs: readonly PairToRead[], slot = atMost(READS_AT_ONCE)): Promise<FilePair[]> {
  const lines = (commit: string, path: string | null): Promise<string[] | null | 'unread'> =>
    path === null
      ? Promise.resolve(null)
      : slot(async () => {
          const file = await host.readFileAt(ref, commit, path, CODE_FILE_MAX_BYTES)
          if (!file) return null
          const text = file.bytes && codeFileText(path, file.bytes, repo.codePage)
          return text === null ? 'unread' : codeFileLines(path, text)
        })
  const read = await Promise.all(
    pairs.map(async (p): Promise<FilePair | null> => {
      const [before, after] = await Promise.all([lines(commits.from, p.previousPath), lines(commits.to, p.path)])
      return before === 'unread' || after === 'unread' ? null : { ...p, before, after }
    }),
  )
  return read.filter((p) => p !== null)
}

// ── one feature in one repository ───────────────────────────────────────────

interface Evidence {
  sourceId: string
  documentId: string
  state: 'checked' | 'changed' | 'gone'
  path: string
  nowPath: string | null
  lines: string
  /** What stands in the place of lines that a push changed. */
  nowLines: string | null
  changedAt: Date | null
  /** When it was named, and when a person said that it is still right after its lines had changed. */
  namedAt: Date
  keptAt: Date | null
}

/** What is said of a feature's code in one repository. */
interface Seen {
  verdict: RecheckVerdict
  reason: RecheckReason | null
  commits: ComparedCommits | null
  moved: number
  changed: number
  gone: number
  pairs: StoredPair[]
}

const SAYS_SOMETHING = /[\p{L}\p{N}]/u

/**
 * Whether evidence that a push marked as changed is only written differently. A push compares the lines sign by sign,
 * spaces and line ends apart; this look also leaves out comments, the way lines are broken and, in JavaScript, the kind
 * of quotes and the semicolons (differences.ts). Lines that say nothing by that rule are never the same: a comment that
 * was the evidence has to be looked at.
 */
export function isWrittenDifferently(e: Pick<Evidence, 'state' | 'path' | 'nowPath' | 'lines' | 'nowLines'>): boolean {
  if (e.state !== 'changed' || e.nowLines === null) return false
  const before = signsInOrder(e.lines.split('\n'), e.path)
  return SAYS_SOMETHING.test(before) && before === signsInOrder(e.nowLines.split('\n'), e.nowPath ?? e.path)
}

const seen = (verdict: RecheckVerdict, commits: ComparedCommits | null, more: Partial<Seen> = {}): Seen => ({ verdict, reason: null, commits, moved: 0, changed: 0, gone: 0, pairs: [], ...more })

/** How many files a look may still read. */
export interface Room {
  files: number
}

/** What became of a feature's files in one repository; `reason`: they were not compared. */
export type Compared = { files: number; moved: number; changed: number; gone: number; pairs: PairToRead[]; others: PairToRead[] } & (
  | { verdict: 'unchanged' | 'moved' | 'changed' | 'gone' }
  | { verdict: 'unknown'; reason: 'no_code' | 'too_many_files' | 'not_yet' }
)

/** A file at the same place with the same lines. */
const isSameFile = (p: FilePair) => p.path !== null && p.path === p.previousPath && p.before !== null && p.after !== null && p.before.join('\n') === p.after.join('\n')

/** Compares a feature's files; `evidenceIn`: the lines that were read for its rules, by the file they are in now; `read` reads files at the two commits. */
export async function compareFeature(code: FeatureCode, trees: TwoTrees, evidenceIn: (path: string) => readonly string[], lostSince: boolean, room: Room, read: (pairs: readonly PairToRead[]) => Promise<FilePair[]>): Promise<Compared> {
  const files = filesOfFeature(code, trees)
  const gone = files.pairs.filter((p) => p.path === null).length
  const out = { files: files.now.length, moved: files.moved, changed: 0, gone, pairs: files.pairs, others: [] as PairToRead[] }
  // its links name places that were not there then either
  if (files.now.length === 0 && files.before === 0) return { ...out, verdict: 'unknown', reason: 'no_code' }
  if (files.pairs.length === 0 && !lostSince) return { ...out, verdict: files.moved > 0 ? 'moved' : 'unchanged' }
  if (files.pairs.length > RECHECK_LIMITS.filesPerFeature) return files.now.length === 0 ? { ...out, verdict: 'gone' } : { ...out, verdict: 'unknown', reason: 'too_many_files' }
  if (files.pairs.length > room.files) return { ...out, verdict: 'unknown', reason: 'not_yet' }
  room.files -= files.pairs.length
  const all = await read(files.pairs)
  // a list made from a push does not know the content of the files of that push: they were read, and nothing is new in them
  const same = new Set(all.filter(isSameFile).map((p) => p.path))
  const pairs = files.pairs.filter((p) => p.path === null || !same.has(p.path))
  if (pairs.length === 0 && !lostSince) return { ...out, pairs, verdict: files.moved > 0 ? 'moved' : 'unchanged' }
  const both = all.filter((p) => !isSameFile(p))
  // lines of the feature that went into a file of others: the rest of that file stays theirs
  const unsure = new Set(pairs.flatMap((p) => (p.unsure ? [p.path] : [])))
  const isForeign = (p: FilePair) => {
    if (p.path === null || p.before === null || !unsure.has(p.path)) return false
    const old = codeSigns(p.before.join('\n'))
    const cards = cardCode(p.previousPath ?? p.path, p.before)
    return !evidenceIn(p.path).some((lines) => old.includes(codeSigns(cards.of(lines))))
  }
  const foreign = both.filter(isForeign)
  const own = both.filter((p) => !foreign.includes(p))
  const named = ({ path, previousPath }: PairToRead): PairToRead => ({ path, previousPath })
  out.others = foreign.map(named)
  out.pairs = pairs.filter((p) => !foreign.some((f) => f.path === p.path)).map(named)
  let differences: Differences = differencesOf(own, foreign)
  if (mayHaveMoved(differences)) {
    const more = otherPairs(files.pairs, trees, Math.min(RECHECK_LIMITS.otherFiles, room.files))
    room.files -= more.length
    out.others.push(...more)
    if (more.length > 0) differences = differencesOf(own, [...foreign, ...(await read(more))])
  }
  if (differences.changed.length === 0 && !lostSince) return { ...out, verdict: 'moved' }
  // nothing came in the place of what is gone: there is nothing the rules could be changed to
  if (files.now.length === 0 && differences.changed.every((d) => d.removed)) return { ...out, verdict: 'gone' }
  // a file that is gone is named as that, and not once more as a changed one
  return { ...out, verdict: 'changed', changed: differences.changed.filter((d) => !d.removed).length }
}

// ── the project ─────────────────────────────────────────────────────────────

/** The evidence of the features in a repository, as it stands after `followEvidence`. */
/** Evidence `r` of a rule that stands in its document: not of one that is gone, nor of words that are only suggested. */
const EVIDENCE_NOW = (tx: OrgTx) => tx.fragment`r.org_id = x.org_id and r.id = x.source_id and r.removed_at is null and r.anchor_gone_at is null and r.activated_at is not null`

const evidenceOf = (tx: OrgTx, projectId: string, repositoryId: string) => tx.named('specs.feature_rechecks.evidence')<Evidence>`
  select x.source_id as "sourceId", r.document_id as "documentId", x.state, x.path, x.now_path as "nowPath", coalesce(x.lines, '') as lines, x.now_lines as "nowLines", x.changed_at as "changedAt",
    r.created_at as "namedAt", r.confirmed_at as "keptAt"
  from requirement_source_code x join requirement_sources r on ${EVIDENCE_NOW(tx)}
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
  where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id = ${repositoryId} and x.state in ('checked', 'changed', 'gone')`

const group = <T>(rows: readonly T[], of: (row: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const key = of(r)
    const list = out.get(key)
    if (list) list.push(r)
    else out.set(key, [r])
  }
  return out
}

interface RepositoryLook {
  /** What is said of each feature that has code here. */
  seen: Map<string, Seen>
  /** The code files each feature has here now. */
  files: Map<string, number>
  /** Commits to keep once the look is written. */
  settled: FeatureCommit[]
  /** Evidence of settled features that is only written differently: its lines of now take its place. */
  rewritten: Rewritten[]
}

interface Rewritten {
  sourceId: string
  changedAt: Date
}

/** Every feature with code in one repository. */
async function lookAtRepository(env: RecheckLookEnv, orgId: string, project: ProjectLinks, projectId: string, repo: ProjectRepository, features: ReadonlySet<string>, room: Room): Promise<RepositoryLook> {
  // what moved is found again first, whether or not the message of the push came
  if (env.followsEvidence(orgId)) await followEvidence(env.evidence, orgId, { projectId, repositoryId: repo.id, before: null })
  // the head of now, as the evidence has it: somebody who looks has often just pushed
  const { tree, code } = await headCode(env, orgId, repo, { stale: false, cachedHead: false })
  const { evidence, commits } = await env.db.withOrg(
    orgId,
    async (tx) => {
      await rememberFirstCommits(tx, projectId, repo.id)
      return { evidence: group(await evidenceOf(tx, projectId, repo.id), (e) => e.documentId), commits: await readCommits(tx, projectId, repo.id) }
    },
    { name: 'specs.feature_rechecks.repository' },
  )
  const targets = new Map([...group(project.links.filter((l) => l.repositoryId === repo.id), (l) => l.documentId)].map(([id, links]) => [id, new Set(links.map((l) => l.targetPath))]))
  const excluded = { ...exclusionsOf(project, repo), code: code.of }
  const isCode: TwoTrees['isCode'] = (path, file) => isCodeFile(path, file, excluded)
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const out: RepositoryLook = { seen: new Map(), files: new Map(), settled: [], rewritten: [] }
  const at = new Date(env.now())
  const settle = (documentId: string) => out.settled.push({ documentId, repositoryId: repo.id, commit: tree.commitSha, foundAt: at })

  const codeOf = (id: string): FeatureCode => {
    const here = evidence.get(id) ?? []
    const since = commits.get(id)?.foundAt
    return {
      targets: targets.get(id) ?? new Set(),
      evidence: { now: here.flatMap((e) => (e.state === 'gone' ? [] : [e.nowPath ?? e.path])), gone: here.flatMap((e) => (e.state === 'gone' ? [e.path] : [])) },
      // its lines of now are not in the file of before, and the rest of the file is the feature's all the same
      keptIn: here.flatMap((e) => (since && e.state !== 'gone' && e.keptAt !== null && e.keptAt > since && e.namedAt <= since ? [e.nowPath ?? e.path] : [])),
    }
  }
  // of lines that changed: also those of now, which are the ones in the file of before when they changed before that
  const linesOf = (id: string) => (path: string) => (evidence.get(id) ?? []).flatMap((e) => (e.state !== 'gone' && (e.nowPath ?? e.path) === path ? [e.lines, ...(e.nowLines ? [e.nowLines] : [])] : []))
  // some features beside each other, which wait for the host most of the time; it is asked for as many files at once as for one
  const [feature, read] = [atMost(FEATURES_AT_ONCE), atMost(READS_AT_ONCE)]
  const byBase = new Map<string, string[]>()
  for (const id of features) {
    if (!targets.has(id) && !evidence.has(id) && !commits.has(id)) continue
    const now = filesOfFeature(codeOf(id), { before: new Map(), now: tree.files, moved: new Map(), isCode }).now.length
    out.files.set(id, now)
    const base = commits.get(id)
    if (!base) {
      // a link to a place that is not there is no code to compare from now on
      if (now === 0) continue
      out.seen.set(id, seen('unknown', { repositoryId: repo.id, repository: repo.fullName, from: null, to: tree.commitSha }, { reason: 'first_look' }))
      settle(id)
    } else byBase.set(base.commit, [...(byBase.get(base.commit) ?? []), id])
  }
  for (const [from, ids] of byBase) {
    const compared: ComparedCommits = { repositoryId: repo.id, repository: repo.fullName, from, to: tree.commitSha }
    if (from === tree.commitSha) {
      for (const id of ids) {
        if (out.files.get(id) === 0) out.seen.set(id, seen('unknown', null, { reason: 'no_code' }))
        else {
          out.seen.set(id, seen('unchanged', compared))
          settle(id)
        }
      }
      continue
    }
    const before = await earlierFiles(host, ref, env, repo, from, tree)
    if (!before) {
      for (const id of ids) {
        out.seen.set(id, seen('unknown', compared, { reason: 'commit_gone' }))
        settle(id)
      }
      continue
    }
    if (before.truncated || tree.truncated) {
      for (const id of ids) out.seen.set(id, seen('unknown', null, { reason: 'files_unknown' }))
      continue
    }
    const { moved } = changesOfTrees(before.files, tree.files, renamesOf(await compare(host, ref, from, tree.commitSha)))
    const trees: TwoTrees = { before: before.files, now: tree.files, moved, isCode }
    const compareOne = async (id: string) => {
      const known = commits.get(id)!.foundAt.getTime()
      const lost = (evidence.get(id) ?? []).filter((e) => e.state !== 'checked' && e.changedAt !== null && e.changedAt.getTime() > known)
      // other quotes or a line broken differently took nothing away
      const rewritten = lost.filter(isWrittenDifferently)
      const lostSince = lost.length > rewritten.length
      const { files, pairs, others, moved: elsewhere, changed, gone, ...said } = await compareFeature(codeOf(id), trees, linesOf(id), lostSince, room, (p) => readPairs(host, ref, repo, { from, to: tree.commitSha }, p, read))
      const counts = { moved: elsewhere, changed, gone }
      out.files.set(id, files)
      // its commit stays, whatever else is read: it was not compared
      if (said.verdict === 'unknown') out.seen.set(id, seen('unknown', said.reason === 'no_code' ? null : { ...compared, skipped: true }, { ...counts, reason: said.reason }))
      else {
        const named = [...pairs.map((p): StoredPair => ({ repositoryId: repo.id, ...p })), ...others.map((p): StoredPair => ({ repositoryId: repo.id, ...p, other: true }))]
        out.seen.set(id, seen(said.verdict, compared, { ...counts, pairs: named }))
        if (said.verdict === 'unchanged' || said.verdict === 'moved') {
          settle(id)
          out.rewritten.push(...rewritten.map((e) => ({ sourceId: e.sourceId, changedAt: e.changedAt! })))
        }
      }
    }
    await Promise.all(ids.map((id) => feature(() => compareOne(id))))
  }
  return out
}

const sum = (some: readonly Seen[], of: (s: Seen) => number) => some.reduce((n, s) => n + of(s), 0)

/** What says most comes first. */
const ORDER: readonly RecheckVerdict[] = ['changed', 'unknown', 'gone', 'moved', 'unchanged']

/** Why nothing is known of what changed in one repository; one that is compared from now on is known. */
const notCompared = (s: Seen): RecheckReason | null => (s.verdict === 'unknown' && (s.commits === null || s.commits.skipped) ? s.reason : null)

/** What all repositories together say of a feature. `reason` of a `changed` one: why one of them was left out. */
export function together(all: readonly Seen[]): Seen & { all: ComparedCommits[] } {
  const commits = all.flatMap((s) => (s.commits ? [s.commits] : []))
  if (all.length === 0) return { ...seen('unknown', null, { reason: 'no_code' }), all: [] }
  // where its code is gone in one repository and there in another, what was there has to be read
  const read = all.filter((s) => s.verdict === 'changed' || s.verdict === 'gone')
  const isThere = all.some((s) => s.verdict === 'changed' || s.verdict === 'moved' || s.verdict === 'unchanged')
  const tooMany = isThere && sum(read, (s) => s.pairs.length) > RECHECK_LIMITS.filesPerFeature + RECHECK_LIMITS.otherFiles
  const verdict = tooMany ? 'unknown' : read.length > 0 && isThere ? 'changed' : ORDER.find((v) => all.some((s) => s.verdict === v))!
  const left = all.flatMap((s) => notCompared(s) ?? [])[0] ?? null
  return {
    verdict,
    reason: tooMany ? 'too_many_files' : verdict === 'unknown' ? (left ?? all.find((s) => s.verdict === 'unknown')!.reason) : verdict === 'changed' ? left : null,
    commits: null,
    moved: sum(all, (s) => s.moved),
    changed: sum(all, (s) => s.changed),
    gone: sum(all, (s) => s.gone),
    pairs: verdict === 'changed' ? read.flatMap((s) => s.pairs) : [],
    all: commits,
  }
}

export async function lookAtProject(env: RecheckLookEnv, orgId: string, recheckId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<void> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const recheck = await readRecheck(tx, recheckId)
      if (recheck?.state !== 'looking') return null
      // RPO-10: a feature about a release says what that release does, whatever the code of today does
      const ofReleases = await documentsAboutReleases(tx, recheck.projectId)
      return { recheck, project: await readProject(tx, recheck.projectId), features: arrangeFeatures(await liveFeatures(tx, recheck.projectId)).flatMap((f) => (ofReleases.has(f.id) ? [] : [f.id])) }
    },
    { name: 'specs.feature_rechecks.look_read' },
  )
  if (!read) return
  const { recheck, project, features } = read
  const { projectId } = recheck
  const byFeature = new Map<string, Seen[]>(features.map((id) => [id, []]))
  const files = new Map<string, number>()
  const settled: FeatureCommit[] = []
  const rewritten: Rewritten[] = []
  const room: Room = { files: RECHECK_LIMITS.filesPerLook }
  let couldRead = 0
  let failed: RecheckReason | null = null
  const linked = await env.db.withOrg(orgId, (tx) => featuresOfRepositories(tx, projectId), { name: 'specs.feature_rechecks.repositories' })
  // one after another: the lists of 200 repositories are not in memory together
  for (const repo of project.repositories) {
    const named = new Set([...project.links.filter((l) => l.repositoryId === repo.id).map((l) => l.documentId), ...(linked.get(repo.id) ?? [])])
    const own = new Set(features.filter((id) => named.has(id)))
    if (own.size === 0) continue
    let why: RecheckReason | null = unreadable(env, orgId, repo)
    if (!why) {
      try {
        const look = await lookAtRepository(env, orgId, project, projectId, repo, own, room)
        for (const [id, s] of look.seen) byFeature.get(id)!.push(s)
        for (const [id, n] of look.files) files.set(id, (files.get(id) ?? 0) + n)
        settled.push(...look.settled)
        rewritten.push(...look.rewritten)
        couldRead++
        continue
      } catch (err) {
        why = errorOrWait(env, repo, err, job, 'specs.recheck.repository_failed')
      }
    }
    failed ??= why
    for (const id of own) byFeature.get(id)!.push(seen('unknown', null, { reason: why }))
  }
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await readRecheck(tx, recheckId, { lock: true })
      if (now?.state !== 'looking') return
      if (couldRead === 0 && failed) {
        await writeRecheck(tx, { ...now, state: 'failed', error: failed, endedAt: at }, at)
        await said(tx, env.events, null, now, 'failed')
        return
      }
      // "its evidence names the new lines": a push that changed them once more since leaves them for the next look
      for (const e of rewritten) await takeLinesOfNow(tx, e.sourceId, e.changedAt, at)
      const evidence = await evidenceCounts(tx, projectId)
      const kept = new Set(settled.map((s) => `${s.documentId}:${s.repositoryId}`))
      const items = features.map((documentId, i): NewItem => {
        const s = together(byFeature.get(documentId)!)
        const { found = 0, lost = 0 } = evidence.get(documentId) ?? {}
        return { documentId, position: i + 1, verdict: s.verdict, reason: s.reason, commits: s.all, filesMoved: s.moved, filesChanged: s.changed, filesGone: s.gone, evidenceFound: found, evidenceLost: lost, pairs: s.pairs, settled: s.verdict !== 'changed' && s.all.length > 0 && s.all.every((c) => kept.has(`${documentId}:${c.repositoryId}`)) }
      })
      await insertItems(tx, now, items, at)
      // a feature that has something to read keeps all its commits: they go on together
      const reads = new Set(items.filter((i) => i.verdict === 'changed').map((i) => i.documentId))
      await writeCommits(tx, projectId, settled.filter((s) => !reads.has(s.documentId)), at)
      const all = [...files.values()].filter((n) => n > 0)
      const state = reads.size > 0 ? ('ready' as const) : ('done' as const)
      await writeRecheck(tx, { ...now, state, lookedAt: at, endedAt: state === 'done' ? at : null, files: all.reduce((n, f) => n + f, 0), fullFeatures: all.length }, at)
      await deleteOlder(tx, now)
      await said(tx, env.events, null, now, 'looked', { features: items.length, changed: reads.size })
    },
    { name: 'specs.feature_rechecks.look_write' },
  )
  env.logger.info('The code of a project was compared with its feature documents', { event: 'specs.recheck.looked', org_id: orgId, project_id: projectId, recheck_id: recheckId, features: features.length, repositories: couldRead })
}

/** The features that have evidence, or a commit they are compared from, in each repository. */
async function featuresOfRepositories(tx: OrgTx, projectId: string): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.feature_rechecks.of_repositories')<{ repositoryId: string; documentId: string }>`
    select x.repository_id as "repositoryId", r.document_id as "documentId" from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id and r.removed_at is null
      where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id is not null
    union select repository_id, document_id from feature_code_commits where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Map([...group(rows, (r) => r.repositoryId)].map(([id, of]) => [id, of.map((r) => r.documentId)]))
}

async function evidenceCounts(tx: OrgTx, projectId: string): Promise<Map<string, { found: number; lost: number }>> {
  const rows = await tx.named('specs.feature_rechecks.evidence_counts')<{ documentId: string; found: number; lost: number }>`
    select r.document_id as "documentId", count(*) filter (where x.state = 'checked')::int as found, count(*) filter (where x.state in ('changed', 'gone'))::int as lost
    from requirement_source_code x join requirement_sources r on ${EVIDENCE_NOW(tx)}
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} group by 1`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** A look that cannot go on ends as failed. */
async function endFailed(env: RecheckLookEnv, orgId: string, recheckId: string, error: string): Promise<void> {
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const recheck = await readRecheck(tx, recheckId, { lock: true })
      if (recheck?.state !== 'looking') return
      await writeRecheck(tx, { ...recheck, state: 'failed', error, endedAt: at }, at)
      await said(tx, env.events, null, recheck, 'failed')
    },
    { name: 'specs.feature_rechecks.look_failed' },
  )
}

export function registerRecheckLook(registry: JobRegistry, env: () => RecheckLookEnv): void {
  if (registry.has(RECHECK_LOOK_JOB)) return
  registry.register(RECHECK_LOOK_JOB, {
    samplePayload: { recheckId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: RECHECK_LOOK_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId } = ctx
      const recheckId = String(payload.recheckId ?? '')
      if (!orgId || !recheckId) return
      const e = env()
      if (!e.rechecksEnabled(orgId)) return endFailed(e, orgId, recheckId, 'paused')
      try {
        await lookAtProject(e, orgId, recheckId, ctx)
      } catch (err) {
        // a look is never left waiting for a job that nobody runs any more
        if (ctx.attempt >= ctx.maxAttempts && !(err instanceof RetryJobAt)) await endFailed(e, orgId, recheckId, 'internal')
        throw err
      }
    },
  })
}
