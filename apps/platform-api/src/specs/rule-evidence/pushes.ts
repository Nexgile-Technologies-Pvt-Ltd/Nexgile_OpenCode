/**
 * RUL-1 step 4: evidence follows its code through pushes, on GitHub and on GitLab.
 *
 * - **The push.** `registerEvidencePushes` subscribes to PLT-05's Git event bus (worker role) for the pushes of every host to
 *   a default branch (RPO-2.2, `modules/git/push.ts`: also those a GitLab repository without a webhook had since the last look). For each project the repository is connected to and that has evidence in it, one job `specs.evidence.push`
 *   with the dedupe key `specs-evidence-push:<connection>:<commit>:<delivery>`.
 * - **The job** goes from the commit the evidence was last known to be right at (`seen_commit_sha`, else the commit it was
 *   read at) to the head the branch has by then, one comparison of the host for each such commit. Only evidence in files
 *   the comparison lists is looked at: the file is read at both commits and `followCode` says where the lines are.
 *   - They stand there still: `checked`, with the new lines and commit.
 *   - They were moved, in the file or to another one the push changed (a renamed file, a file that was split): the same, at
 *     the new place.
 *   - Other lines stand there: `changed`, with those beside the old ones, which stay.
 *   - Nothing does: `gone`. The old lines stay.
 *   What was said of a rule holds when its lines only moved: that goes along too (rule-verdicts/moved.ts).
 *   A test that was switched off since, or is on again, is said so (DBR-7, `test_state`): its lines stand there still.
 *   Evidence that is `changed` or `gone` is followed too: when a later push brings the old lines back it is `checked`
 *   again.
 * - **The export of a platform** (DBR-9) is compared as its words, which is what its evidence names. A new export often has a
 *   name of its own (`Purchasing_1_2_0_6.zip`), so evidence of one is looked for in the other exports that a push changed,
 *   and gets the day of the export it was found in. When its words are in none, its object is looked for under the id it has
 *   in the platform: `changed` with what the object says now, `gone` when no export has it.
 * - **A forced push.** When the branch does not follow from that commit, the comparison says nothing of what was dropped:
 *   the head's list of files (GitHub), or a direct comparison (GitLab), says which files differ. Evidence that is still
 *   right gets the new head as its commit; of the rest `commit_gone` says that its commit is no longer in the branch.
 * - **A push of many files** (RUL-7). A host names the first some hundred files of a comparison only. The two lists of files
 *   say the rest (`wholeList`), so that a refactoring that moves everything loses no evidence.
 * - **A commit that was never on the default branch** (an agent read a branch that is not merged yet): its evidence is taken
 *   over when the lines are there, and left as it is when they are not.
 * - Evidence that waits for its first check (`unchecked`) gets another one.
 *
 * A document whose evidence is not as it was any more gets one entry of the project's activity (`specs.source.changed`), so
 * that open pages and the list of sources to check read it again. Nobody is notified.
 *
 * Every update names the state and the commit it was worked out from, so that two pushes at once cannot undo each other.
 * What the host did not answer is tried again; what was done stays done. While `specs.rule_evidence` is off nothing
 * happens. Log: `specs.rule_evidence.followed` with counts and a short commit, never a path.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { CodeSourceState } from '@nexgile/platform-client'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { isExportedPlace, objectIdOf } from '@nexgile/shared/codebase-index/exported-place'
import { exportedObject, exportLanguageOf, linesOfObject } from '@nexgile/shared/codebase-index/readers'
import { testCodeState } from '@nexgile/shared/codebase-index/test-code'
import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { codeSigns, codeText, type CodeFinder, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import type { CommitChanges, ComparedFileChanges } from '../../modules/git/github/client.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import type { Logger } from '../../observability/logger.ts'
import { isStillOpen, ofClosedProject } from '../authz.ts'
import { treeOf } from '../design-docs/tree-cache.ts'
import { listOfCommit } from '../design-docs/tree-store.ts'
import { rememberFirstCommits } from '../feature-rechecks/commits.ts'
import { changesOfTrees, renamesOf } from '../new-code/changes.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { keepWhatWasSaid, type MovedLines } from '../rule-verdicts/moved.ts'
import { codeOfRulesChanged } from '../rule-verdicts/queue.ts'
import { recordTold, toldDocuments, type Told } from '../source-changes/tell.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, hostFailure, READS_AT_ONCE, type CodeCheckEnv, type CodeRepository } from './check.ts'
import { codeFileLines, codeFileText } from './file-text.ts'
import { addedPlaces, clipped, fileChange, fits, followCode, isTelling, newPlace, type FileChange, type FollowedCode } from './follow.ts'
import { rulesInWords } from './in-words.ts'
import { enqueueEvidenceCheck, EVIDENCE_PUSH_JOB, EVIDENCE_PUSH_MAX_ATTEMPTS } from './jobs.ts'
import { codeIdentity, codeLabel, lockSourcesOfCode, storedLines } from './rows.ts'

export const EVIDENCE_PUSH_SUBSCRIBER = 'specs.rule_evidence.pushes'
/** Commits one run compares with the head: evidence read at one of them is followed, the rest at the next push. */
const BASES = 40
/** How often what another run changed meanwhile is worked out again. */
const ROUNDS = 3
/** Files without a diff (too large, or too many to be shown) that are read to look for lines that moved. */
const FILES_WITHOUT_DIFF = 200
/** Files that hold no text: never read to look for lines. */
const NOT_CODE = /\.(?:png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|jar|war|exe|dll|so|dylib|class|woff2?|ttf|eot|mp[34]|mov|lock|min\.(?:js|css)|map)$/i

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export { EVIDENCE_PUSH_JOB, EVIDENCE_PUSH_MAX_ATTEMPTS }

// ── the push ────────────────────────────────────────────────────────────────

export interface EvidencePushPayload {
  projectId: string
  /** The project's connection (`spec_project_repositories.id`). */
  repositoryId: string
  commit: string
  /** The head before the push; null when the host did not say. */
  before: string | null
}

export function evidencePushPayloadOf(payload: Record<string, unknown>): EvidencePushPayload | null {
  const { projectId, repositoryId, commit, before } = payload
  if (typeof projectId !== 'string' || !UUID.test(projectId) || typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return null
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null
  return { projectId, repositoryId, commit, before: typeof before === 'string' && COMMIT.test(before) ? before : null }
}

/** `push` is `pushKey` (`modules/git/push.ts`). */
export const evidencePushDedupeKey = (repositoryId: string, push: string) => `specs-evidence-push:${repositoryId}:${push}`

export interface EvidencePushOptions {
  bus: GitEventBus
  db: Db
  /** The kill switch `specs.rule_evidence` for an organisation. */
  enabled: (orgId: string) => boolean
  queue?: JobQueue
}

/** Queues a job for each project with evidence in the repository that was pushed to; answers the projects. Idempotent. */
export async function evidenceJobsForPush(o: Omit<EvidencePushOptions, 'bus'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || !e.repositoryId || !o.enabled(e.orgId)) return []
  const queue = o.queue ?? createJobQueue(o.db)
  const gitRepositoryId = e.repositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, gitRepositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const connections = await tx.named('specs.rule_evidence.push_connections')<{ projectId: string; repositoryId: string }>`
        select c.project_id as "projectId", c.id as "repositoryId" from spec_project_repositories c join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id
        where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and not ${ofClosedProject(tx, tx.fragment`c.org_id`, tx.fragment`c.project_id`)}
          and exists (select 1 from requirement_source_code x where x.org_id = c.org_id and x.project_id = c.project_id
                        and (x.repository_id = c.id or (x.repository_id is null and lower(x.repository) = lower(g.full_name))))
        order by c.project_id, c.id`
      for (const c of connections) {
        await queue.enqueue(
          { kind: EVIDENCE_PUSH_JOB, orgId: e.orgId, payload: { ...c, commit, before: push.before }, dedupeKey: evidencePushDedupeKey(c.repositoryId, pushKey(commit, e.deliveryId)), maxAttempts: EVIDENCE_PUSH_MAX_ATTEMPTS },
          tx,
        )
      }
      return connections.map((c) => c.projectId)
    },
    { name: 'specs.rule_evidence.pushes' },
  )
}

// ── the job ─────────────────────────────────────────────────────────────────

export interface FollowCounts {
  /** Pieces whose file was looked at. */
  looked: number
  /** Still right, at the same lines or at others. */
  here: number
  changed: number
  gone: number
}

/** What can be an export of a platform, by its name. */
const EXPORT_FILE = /\.(?:zip|xml|tabu\.json)$/i

/** A piece of evidence as a push finds it. */
interface Piece {
  id: string
  state: Extract<CodeSourceState, 'checked' | 'changed' | 'gone'>
  repository: string
  path: string
  lineFrom: number
  lineTo: number
  routine: string | null
  text: string
  blob: string | null
  nowPath: string | null
  nowFrom: number | null
  nowTo: number | null
  nowText: string | null
}

/** Where a piece stands in the file of before: what stands in its place, once a push changed it. */
const standing = (p: Piece): { path: string; range: CodeRange | null } =>
  p.state === 'changed' ? { path: p.nowPath!, range: { from: p.nowFrom!, to: p.nowTo! } } : { path: p.path, range: p.state === 'checked' ? { from: p.lineFrom, to: p.lineTo } : null }

interface ReadFile {
  lines: string[]
  blob: string | null
  /** The objects of a platform's export: what a line belongs to, and where the object of such a label stands; null for every other file. */
  objects: { at(line: number): string | null; lines(label: string): CodeRange | null } | null
}
/** `unread`: the file is there, and holds no text or too much of it. */
type FileAt = ReadFile | 'unread' | null

interface Place {
  path: string
  range: CodeRange
  file: ReadFile
}
type Outcome = { piece: Piece } & ({ to: 'here'; place: Place } | { to: 'changed'; place: Place } | { to: 'gone' } | { to: 'unknown' })

const isMasked = (words: string) => words.includes(REDACTED_VALUE)
const linesIn = (file: FileAt): string[] | null => (file && file !== 'unread' ? file.lines : null)
const extensionOf = (path: string) => /\.[^./]*$/.exec(path)?.[0] ?? ''
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** One run's reads: each file once for each commit. */
class Files {
  private readonly read = new Map<string, Promise<FileAt>>()
  private readonly slot = atMost(READS_AT_ONCE)
  constructor(
    readonly host: GitHostClient,
    readonly ref: RepoRef,
    private readonly codePage: CodeRepository['codePage'],
  ) {}

  at(commit: string, path: string): Promise<FileAt> {
    const key = JSON.stringify([commit, path])
    let file = this.read.get(key)
    if (!file) this.read.set(key, (file = this.slot(() => this.now(commit, path))))
    return file
  }

  private async now(commit: string, path: string): Promise<FileAt> {
    const got = await this.host.readFileAt(this.ref, commit, path, CODE_FILE_MAX_BYTES)
    if (!got) return null
    const text = got.bytes && codeFileText(path, got.bytes, this.codePage)
    if (text === null) return 'unread'
    const words = exportLanguageOf(text) === undefined ? null : rulesInWords(path, text)
    return { lines: codeFileLines(path, text), blob: got.sha, objects: words && { at: (line) => exportedObject(words, line), lines: (label) => linesOfObject(words, label) } }
  }
}

/** A file's lines with their credentials masked, as evidence is kept: the lines keep their numbers. */
const maskedLines = (lines: readonly string[]): string[] => redactSecretsInText(lines.join('\n')).split('\n')

/** The lines of a file, and its path. */
interface Side {
  path: string
  lines: readonly string[]
}
const sideOf = (path: string, file: FileAt): Side | null => (file && file !== 'unread' ? { path, lines: file.lines } : null)

/** The two sides of a file, as they are and masked: evidence that was kept masked is looked for in masked lines. */
class Compared {
  private plain?: FileChange
  private masked?: FileChange
  constructor(
    private readonly before: Side | null,
    private readonly after: Side,
  ) {}
  for(words: string): FileChange {
    const { before, after } = this
    if (!isMasked(words)) return (this.plain ??= fileChange(before && before.lines, after.lines))
    return (this.masked ??= fileChange(before && maskedLines(before.lines), maskedLines(after.lines)))
  }
  /** Words as they are looked for: evidence from before the numbers of cards were left out (file-text.ts) still has them. */
  said(words: string): string {
    const { path, lines } = this.before ?? this.after
    return cardCode(path, lines).of(words)
  }
  follow(words: string, at: CodeRange): FollowedCode {
    return followCode(this.for(words), this.said(words), at)
  }
  newPlace(words: string, line?: number): CodeRange | null {
    return newPlace(this.for(words), this.said(words), line)
  }
  /** Whether these very lines hold the words after the push. */
  holds(words: string, range: CodeRange): boolean {
    return codeSigns(codeText(this.for(words).after, range)) === codeSigns(this.said(words))
  }
}

/** A picture and the like, or a file that only has another name. */
const holdsNoLines = (f: ComparedFileChanges, exported: boolean) => (NOT_CODE.test(f.path) && !exported) || (f.status === 'renamed' && f.additions === 0 && !f.edited)

/** What a comparison of the host says that helps to find lines again. */
class Moves {
  private readonly finders = new Map<string, CodeFinder>()
  private readonly withoutDiff = new Set<string>()
  constructor(
    private readonly files: Files,
    private readonly base: string,
    private readonly head: string,
    private readonly changed: readonly ComparedFileChanges[],
  ) {}

  private added(path: string, patch: string, words: string): CodeRange[] {
    const masked = isMasked(words)
    const key = `${masked ? 1 : 0}${path}`
    let find = this.finders.get(key)
    if (!find) this.finders.set(key, (find = addedPlaces(masked ? redactSecretsInText(patch) : patch, path)))
    return find(words)
  }

  /** The files that the push changed and left, but for `skip`: those most like `from` first. */
  private others(from: string, skip: string | null): ComparedFileChanges[] {
    const unlike = (path: string) => (extensionOf(path) === extensionOf(from) ? 0 : 2) + (folderOf(path) === folderOf(from) ? 0 : 1)
    const others = this.changed.filter((f) => f.status !== 'removed' && f.status !== 'unchanged' && f.path !== skip)
    return others.sort((a, b) => unlike(a.path) - unlike(b.path) || (a.path < b.path ? -1 : 1))
  }

  /**
   * The words in a file that the push put them into, but for `skip`, which was looked at: of several, the one most like the
   * old file. `exported`: they are of a platform's export, so only exports are looked at, and not by the diff of their XML.
   */
  async find(words: string, from: string, skip: string | null, exported: boolean): Promise<Place | null> {
    const others = this.others(from, skip)
    for (const [i, f] of others.entries()) {
      let hint = 0
      if (exported && !EXPORT_FILE.test(f.path)) continue
      if (f.patch !== null && !exported) {
        const added = this.added(f.path, f.patch, words)[0]
        if (!added) continue
        hint = added.from
      } else {
        if (holdsNoLines(f, exported)) continue
        if (!this.withoutDiff.has(f.path) && this.withoutDiff.size >= FILES_WITHOUT_DIFF) continue
        this.withoutDiff.add(f.path)
        this.readAhead(others.slice(i + 1, i + 1 + READS_AT_ONCE), exported)
      }
      const after = await this.files.at(this.head, f.path)
      if (!after || after === 'unread' || (exported && !after.objects)) continue
      const was = f.previousPath ?? f.path
      const before = hint > 0 || f.status === 'added' ? null : await this.files.at(this.base, was)
      // the diff is from the merge base on: the file itself says where they stand
      const range = new Compared(sideOf(was, before), { path: f.path, lines: after.lines }).newPlace(words, hint)
      if (range && fits(range)) return { path: f.path, range, file: after }
    }
    return null
  }

  /** Starts to read the next files of a search that has no diff to go by: 200 of them, one after the other, took a minute. */
  private readAhead(next: readonly ComparedFileChanges[], exported: boolean): void {
    const wanted = next.filter((f) => (exported ? EXPORT_FILE.test(f.path) : f.patch === null) && !holdsNoLines(f, exported) && (this.withoutDiff.has(f.path) || this.withoutDiff.size < FILES_WITHOUT_DIFF))
    for (const f of wanted) {
      const reads = [this.files.at(this.head, f.path), ...(f.status === 'added' ? [] : [this.files.at(this.base, f.previousPath ?? f.path)])]
      // whoever looks at the file is told what went wrong with it
      for (const read of reads) read.catch(() => undefined)
    }
  }

  /** The object of a platform that `label` names, whatever it says now: in the export at `own`, else in another one that the push changed. */
  async findObject(label: string, from: string, own: { path: string; file: ReadFile } | null): Promise<Place | null> {
    if (objectIdOf(label) === null) return null
    const inOwn = own?.file.objects?.lines(label)
    if (inOwn) return { path: own!.path, range: inOwn, file: own!.file }
    for (const f of this.others(from, own?.path ?? null)) {
      if (!EXPORT_FILE.test(f.path)) continue
      const file = await this.files.at(this.head, f.path)
      const range = file && file !== 'unread' ? file.objects?.lines(label) : null
      if (range) return { path: f.path, range, file: file as ReadFile }
    }
    return null
  }
}

/** What an object of an export says now in the place of a piece's words: its own lines that are not as they were, else all of it. */
function outcomeInObject(piece: Piece, before: FileAt, at: CodeRange | null, now: Place): Outcome {
  const was = at && before && before !== 'unread' ? before.objects?.lines(piece.routine!) : null
  if (was && was.from <= at!.from && at!.to <= was.to) {
    const part = (lines: readonly string[], { from, to }: CodeRange) => lines.slice(from - 1, to)
    const change = new Compared({ path: piece.path, lines: part(linesIn(before)!, was) }, { path: now.path, lines: part(now.file.lines, now.range) })
    const said = change.follow(piece.text, { from: at!.from - was.from + 1, to: at!.to - was.from + 1 })
    const first = now.range.from - 1
    if (said.state !== 'gone') return { piece, to: said.state, place: { ...now, range: { from: said.range.from + first, to: said.range.to + first } } }
  }
  return { piece, to: 'changed', place: { ...now, range: clipped(now.range) } }
}

/** What became of one piece, from its file before and after (`afterPath`: where that is now, null when nowhere). */
async function outcomeOf(piece: Piece, before: FileAt, afterPath: string | null, after: FileAt, moves: Moves): Promise<Outcome> {
  if (after === 'unread') return { piece, to: 'unknown' }
  const at = standing(piece)
  const exported = isExportedPlace(piece.path, piece.routine)
  const compared = after && new Compared(sideOf(at.path, before), { path: afterPath!, lines: after.lines })
  const oldLines = linesIn(before)
  const words = compared ? compared.said(piece.text) : oldLines ? cardCode(at.path, oldLines).of(piece.text) : piece.text
  const inFile = (range: CodeRange): Place => ({ path: afterPath!, range, file: after! })

  // the very file that the words were read from is back: they stand at their own lines, also words that are too short to be looked for
  const own = { from: piece.lineFrom, to: piece.lineTo }
  if (piece.state !== 'checked' && compared && after!.blob !== null && after!.blob === piece.blob && compared.holds(words, own)) return { piece, to: 'here', place: inFile(own) }

  const old = compared && at.range && compared.follow(words, at.range)
  if (old?.state === 'here') return { piece, to: 'here', place: inFile(old.range) }
  if (compared && !at.range && isTelling(words, false)) {
    const back = compared.newPlace(words)
    if (back && fits(back)) return { piece, to: 'here', place: inFile(back) }
  }
  // the words may have gone to another file; when something stands in their place they have to say more
  if (isTelling(words, piece.state === 'changed' || old?.state === 'changed')) {
    const moved = await moves.find(words, at.path, afterPath, exported)
    if (moved) return { piece, to: 'here', place: moved }
  }
  // an object of a platform has an id: what it says now is known under any name of the export, unless that is damaged
  if (exported && piece.routine && objectIdOf(piece.routine) !== null && (!after || after.objects)) {
    const object = await moves.findObject(piece.routine, at.path, after && { path: afterPath!, file: after })
    return object ? outcomeInObject(piece, before, at.range, object) : { piece, to: 'gone' }
  }
  const now = piece.state === 'changed' ? compared && compared.follow(piece.nowText!, at.range!) : old
  return now && now.state !== 'gone' ? { piece, to: 'changed', place: inFile(now.range) } : { piece, to: 'gone' }
}

// ── one run ─────────────────────────────────────────────────────────────────

interface Run {
  env: CodeCheckEnv
  orgId: string
  projectId: string
  repo: CodeRepository
  files: Files
  head: { commitSha: string; treeSha: string }
  /** The head before the push. */
  before: string | null
  at: Date
  counts: FollowCounts
}

const inTx = <T>(run: Run, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => run.env.db.withOrg(run.orgId, fn, { name: `specs.rule_evidence.${name}` })

/** The rows of a connection that a push follows: none of a document about a release, whose code the default branch does not change (RPO-10). */
const followed = (tx: OrgTx, repositoryId: string) => tx.fragment`x.org_id = ${tx.orgId} and x.repository_id = ${repositoryId} and x.state in ('checked', 'changed', 'gone')
  and not exists (select 1 from requirement_sources o join spec_documents a on a.org_id = o.org_id and a.id = o.document_id where o.org_id = x.org_id and o.id = x.source_id and a.code_release_id is not null)`
/** Those of them last known to be right at `base`. */
const atBase = (tx: OrgTx, repositoryId: string, base: string) => tx.fragment`${followed(tx, repositoryId)} and coalesce(x.seen_commit_sha, x.commit_sha) = ${base}`

/** Whether `head` of a comparison has `base` in its history. */
const follows = (changes: Pick<CommitChanges, 'status'> | null): boolean => changes?.status === 'ahead' || changes?.status === 'identical'

/**
 * Every file that differs between two commits, where the host's comparison cannot say it: it was cut, or it starts at the
 * commit both histories share. Null when the two lists of files cannot be had (whole).
 */
async function wholeList(run: Run, base: string, changes: CommitChanges | null): Promise<ComparedFileChanges[] | null> {
  const { host, ref } = run.files
  const said = new Map((changes?.files ?? []).map((f) => [f.path, f]))
  const renames = renamesOf(changes)
  const entry = (path: string, status: ComparedFileChanges['status'], previousPath: string | null = null, additions = 1): ComparedFileChanges => {
    const { patch = null } = said.get(path) ?? {}
    return { path, status, previousPath, additions, deletions: 0, patch }
  }
  if (host.changedFiles) {
    const direct = await host.changedFiles(ref, base, run.head.commitSha)
    if (!direct || direct.truncated) return null
    const now = new Set(direct.files.flatMap((f) => (f.mode === null ? [] : [f.path])))
    const gone = new Set(direct.files.flatMap((f) => (f.mode === null && !now.has(f.path) ? [f.path] : [])))
    const moved = new Map([...renames].filter(([to, from]) => now.has(to) && gone.has(from)))
    const from = new Set(moved.values())
    return [...[...now].map((p) => (moved.has(p) ? entry(p, 'renamed', moved.get(p)!) : entry(p, 'modified'))), ...[...gone].filter((p) => !from.has(p)).map((p) => entry(p, 'removed'))]
  }
  const commit = await host.getCommit(ref, base)
  if (!commit) return null
  const list = (at: { commitSha: string; treeSha: string }) => listOfCommit(run.env.db, host, ref, run.repo.gitRepositoryId, at)
  const [old, now] = [await list(commit), await list(run.head)]
  if (old.truncated || now.truncated) return null
  const before = treeOf(run.repo.id, base, old).files
  const after = treeOf(run.repo.id, run.head.commitSha, now).files
  const { added, moved } = changesOfTrees(before, after, renames)
  const from = new Set(moved.values())
  return [
    ...added.map((p) => entry(p, 'added')),
    ...[...moved].map(([to, was]) => entry(to, 'renamed', was, after.get(to)!.sha === before.get(was)!.sha ? 0 : 1)),
    ...[...before].flatMap(([p, file]) => (after.has(p) ? (after.get(p)!.sha === file.sha ? [] : [entry(p, 'modified')]) : from.has(p) ? [] : [entry(p, 'removed')])),
  ]
}

/** Whether a piece's file differs when nothing lists the files that do; null: read it to know. */
async function differing(run: Run, pieces: readonly Piece[]): Promise<((p: Piece) => boolean) | null> {
  const { host, ref } = run.files
  if (host.readTreePage || !pieces.some((p) => p.state === 'checked' && p.blob)) return null
  const tree = await listOfCommit(run.env.db, host, ref, run.repo.gitRepositoryId, run.head)
  const blobs = new Map(tree.entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
  return (p) => p.state !== 'checked' || p.blob === null || blobs.get(p.path) !== p.blob
}

/** Follows the evidence last known to be right at `base` to the head. False when another run wrote some of it first. */
async function followFrom(run: Run, base: string, wasSeen: boolean): Promise<boolean> {
  const { files, repo, head, counts } = run
  const { host, ref } = files
  const changes = (await host.compareCommits?.(ref, base, head.commitSha)) ?? null
  const ahead = follows(changes)
  const onBranch = ahead || wasSeen || base === run.before || (run.before !== null && follows((await host.compareCommits?.(ref, base, run.before)) ?? null))

  const pieces = await inTx(run, 'at_base', (tx) => tx.named('specs.rule_evidence.at_base')<Piece>`
    select x.source_id as id, x.state, x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.routine, x.lines as text, x.blob_sha as blob,
           x.now_path as "nowPath", x.now_line_from as "nowFrom", x.now_line_to as "nowTo", x.now_lines as "nowText"
    from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
    where ${atBase(tx, repo.id, base)} and r.removed_at is null order by x.path, x.source_id`)
  const whole = ahead && !changes!.truncated ? changes!.files : pieces.length === 0 ? [] : await wholeList(run, base, changes)
  const changed = whole ?? changes?.files ?? []
  const moves = new Moves(files, base, head.commitSha, changed)
  const listed = new Map(changed.map((f) => [f.path, f]))
  const renamed = new Map(changed.flatMap((f) => (f.status === 'renamed' && f.previousPath ? [[f.previousPath, f.path] as const] : [])))
  const differs = whole ? (p: Piece) => listed.has(standing(p).path) || renamed.has(standing(p).path) : await differing(run, pieces)

  /** As they were: their file is the same. */
  const same: Piece[] = []
  /** The same, of lines a push took away before: only another file can hold them now. */
  const elsewhere: Piece[] = []
  const byPath = new Map<string, Piece[]>()
  for (const p of pieces) {
    const { path } = standing(p)
    if (differs?.(p) ?? true) byPath.set(path, [...(byPath.get(path) ?? []), p])
    else (p.state === 'checked' ? same : elsewhere).push(p)
  }

  const lookAt = async ([path, group]: readonly [string, Piece[]]): Promise<Outcome[]> => {
    counts.looked += group.length
    const to = renamed.get(path) ?? (listed.get(path)?.status === 'removed' ? null : path)
    const [before, after] = await Promise.all([files.at(base, path), to === null ? null : files.at(head.commitSha, to)])
    const out: Outcome[] = []
    for (const piece of group) out.push(await outcomeOf(piece, before, after === null ? null : to, after, moves))
    return out
  }
  let first = true
  const groups = [...byPath]
  for (let i = 0; i < groups.length; i += READS_AT_ONCE) {
    const outcomes = (await Promise.all(groups.slice(i, i + READS_AT_ONCE).map(lookAt))).flat()
    first = (await write(run, base, outcomes, onBranch)) && first
  }
  const back: Outcome[] = []
  for (const piece of elsewhere) {
    const { path } = standing(piece)
    const exported = isExportedPlace(piece.path, piece.routine)
    const place = isTelling(piece.text, piece.state === 'changed') ? await moves.find(piece.text, path, null, exported) : null
    const object = !place && exported && piece.state === 'gone' && piece.routine ? await moves.findObject(piece.routine, path, null) : null
    if (place) back.push({ piece, to: 'here', place })
    else if (object) back.push(outcomeInObject(piece, null, null, object))
    else same.push(piece)
  }
  first = (await write(run, base, back, onBranch)) && first
  first = (await keep(run, base, same, !ahead)) && first
  if (!ahead && onBranch) await markGoneCommits(run)
  return first
}

/** Writes what became of pieces; false when another run was there first for one of them. */
async function write(run: Run, base: string, outcomes: readonly Outcome[], onBranch: boolean): Promise<boolean> {
  const { counts, head, repo, at } = run
  const testsOn = run.env.testsOn?.(run.orgId) ?? true
  if (outcomes.length === 0) return true
  /** What is kept of the lines at a place: as they were kept when only the numbers of their cards are others, so that what was said of them holds. */
  const kept = (was: string | null, at: Place): { text: string; read: string } => {
    const read = storedLines(redactSecretsInText(codeText(at.file.lines, at.range)))
    const isRenumbered = was !== null && codeSigns(was) !== codeSigns(read) && codeSigns(cardCode(at.path, at.file.lines).of(was)) === codeSigns(read)
    return { text: isRenumbered ? was : read, read }
  }
  let first = true
  await inTx(run, 'follow', async (tx) => {
    const news: string[] = []
    // the sources before their lines and what was said of them, as somebody takes them who says "still right" or saves the page
    await lockSourcesOfCode(tx, outcomes.map((o) => o.piece.id))
    const moved = outcomes.flatMap((o): MovedLines[] => {
      const { id, state, repository, path, lineFrom, lineTo, text, nowPath, nowFrom, nowTo, nowText } = o.piece
      if (o.to === 'here') return [{ sourceId: id, was: { repository, path, from: lineFrom, to: lineTo, text }, now: { repository, path: o.place.path, ...o.place.range, text: kept(text, o.place).text }, of: state === 'checked' ? 'lines' : 'kept' }]
      if (o.to !== 'changed' || nowPath === null || nowFrom === null || nowTo === null || nowText === null) return []
      // changed before, and since then only moved: what was said of the lines of now holds as well
      const now = { repository, path: o.place.path, ...o.place.range, text: kept(nowText, o.place).text }
      return codeSigns(now.text) === codeSigns(nowText) ? [{ sourceId: id, was: { repository, path: nowPath, from: nowFrom, to: nowTo, text: nowText }, now, of: 'changed' }] : []
    })
    await keepWhatWasSaid(tx, run.projectId, moved)
    for (const o of outcomes) {
      const { piece } = o
      // evidence from a branch that is not merged yet waits for its lines
      if (o.to === 'unknown' || (o.to !== 'here' && !onBranch)) continue
      const mine = tx.fragment`${atBase(tx, repo.id, base)} and x.source_id = ${piece.id} and x.state = ${piece.state}`
      const code = o.to === 'gone' ? null : { repository: piece.repository, path: o.place.path, lineFrom: o.place.range.from, lineTo: o.place.range.to, routine: o.place.file.objects?.at(o.place.range.from) ?? piece.routine, ...kept(o.to === 'here' ? piece.text : piece.nowText, o.place) }
      const test = o.to === 'gone' || !testsOn ? tx.fragment`x.test_state` : tx.fragment`${testCodeState(o.place.path, o.place.file.lines, o.place.range.from, o.place.range.to)}::text`
      // what was marked before and is still is no news, but other lines in their place are
      let rows: Array<{ news: boolean }>
      if (o.to === 'here') {
        rows = await tx.named('specs.rule_evidence.follow_here')`
          update requirement_source_code x set state = 'checked', seen_commit_sha = ${head.commitSha}, commit_sha = ${head.commitSha}, path = ${code!.path}, line_from = ${code!.lineFrom}, line_to = ${code!.lineTo}, lines = ${code!.text}, test_state = ${test},
            blob_sha = ${o.place.file.blob}, routine = ${code!.routine}, now_path = null, now_commit_sha = null, now_line_from = null, now_line_to = null, now_lines = null, changed_at = null, commit_gone = false, checked_at = ${at}, updated_at = ${at}
          where ${mine} returning ${piece.state !== 'checked'}::boolean as news`
        if (rows.length > 0) await tx.named('specs.rule_evidence.follow_label')`update requirement_sources set label = ${codeLabel(code!)}, quote_sha256 = ${codeIdentity({ ...code!, text: code!.read })} where org_id = ${tx.orgId} and id = ${piece.id}`
      } else if (o.to === 'changed') {
        rows = await tx.named('specs.rule_evidence.follow_changed')`
          update requirement_source_code x set state = 'changed', seen_commit_sha = ${head.commitSha}, now_path = ${code!.path}, now_commit_sha = ${head.commitSha}, now_line_from = ${code!.lineFrom}, now_line_to = ${code!.lineTo}, now_lines = ${code!.text}, test_state = ${test},
            changed_at = case when x.now_lines = ${code!.text} then x.changed_at else ${at}::timestamptz end, checked_at = ${at}, updated_at = ${at}
          where ${mine} returning x.changed_at = ${at}::timestamptz as news`
      } else {
        rows = await tx.named('specs.rule_evidence.follow_gone')`
          update requirement_source_code x set state = 'gone', seen_commit_sha = ${head.commitSha}, now_path = null, now_commit_sha = null, now_line_from = null, now_line_to = null, now_lines = null,
            changed_at = case when x.state = 'gone' then x.changed_at else ${at}::timestamptz end, checked_at = ${at}, updated_at = ${at}
          where ${mine} returning x.changed_at = ${at}::timestamptz as news`
      }
      if (rows.length > 0) counts[o.to]++
      else first = false
      if (rows[0]?.news) news.push(piece.id)
    }
    if (news.length > 0) {
      await tellPages(run, tx, news)
      await codeOfRulesChanged(tx, run.projectId)
    }
  })
  return first
}

/** One entry of the activity for each document that rests on these pieces. */
async function tellPages(run: Run, tx: OrgTx, ids: readonly string[]): Promise<void> {
  const documents = await tx.named('specs.rule_evidence.tell')<Told>`
    with sources as (
      select r.id, r.document_id, false as read_better from requirement_sources r
      where r.org_id = ${tx.orgId} and r.id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: ids }}::jsonb) -> 'v') as v))
        and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
    )
    ${toldDocuments(tx)}`
  await recordTold(tx, run.env, 'specs.source.changed', documents, EVIDENCE_PUSH_JOB)
}

/** Pieces that are as they were: right at the head too. `renew`: at a head that does not follow from their commit, which becomes theirs. */
async function keep(run: Run, base: string, pieces: readonly Piece[], renew: boolean): Promise<boolean> {
  if (pieces.length === 0) return true
  const { head, repo } = run
  const commit = renew ? (tx: OrgTx) => tx.fragment`case when x.state = 'checked' then ${head.commitSha} else x.commit_sha end` : (tx: OrgTx) => tx.fragment`x.commit_sha`
  const rows = await inTx(run, 'keep', (tx) => tx.named('specs.rule_evidence.keep')`
    update requirement_source_code x set seen_commit_sha = ${head.commitSha}, commit_sha = ${commit(tx)}
    where ${atBase(tx, repo.id, base)} and x.source_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: pieces.map((p) => p.id) }}::jsonb) -> 'v') as v)) returning 1`)
  return rows.length === pieces.length
}

/** After a push that dropped commits: evidence whose lines changed too, and whose own commit is no longer in the branch. */
async function markGoneCommits(run: Run): Promise<void> {
  const { files, head, repo } = run
  const commits = await inTx(run, 'old_commits', (tx) => tx.named('specs.rule_evidence.old_commits')<{ commit: string }>`
    select distinct x.commit_sha as commit from requirement_source_code x
    where ${atBase(tx, repo.id, head.commitSha)} and x.state <> 'checked' and not x.commit_gone order by commit limit ${BASES}`)
  const gone: string[] = []
  for (const { commit } of commits) if (!follows((await files.host.compareCommits?.(files.ref, commit, head.commitSha)) ?? null)) gone.push(commit)
  if (gone.length === 0) return
  await inTx(run, 'commit_gone', (tx) => tx.named('specs.rule_evidence.commit_gone')`
    update requirement_source_code x set commit_gone = true
    where ${followed(tx, repo.id)} and x.state <> 'checked' and x.commit_sha = any(array(select v from jsonb_array_elements_text((${{ v: gone }}::jsonb) -> 'v') as v))`)
}

/** Follows a project's evidence in a repository to the head of its default branch (see the file comment). */
export async function followEvidence(env: CodeCheckEnv, orgId: string, p: Pick<EvidencePushPayload, 'projectId' | 'repositoryId' | 'before'>): Promise<FollowCounts> {
  const counts: FollowCounts = { looked: 0, here: 0, changed: 0, gone: 0 }
  const at = new Date(env.now())
  const repo = await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = (await codeRepositories(tx, p.projectId)).find((r) => r.id === p.repositoryId)
      if (!found || found.silent) return null
      // evidence whose connection was taken away and made again belongs to the new one
      await tx.named('specs.rule_evidence.adopt')`
        update requirement_source_code set repository_id = ${found.id} where org_id = ${tx.orgId} and project_id = ${p.projectId} and repository_id is null and lower(repository) = lower(${found.fullName})`
      // RUL-7: evidence that is found again gets a newer commit: the one its feature is compared with is kept before
      await rememberFirstCommits(tx, p.projectId, found.id)
      const waiting = await tx.named('specs.rule_evidence.waiting_documents')<{ documentId: string }>`
        select distinct r.document_id as "documentId" from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
        where x.org_id = ${tx.orgId} and x.repository_id = ${found.id} and x.state = 'unchecked' and r.removed_at is null order by r.document_id`
      for (const w of waiting) await enqueueEvidenceCheck(tx, w.documentId, env.now())
      return found
    },
    { name: 'specs.rule_evidence.push_repository' },
  )
  if (!repo) return counts
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const head = await host.getBranchHead(ref, repo.defaultBranch ?? 'main')
  if (!head) return counts
  const run: Run = { env, orgId, projectId: p.projectId, repo, files: new Files(host, ref, repo.codePage), head, before: p.before, at, counts }
  const done = new Set<string>()
  for (let round = 0; round < ROUNDS; round++) {
    const bases = await inTx(run, 'bases', (tx) => tx.named('specs.rule_evidence.bases')<{ base: string; seen: boolean }>`
      select coalesce(x.seen_commit_sha, x.commit_sha) as base, bool_or(x.seen_commit_sha is not null) as seen
      from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
      where ${followed(tx, repo.id)} and r.removed_at is null and coalesce(x.seen_commit_sha, x.commit_sha) <> ${head.commitSha}
      group by 1 order by count(*) desc, 1 limit ${BASES}`)
    const left = bases.filter((b) => !done.has(b.base))
    for (const { base, seen } of left) if (await followFrom(run, base, seen)) done.add(base)
    if (left.every((b) => done.has(b.base))) break
  }
  env.logger.info('A push was followed by the evidence of a project', { event: 'specs.rule_evidence.followed', org_id: orgId, project_id: p.projectId, repository_id: repo.id, commit: head.commitSha.slice(0, 12), ...counts })
  return counts
}

export interface EvidencePushJobDeps {
  env: () => CodeCheckEnv
  /** The kill switch `specs.rule_evidence` for an organisation. */
  enabled: (orgId: string) => boolean
}

export function registerEvidencePushJobs(registry: JobRegistry, deps: EvidencePushJobDeps): void {
  if (registry.has(EVIDENCE_PUSH_JOB)) return
  registry.register(EVIDENCE_PUSH_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002', commit: 'a'.repeat(40), before: 'b'.repeat(40) },
    maxAttempts: EVIDENCE_PUSH_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const p = evidencePushPayloadOf(payload)
      if (!ctx.orgId || !p || !deps.enabled(ctx.orgId)) return
      const env = deps.env()
      if (!(await isStillOpen(env.db, ctx.orgId, p.projectId))) return
      try {
        await followEvidence(env, ctx.orgId, p)
      } catch (err) {
        const later = hostFailure(err, env.now())
        if (later instanceof Date) throw new RetryJobAt(later, 'the host asks to wait')
        if (later === 'backoff') throw err
        // no access: the next push after someone gave it back goes on from the same commit
        env.logger.warn('A repository could not be read to follow evidence', { event: 'specs.rule_evidence.host_silent', repository_id: p.repositoryId, error: err instanceof Error ? err.name : 'unknown' })
      }
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); registering again on the same bus takes the place of the first. Returns what removes it. */
export function registerEvidencePushes(o: EvidencePushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(EVIDENCE_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await evidenceJobsForPush(o, e)
  })
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    off()
    if (registered.get(o.bus) === remove) registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
