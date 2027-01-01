/**
 * DFT-1: what a check of a pull request, an automation or a person found is written down as differences, each once
 * (docs/specs/drift-checks.md, "Differences"). DFT-2 gives the two checks to it.
 *
 * - **Never twice.** The places of what was found are compared with those of the project's differences (`likeness`,
 *   packages/spec-model/src/differences.ts) under the project's lock: the same one gets another finding and its places as they
 *   are now. When only the file or the name is another one, the Git host says whether the old code still stands in its
 *   file: then there are two. It is asked outside the transaction, which starts again with the answer.
 * - **One mistake of the code, shown by several passages** (`beside`): the same lines with the same value, against another passage that
 *   asks for what the first one asks for. It is a place more of the known difference, as long as nobody answered it otherwise than
 *   with "The code is wrong" and it has room: one question, one bug.
 * - **A pull request that is not merged** has differences of its own (`before_merge`), which nobody waits for. What the default
 *   branch has already gets another finding only, and what somebody said there is no difference is not found again while its sides say
 *   what they said (MAP-5). `settlePullRequest` counts them from the merge on, joins what turns out to be
 *   one that is known, and ends them when the pull request is closed without a merge.
 * - **Found again** after somebody decided: the answer stays. One that is gone opens again; so does "not a difference" when one
 *   of its sides says something else since the answer.
 * - Every word that comes from a file or a document is kept with its secrets hidden (words.ts).
 *
 * The same finding (`source.key`) twice changes nothing. What cannot be written down is answered as `refused` with the reason;
 * the others of the same call are kept.
 */
import type { OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, type DifferenceState } from '@nexgile/platform-client'
import { followRememberedAnchors, resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { likeness, locateCode, passageAsWritten, passageNow, sameCode, sameValue, wordsUnder, type DifferencePlaceKey } from '@nexgile/spec-model/differences'
import { wordsOf } from '@nexgile/spec-model/source-anchors'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { findLiveProject, refuseReadOnly } from '../../specs/authz.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, hostFailure, type CodeRepository } from '../../specs/rule-evidence/check.ts'
import { codeFileLines, codeFileText } from '../../specs/rule-evidence/file-text.ts'
import type { DifferencesEnv } from './env.ts'
import { agree, passageAfter } from './follow-text.ts'
import { askToFollow, askToMark, askToTell } from './queue.ts'
import { changed, endDifference, openAgain, recordOf, SYSTEM, type Who } from './states.ts'
import { isShownOtherwise, keyOf, lockDifferences, lockRows, placesOf, textArray, writePlaces, type DifferenceRow, type PlaceRow } from './store.ts'
import { assign } from './who.ts'
import { codeSide, sentence, sideOfDocument, textSide } from './words.ts'

const L = DIFFERENCE_LIMITS
/** Differences of one call; a check that finds more says so. */
export const FOUND_MAX = 100
/** Older versions of a document that are read to say since when a passage says its words. */
const VERSIONS_READ = 20
/** How often the transaction starts again because the Git host has to be asked first. */
const ROUNDS = 5

// ---- what is found ----

export interface FoundPassage {
  documentId: string
  /** As a person or an agent writes it: `AC-002.2`, `Saved basket`. */
  anchor: string
  /** The words that differ; left out: the whole place. Null: the document says nothing about it. */
  says?: string | null
  /** The few words it comes to: `90 days`. */
  value?: string | null
  /** The whole text that the check read, when the document may have changed since: what it found is followed to the words of now. */
  read?: string | null
}
export interface FoundCode {
  /** The Git repository (`repositories.id`), connected to the project. */
  repositoryId: string
  commit: string
  path: string
  lineFrom: number
  /** Its lines, as the file has them. */
  code: string
  value?: string | null
  /** All lines of the file, when they are at hand: for the routine the code stands in. */
  file?: readonly string[]
  /** The Git host did not say what stands there (check-code.ts): it is kept without its extract until the file is read. */
  unread?: true
}
export interface FoundDifference {
  /** What a person has to settle: "How long is a basket kept?" */
  question: string
  passages: readonly FoundPassage[]
  code: readonly FoundCode[]
  opinion?: { side: 'code' | 'text' | 'unsure'; reason?: string | null }
}

export interface PullRequestOf {
  repositoryId: string
  number: number
  title?: string | null
  author?: string | null
  mergedAt?: Date | null
}

/** What found it; `key`: the same for the same check, run or person, whatever they are called again. */
export type FoundBy =
  | { by: 'pull_request'; key: string; commit: string; pullRequest: PullRequestOf }
  | { by: 'automation'; key: string; commit?: string | null; repositoryId?: string | null; pullRequest?: PullRequestOf }
  | { by: 'person'; key: string; userId: string }

export type RecordProblem = 'no_place' | 'too_many_places' | 'no_question' | 'document_not_found' | 'place_not_found' | 'agrees_by_now' | 'repository_not_connected' | 'no_code' | 'too_many_waiting' | 'too_many_found'
/**
 * `reason`: why a person said that a known one is no difference, for the agent that found it again. `isSettled`: that was said of the default
 * branch, so the pull request in which it was found again has nothing to say of it.
 */
export type RecordedDifference = { is: 'new' | 'known' | 'opened_again'; id: string; number: number; state: DifferenceState; reason?: string; isSettled?: true } | { is: 'refused'; problem: RecordProblem }

type NewPlace = Omit<PlaceRow, 'differenceId' | 'position'>
interface Checked {
  question: string
  places: NewPlace[]
  opinion: { side: 'code' | 'text' | 'unsure'; reason: string | null } | null
}

const NO_CODE = { repositoryId: null, commit: null, path: null, lineFrom: null, lineTo: null, names: [], shapes: [] }
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

interface DocumentRow {
  id: string
  kind: string
  specId: string | null
  markdown: string
  createdAt: Date
  /** Who changed its text since the newest version. */
  authors: string[]
}

/** The project's documents among `ids`, locked against another copy of their text until the transaction ends (as `lockSourceDocument`). */
export async function lockDocuments(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, DocumentRow>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.documents')<DocumentRow>`
    select t.id, t.kind, t.spec_id as "specId", t.markdown, t.created_at as "createdAt", to_json(t.authors_since_version) as authors from spec_documents t
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = any(${uuidArray([...new Set(ids)])}::uuid[]) and t.deleted_at is null
      and (t.spec_id is null or exists (select 1 from specs s where s.org_id = t.org_id and s.id = t.spec_id and s.deleted_at is null))
    order by t.id for no key update of t`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Since when a passage says these words, and who wrote them, by the versions of its document; nulls when they are older than those, or several people wrote since the newest one. */
async function writtenBy(tx: OrgTx, doc: DocumentRow, anchorText: string, says: string): Promise<{ since: Date | null; byUserId: string | null }> {
  const rows = await tx.named('drift.differences.versions')<{ at: Date; by: string | null; authors: string[]; markdown: string }>`
    select v.created_at as at, v.created_by as by, to_json(v.authors) as authors, v.markdown from spec_document_versions v where v.org_id = ${tx.orgId} and v.document_id = ${doc.id}
    order by v.created_at desc, v.id desc limit ${VERSIONS_READ + 1}`
  const has = (markdown: string) => {
    const words = ` ${wordsOf(markdown).join(' ')} `
    return words.includes(` ${wordsOf(says).join(' ')} `) || words.includes(` ${wordsOf(anchorText).join(' ')} `)
  }
  // of several authors nobody knows whose words these are; whoever only stored the version, as an approval does, did not write them
  const writerOf = ({ by, authors }: { by: string | null; authors: string[] }) => (authors.length === 1 ? authors[0]! : authors.length === 0 || (by !== null && authors.includes(by)) ? by : null)
  const first = rows.findIndex((v) => !has(v.markdown))
  if (first > 0) return { since: rows[first - 1]!.at, byUserId: writerOf(rows[first - 1]!) }
  // it is newer than the newest version, or as old as the document
  const sinceThen = writerOf({ by: null, authors: doc.authors })
  if (first === 0) return { since: null, byUserId: sinceThen }
  return rows.length <= VERSIONS_READ ? { since: doc.createdAt, byUserId: rows.length > 0 ? writerOf(rows.at(-1)!) : sinceThen } : { since: null, byUserId: null }
}

// ---- the call ----

/** What the Git host is asked: whether this code still stands in its file at a commit. */
interface Proof {
  key: string
  was: DifferencePlaceKey
  commit: string
}
const proofOf = (was: DifferencePlaceKey, commit: string): Proof => ({ key: JSON.stringify([was.repositoryId, was.path, was.code, commit]), was, commit })

/** Nothing is written yet, and the host has to be asked these first. */
class AskFirst extends Error {
  constructor(readonly proofs: Proof[]) {
    super('ask the Git host first')
  }
}

/** Runs `write` in a transaction, again with what the Git host said when it asks for that. */
async function withProofs<T>(env: DifferencesEnv, orgId: string, projectId: string, name: string, write: (tx: OrgTx, moved: (was: DifferencePlaceKey, commit: string) => boolean | undefined) => Promise<T>): Promise<T> {
  const known = new Map<string, boolean>()
  for (let round = 1; ; round++) {
    try {
      // whatever is not known by the last round counts as two
      return await env.db.withOrg(orgId, (tx) => write(tx, (was, commit) => known.get(proofOf(was, commit).key) ?? (round >= ROUNDS ? false : undefined)), { name })
    } catch (err) {
      if (!(err instanceof AskFirst)) throw err
      const repositories = await env.db.withOrg(orgId, (tx) => codeRepositories(tx, projectId), { name: 'drift.differences.repositories' })
      for (const proof of err.proofs) if (!known.has(proof.key)) known.set(proof.key, await isGoneFromFile(env, orgId, repositories, proof))
    }
  }
}

/** Whether the code no longer stands in its file. What the host cannot say counts as "it does", so that nothing is joined by mistake. */
async function isGoneFromFile(env: DifferencesEnv, orgId: string, repositories: readonly CodeRepository[], { was, commit }: Proof): Promise<boolean> {
  const repo = repositories.find((r) => r.gitRepositoryId === was.repositoryId)
  if (!repo || repo.silent || !was.path || !was.code) return false
  let got
  try {
    got = await env.host(orgId, repo).readFileAt({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, commit, was.path, CODE_FILE_MAX_BYTES)
  } catch (err) {
    // no access: only a person can change that. Any other failure is the caller's, which tries again
    if (hostFailure(err, env.now()) === 'no') return false
    throw err
  }
  if (!got) return true
  const text = got.bytes && codeFileText(was.path, got.bytes, repo.codePage)
  return text ? locateCode(codeFileLines(was.path, text), was.code, 1) === null : false
}

interface Known {
  row: DifferenceRow
  places: PlaceRow[]
}

const isPullRequestOf = (row: Pick<DifferenceRow, 'prRepositoryId' | 'prNumber'>, pr: Pick<PullRequestOf, 'repositoryId' | 'number'>) => row.prRepositoryId === pr.repositoryId && row.prNumber === pr.number

/** The project's differences that could be one of these, locked. */
async function candidates(tx: OrgTx, projectId: string, places: readonly DifferencePlaceKey[]): Promise<Known[]> {
  const documents = places.flatMap((p) => (p.documentId ? [p.documentId] : []))
  const code = places.filter((p) => p.kind === 'code' && p.repositoryId)
  const ids = await tx.named('drift.differences.candidates')<{ id: string }>`
    select distinct x.difference_id as id from drift_difference_places x
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and (x.document_id = any(${uuidArray([...new Set(documents)])}::uuid[])
      or (x.repository_id = any(${uuidArray([...new Set(code.map((p) => p.repositoryId!))])}::uuid[])
          and (x.path = any(${textArray(tx, code.map((p) => p.path!))}) or x.names && ${textArray(tx, code.flatMap((p) => p.code!.names))} or x.shapes && ${textArray(tx, code.flatMap((p) => p.code!.shapes))})))`
  const rows = await lockRows(tx, ids.map((r) => r.id))
  const placesNow = await placesOf(tx, [...rows.keys()])
  return [...rows.values()].filter((row) => row.projectId === projectId && row.endedWhy !== 'same').map((row) => ({ row, places: placesNow.get(row.id) ?? [] }))
}

/** Whoever finds the same lines beside another passage has nothing new to ask as long as the answer to these is open, or is that the code is wrong. */
const TAKES_ANOTHER_PASSAGE: ReadonlySet<DifferenceState> = new Set(['open', 'asked', 'code_wrong'])
const hasRoomFor = (known: readonly NewPlace[], found: readonly NewPlace[]): boolean => known.length + found.filter((f) => !known.some((p) => isSamePlace(p, f))).length <= L.places

/** Two documents that differ get the code as a third side while nobody has answered; what was answered about them says nothing about the code. */
const TAKES_THE_CODE: ReadonlySet<DifferenceState> = new Set(['open', 'asked'])

/**
 * The one of `known` that these places are of; a host that has to be asked first is asked with all others of the call. `counts`: they are on
 * the default branch (what a pull request says is no side of a question that is open there).
 */
function sameAs(known: readonly Known[], found: readonly NewPlace[], moved: (was: DifferencePlaceKey, commit: string) => boolean | undefined, ask: Proof[], counts: boolean): Known | null {
  const places = found.map(keyOf)
  const commit = found.find((p) => p.kind === 'code')?.commit ?? null
  let best: { known: Known; shared: number } | null = null
  let beside: { known: Known; shared: number } | null = null
  for (const k of known) {
    const like = likeness(k.places.map(keyOf), places)
    if (like.is === 'other') continue
    if (like.is === 'more' && !(counts && TAKES_THE_CODE.has(k.row.state) && hasRoomFor(k.places, found))) continue
    if (like.is === 'fewer' && k.row.state === 'gone') continue
    const isMerged = (x: Known) => (x.row.beforeMerge ? 0 : 1)
    const isBetter = (than: { known: Known; shared: number } | null, shared: number) => !than || isMerged(k) > isMerged(than.known) || (isMerged(k) === isMerged(than.known) && (shared > than.shared || (shared === than.shared && k.row.number < than.known.row.number)))
    if (like.is === 'beside') {
      if (TAKES_ANOTHER_PASSAGE.has(k.row.state) && hasRoomFor(k.places, found) && isBetter(beside, like.shared)) beside = { known: k, shared: like.shared }
      continue
    }
    if (like.is === 'moved') {
      const at = commit === null ? false : moved(like.was, commit)
      if (at === undefined) ask.push(proofOf(like.was, commit!))
      if (at !== true) continue
    }
    if (isBetter(best, like.shared)) best = { known: k, shared: like.shared }
  }
  return (best ?? beside)?.known ?? null
}

/** What becomes of one that was found: another finding of `known`, a part of an earlier one of the same call (`first`), or a new difference. */
interface Planned {
  checked: Checked
  known: Known | null
  first: number | null
}

/** Which earlier one of the same call `c` belongs to: of the same known one, or new both; -1 for none. */
function foundBefore(plan: ReadonlyArray<Planned | RecordProblem>, c: Checked, known: Known | null): number {
  if (known) return plan.findIndex((p) => typeof p !== 'string' && p.known === known && hasRoomFor(p.checked.places, c.places))
  const like = plan.map((p) => (typeof p === 'string' || p.known || p.first !== null ? 'other' : likeness(p.checked.places.map(keyOf), c.places.map(keyOf)).is))
  const same = like.indexOf('same')
  return same >= 0 ? same : like.findIndex((is, i) => is === 'beside' && hasRoomFor((plan[i] as Planned).checked.places, c.places))
}

const isSamePlace = (a: NewPlace, b: NewPlace): boolean =>
  a.kind === 'code' || b.kind === 'code'
    ? a.kind === b.kind && a.repositoryId === b.repositoryId && (sameCode(a, b) || (a.path === b.path && Boolean(a.value && b.value) && sameValue(a.value!, b.value!)))
    : a.documentId === b.documentId && a.anchor === b.anchor

/** Whether a side says something else than it did: by its value, else by its words. */
const saysOther = (was: NewPlace, now: NewPlace): boolean => {
  if (was.value !== null && now.value !== null) return !sameValue(was.value, now.value)
  // the capitals and the marks of a sentence are not what it says
  return was.says === null || now.says === null || was.kind === 'code' ? was.says !== now.says : wordsOf(was.says).join(' ') !== wordsOf(now.says).join(' ')
}

/** The places of a difference with what was found now: the same ones as they are now, the others as they were. */
function joined(was: readonly PlaceRow[], found: readonly NewPlace[], at: Date): { places: NewPlace[]; isOther: boolean } {
  const left = [...found]
  let isOther = false
  const places = was.map((p): NewPlace => {
    const i = left.findIndex((f) => isSamePlace(p, f))
    if (i < 0) return p
    const [now] = left.splice(i, 1) as [NewPlace]
    // the file could not be read this time: what is known of it stays
    if (now.kind === 'code' && now.says === null) return p
    if ((p.kind === 'code' && p.says === null) || !saysOther(p, now)) return { ...now, says: now.says, value: now.value ?? p.value, since: p.since ?? now.since, byUserId: p.since ? p.byUserId : now.byUserId, byName: p.since ? p.byName : now.byName, changedAt: p.changedAt }
    isOther = true
    return { ...now, changedAt: at }
  })
  // one side may be known by its other passage only
  const more = left.slice(0, Math.max(0, L.places - places.length))
  return { places: [...places, ...more], isOther: isOther || more.length > 0 }
}

/** Whether every side that was found and is known says what it said. */
const saysTheSame = (was: readonly NewPlace[], found: readonly NewPlace[]): boolean => found.every((f) => {
  const known = was.find((p) => isSamePlace(p, f))
  return known === undefined || (f.kind === 'code' && f.says === null) || !saysOther(known, f)
})

const sidesOf = (places: readonly NewPlace[]): string[] => places.map((p) => p.kind)

async function writeFinding(tx: OrgTx, difference: { id: string; projectId: string }, source: FoundBy, at: Date): Promise<boolean> {
  const pr = source.by === 'person' ? undefined : source.pullRequest
  const repositoryId = pr?.repositoryId ?? (source.by === 'automation' ? (source.repositoryId ?? null) : null)
  const rows = await tx.named('drift.differences.found')`
    insert into drift_difference_findings (id, org_id, project_id, difference_id, found_by, source_key, user_id, repository_id, commit_sha, pr_number, found_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${difference.projectId}, ${difference.id}, ${source.by}, ${`${source.by}:${source.key}`.slice(0, 200)}, ${source.by === 'person' ? source.userId : null}, ${repositoryId}, ${source.by === 'person' ? null : (source.commit ?? null)}, ${pr?.number ?? null}, ${at})
    on conflict (org_id, difference_id, source_key) do nothing returning id`
  return rows.length > 0
}

const pullRequestSql = (tx: OrgTx, pr: PullRequestOf | undefined) => (pr ? tx.fragment`pr_repository_id = ${pr.repositoryId}, pr_number = ${pr.number}, pr_title = ${sentence(pr.title, 300)}, pr_author = ${sentence(pr.author, 200)}, pr_merged_at = ${pr.mergedAt ?? null}` : tx.fragment`pr_number = pr_number`)

/** A known difference as it was found now; `known` is as it is then. Answers whether it was opened again. */
async function update(tx: OrgTx, env: DifferencesEnv, who: Who, known: Known, found: Checked, opts: { counts: boolean; at: Date }): Promise<boolean> {
  const { row } = known
  const { places, isOther } = joined(known.places, found.places, opts.at)
  const positions = await writePlaces(tx, row, known.places, places)
  const since = row.decidedAt
  const isNewer = isOther || (since !== null && known.places.some((p) => p.changedAt !== null && p.changedAt > since))
  await tx.named('drift.differences.update')`
    update drift_differences set sides = ${textArray(tx, sidesOf(places))}, before_merge = before_merge and not ${opts.counts}::boolean,
      opinion_side = ${found.opinion?.side ?? row.opinionSide}, opinion_reason = ${found.opinion ? found.opinion.reason : row.opinionReason}, ${changed(tx, opts.at)}
    where org_id = ${tx.orgId} and id = ${row.id}`
  known.places = places.map((p, i) => ({ ...p, differenceId: row.id, position: positions[i]! }))
  if (row.state !== 'gone' && !(row.state === 'not_a_difference' && isNewer)) return false
  await openAgain(tx, env.events, who, row, 'check', opts.at)
  Object.assign(row, { state: 'open', decidedAt: null, endedAt: null, endedWhy: null })
  return true
}

/** Writes down what a check, an automation or a person found. See the head of the file. `room`: at most so many new ones; the others are answered as `too_many_found`. */
export async function recordDifferences(env: DifferencesEnv, orgId: string, projectId: string, source: FoundBy, found: readonly FoundDifference[], who: Who = SYSTEM, opts: { room?: number } = {}): Promise<RecordedDifference[]> {
  if (!env.enabled(orgId) || found.length === 0) return []
  const pr = source.by === 'person' ? undefined : source.pullRequest
  // on the default branch already: it counts
  const counts = source.by !== 'pull_request' || Boolean(pr?.mergedAt)
  const out = await withProofs(env, orgId, projectId, 'drift.differences.record', async (tx, moved) => {
    const at = new Date(env.now())
    const project = await findLiveProject(tx, projectId)
    if (!project) return found.map((): RecordedDifference => ({ is: 'refused', problem: 'document_not_found' }))
    await refuseReadOnly(tx, projectId)
    let { next, waiting } = await lockDifferences(tx, projectId)
    const repositories = new Map((await codeRepositories(tx, projectId)).map((r) => [r.gitRepositoryId, r]))
    const documents = await lockDocuments(tx, projectId, found.flatMap((f) => f.passages.map((p) => p.documentId)))

    const check = async (f: FoundDifference): Promise<Checked | RecordProblem> => {
      const question = sentence(f.question, L.questionChars)
      if (question === null) return 'no_question'
      if (f.passages.length + f.code.length === 0) return 'no_place'
      if (f.passages.length + f.code.length > L.places) return 'too_many_places'
      const places: NewPlace[] = []
      // as the check read them, when a document was changed since
      const wasRead: NewPlace[] = []
      for (const p of f.passages) {
        const doc = documents.get(p.documentId)
        if (!doc) return 'document_not_found'
        const read = p.read ?? doc.markdown
        const anchors = sourceAnchorsOf(read, doc.kind)
        const anchor = resolveSourceAnchor(p.anchor, anchors)
        if (!anchor) return 'place_not_found'
        const words = anchor.whole ?? anchor.text
        // the words as the document has them, however the check wrote them down
        const under = wordsUnder(read, anchor)
        const quoted = p.says ? (passageAsWritten(under, p.says) ?? passageNow(under, p.says) ?? words) : p.says === null ? null : words
        let place: NewPlace = { kind: sideOfDocument(doc.kind), documentId: doc.id, specId: doc.specId, anchor: anchor.id, anchorText: anchor.text, ...NO_CODE, ...textSide(quoted, p.value), since: null, byUserId: null, byName: null, changedAt: null, goneAt: null }
        const asRead = place
        if (read !== doc.markdown) {
          const now = sourceAnchorsOf(doc.markdown, doc.kind)
          const [to] = followRememberedAnchors([{ anchor: anchor.id, text: anchor.text, gone: false }], anchors, now)
          if (to!.gone) return 'place_not_found'
          place = passageAfter(place, to!, now.find((a) => a.id === to!.anchor), doc.markdown, at)
        }
        if (places.some((x) => isSamePlace(x, place))) continue
        if (place.says !== null) Object.assign(place, await writtenBy(tx, doc, place.anchorText!, place.says))
        places.push(place)
        wasRead.push(asRead)
      }
      const texts = places.map((p) => p.says)
      for (const c of f.code) {
        if (!repositories.has(c.repositoryId)) return 'repository_not_connected'
        const side = c.path.length > 0 && c.path.length <= 1024 && Number.isInteger(c.lineFrom) && c.lineFrom >= 1 && COMMIT.test(c.commit) ? codeSide(c.code, c.lineFrom, { value: c.value ?? null, texts, ...(c.file ? { file: c.file } : {}) }) : null
        if (!side) return 'no_code'
        const place: NewPlace = { kind: 'code', documentId: null, specId: null, anchor: null, anchorText: null, repositoryId: c.repositoryId, commit: c.commit, path: c.path, ...side, ...(c.unread ? { says: null, value: sentence(c.value, L.valueChars) } : {}), since: pr?.mergedAt ?? (source.by === 'pull_request' ? at : null), byUserId: null, byName: sentence(pr?.author, 200), changedAt: null, goneAt: null }
        if (!places.some((x) => isSamePlace(x, place) && x.path === place.path)) places.push(place)
      }
      // somebody put a document right while the check still read it
      const asItRead = [...wasRead, ...places.slice(wasRead.length)]
      if (agree(places, asItRead) === true && agree(asItRead) !== true) return 'agrees_by_now'
      return { question, places, opinion: f.opinion ? { side: f.opinion.side, reason: sentence(f.opinion.reason, L.opinionChars) } : null }
    }
    const checked: Array<Checked | RecordProblem> = []
    for (const [i, f] of found.entries()) checked.push(i < FOUND_MAX ? await check(f) : 'too_many_found')

    const all = await candidates(tx, projectId, checked.flatMap((c) => (typeof c === 'string' ? [] : c.places.map(keyOf))))
    // of another pull request that is not merged: a difference there, not here. What the default branch has is known; what it had once is not
    const mayBe = (k: Known, now: readonly NewPlace[]) => (counts ? true : k.row.beforeMerge ? isPullRequestOf(k.row, pr!) : k.row.state !== 'gone' && (k.row.state !== 'not_a_difference' || saysTheSame(k.places, now)))
    const plan: Array<Planned | RecordProblem> = []
    const ask: Proof[] = []
    for (const c of checked) {
      if (typeof c === 'string') {
        plan.push(c)
        continue
      }
      const known = sameAs(all.filter((k) => mayBe(k, c.places)), c.places, moved, ask, counts)
      // found twice in one call, or a second passage that the same lines are against: one, with the places of both
      const first = foundBefore(plan, c, known)
      if (first >= 0) {
        const { checked: to } = plan[first] as Planned
        to.places = [...to.places, ...c.places.filter((p) => !to.places.some((x) => isSamePlace(x, p)))].slice(0, L.places)
      }
      plan.push({ checked: c, known, first: known || first < 0 ? null : first })
    }
    if (ask.length > 0) throw new AskFirst(ask)

    const results: RecordedDifference[] = []
    /** New ones, also of a pull request that is not merged, whose person is found once their places are there. */
    const added: string[] = []
    const toTell: string[] = []
    const seen = new Set<string>()
    for (const p of plan) {
      if (typeof p === 'string') {
        results.push({ is: 'refused', problem: p })
        continue
      }
      if (p.first !== null) {
        const made = results[p.first]!
        results.push('id' in made ? { ...made, is: 'known' } : made)
        continue
      }
      if (p.known) {
        const { row } = p.known
        const isSettled = !counts && !row.beforeMerge && row.state === 'not_a_difference'
        const isFirst = !isSettled && (await writeFinding(tx, row, source, at))
        let isOpenedAgain = false
        // the same check again, or a second time in one call: it said so already
        if (isFirst && !seen.has(row.id) && (counts || row.beforeMerge)) {
          const before = p.known.places
          isOpenedAgain = await update(tx, env, who, p.known, p.checked, { counts, at })
          const isOther = p.known.places.length > before.length || before.some((was, i) => isShownOtherwise(was, p.known!.places[i]!))
          if (counts && (isOpenedAgain || row.beforeMerge)) {
            if (row.beforeMerge) await recordOf(tx, env.events, who, row, 'specs.difference.merged', { found_by: source.by })
            await tx.named('drift.differences.counted')`update drift_differences set since = ${pr?.mergedAt ?? at} where org_id = ${tx.orgId} and id = ${row.id}`
            toTell.push(row.id)
          }
          // a document that this check named and the others did not, or a side that says something else since
          if (isOther) await askToMark(tx, row.id, { by: who.actorUserId })
          if (pr && (row.prNumber === null || isOpenedAgain)) await tx.named('drift.differences.pull_request')`update drift_differences set ${pullRequestSql(tx, pr)} where org_id = ${tx.orgId} and id = ${row.id}`
        }
        // the same run thought about it once more (report-difference.ts): what it thinks now counts
        else if (!isFirst && !isSettled && !seen.has(row.id) && p.checked.opinion && (row.state === 'open' || row.state === 'asked') && (p.checked.opinion.side !== row.opinionSide || p.checked.opinion.reason !== row.opinionReason)) {
          await tx.named('drift.differences.opinion')`update drift_differences set opinion_side = ${p.checked.opinion.side}, opinion_reason = ${p.checked.opinion.reason}, ${changed(tx, at)} where org_id = ${tx.orgId} and id = ${row.id}`
        }
        seen.add(row.id)
        results.push({ is: isOpenedAgain ? 'opened_again' : 'known', id: row.id, number: row.number, state: row.state, ...(row.state === 'not_a_difference' && row.decideReason ? { reason: row.decideReason } : {}), ...(isSettled ? { isSettled } : {}) })
        continue
      }
      if (waiting >= L.waiting) {
        results.push({ is: 'refused', problem: 'too_many_waiting' })
        continue
      }
      if (results.filter((r) => r.is === 'new').length >= (opts.room ?? FOUND_MAX)) {
        results.push({ is: 'refused', problem: 'too_many_found' })
        continue
      }
      const { question, places, opinion } = p.checked
      const difference = { id: Bun.randomUUIDv7(), projectId, number: next++ }
      waiting++
      await tx.named('drift.differences.add')`
        insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, pr_repository_id, pr_number, pr_title, pr_author, pr_merged_at, opinion_side, opinion_reason, created_at, updated_at)
        values (${difference.id}, ${tx.orgId}, ${projectId}, ${difference.number}, ${question}, 'open', ${!counts}, ${textArray(tx, sidesOf(places))}, ${pr?.mergedAt ?? at}, ${pr?.repositoryId ?? null}, ${pr?.number ?? null},
          ${sentence(pr?.title, 300)}, ${sentence(pr?.author, 200)}, ${pr?.mergedAt ?? null}, ${opinion?.side ?? null}, ${opinion?.reason ?? null}, ${at}, ${at})`
      await writePlaces(tx, difference, [], places)
      await writeFinding(tx, difference, source, at)
      await recordOf(tx, env.events, who, difference, 'specs.difference.found', { found_by: source.by, before_merge: !counts })
      added.push(difference.id)
      if (counts) toTell.push(difference.id)
      results.push({ is: 'new', id: difference.id, number: difference.number, state: 'open' })
    }
    await assign(tx, projectId, [...new Set([...added, ...toTell])], at)
    if (toTell.length > 0) await askToTell(tx, projectId, pr ? `pr:${pr.repositoryId}:${pr.number}:${source.key}` : source.key, env.now())
    // the branch may have gone on since the commit that was looked at
    const repositoryIds = new Set(counts ? plan.flatMap((p) => (typeof p === 'string' ? [] : p.checked.places.flatMap((x) => x.repositoryId ?? []))) : [])
    for (const repositoryId of repositoryIds) await askToFollow(tx, { projectId, repositoryId }, source.key)
    return results
  })
  const n = (is: RecordedDifference['is']) => out.filter((r) => r.is === is).length
  env.logger.info('Differences between code and documents were found', { event: 'drift.differences.recorded', org_id: orgId, project_id: projectId, found_by: source.by, new: n('new'), known: n('known'), opened_again: n('opened_again'), refused: n('refused') })
  return out
}

// ---- the end of a pull request ----

export interface Settled {
  /** Those that wait for somebody from now on. */
  counted: number
  /** Those that turned out to be one that was known. */
  same: number
  /** Those that ended with a pull request that was closed without a merge. */
  ended: number
  /** Those that had ended with it, and are open again because somebody opened it again. */
  back: number
}

/**
 * What became of a pull request. Merged (`mergedAt`): what was found in it counts from then on. Closed without a merge: it is
 * gone, and comes back when somebody opens the pull request again (`isOpen`). Any number of times.
 */
export async function settlePullRequest(env: DifferencesEnv, orgId: string, projectId: string, pr: PullRequestOf & { mergedAt: Date | null; isOpen?: boolean }, who: Who = SYSTEM): Promise<Settled> {
  const none: Settled = { counted: 0, same: 0, ended: 0, back: 0 }
  if (!env.enabled(orgId)) return none
  return withProofs(env, orgId, projectId, 'drift.differences.settle', async (tx, moved) => {
    if (!(await findLiveProject(tx, projectId))) return none
    const at = new Date(env.now())
    await lockDifferences(tx, projectId)
    const ids = await tx.named('drift.differences.of_pull_request')<{ id: string }>`
      select id from drift_differences where org_id = ${tx.orgId} and project_id = ${projectId} and pr_repository_id = ${pr.repositoryId} and pr_number = ${pr.number} and before_merge and (state <> 'gone' or ended_why = 'not_merged')`
    if (ids.length === 0) return none
    // the documents before the differences, as whoever saves one takes them
    await lockDocuments(tx, projectId, [...(await placesOf(tx, ids.map((r) => r.id))).values()].flat().flatMap((p) => p.documentId ?? []))
    await lockRows(tx, ids.map((r) => r.id))
    // a check does not read the title and the author again after it ended
    const [title, author] = [sentence(pr.title, 300), sentence(pr.author, 200)]
    await tx.named('drift.differences.pull_request_names')`
      update drift_differences set pr_title = coalesce(${title}, pr_title), pr_author = coalesce(${author}, pr_author) where org_id = ${tx.orgId} and id = any(${uuidArray(ids.map((r) => r.id))}::uuid[])`
    await tx.named('drift.differences.pull_request_author')`
      update drift_difference_places set by_name = ${author} where org_id = ${tx.orgId} and difference_id = any(${uuidArray(ids.map((r) => r.id))}::uuid[]) and kind = 'code' and by_name is null and ${author}::text is not null`
    const places = await placesOf(tx, ids.map((r) => r.id))
    const all = await candidates(tx, projectId, [...places.values()].flat().map(keyOf))
    const own = all.filter((k) => ids.some((r) => r.id === k.row.id)).sort((a, b) => a.row.number - b.row.number)
    if (!pr.mergedAt && !pr.isOpen) {
      const left = own.filter((k) => k.row.state !== 'gone')
      for (const k of left) await endDifference(tx, env.events, who, k.row, { why: 'not_merged' }, at)
      return { ...none, ended: left.length }
    }
    const ended = own.filter((k) => k.row.state === 'gone')
    if (!pr.mergedAt) {
      for (const k of ended) await openAgain(tx, env.events, who, k.row, 'check', at)
      return { ...none, back: ended.length }
    }
    const ask: Proof[] = []
    const others = all.filter((k) => !k.row.beforeMerge)
    const plan = own.map((k) => ({ k, known: sameAs(others, k.places, moved, ask, true) }))
    if (ask.length > 0) throw new AskFirst(ask)
    const waiting: string[] = []
    const settled = { ...none, back: ended.length }
    for (const k of ended) {
      await openAgain(tx, env.events, who, k.row, 'check', at)
      Object.assign(k.row, { state: 'open', decidedAt: null, endedAt: null, endedWhy: null })
    }
    for (const { k, known } of plan) {
      if (known) {
        const isOpenedAgain = await update(tx, env, who, known, { question: k.row.question, places: k.places, opinion: null }, { counts: true, at })
        if (isOpenedAgain) await tx.named('drift.differences.pull_request')`update drift_differences set since = ${pr.mergedAt}, ${pullRequestSql(tx, pr)} where org_id = ${tx.orgId} and id = ${known.row.id}`
        await tx.named('drift.differences.findings_join')`
          insert into drift_difference_findings (id, org_id, project_id, difference_id, found_by, source_key, user_id, repository_id, commit_sha, pr_number, found_at)
          select gen_random_uuid(), org_id, project_id, ${known.row.id}, found_by, source_key, user_id, repository_id, commit_sha, pr_number, found_at from drift_difference_findings where org_id = ${tx.orgId} and difference_id = ${k.row.id}
          on conflict (org_id, difference_id, source_key) do nothing`
        await endDifference(tx, env.events, who, k.row, { why: 'same', as: known.row }, at)
        settled.same++
        if (isOpenedAgain) settled.counted++
        continue
      }
      await tx.named('drift.differences.merged')`
        update drift_differences set before_merge = false, since = ${pr.mergedAt}, pr_merged_at = ${pr.mergedAt}, ${changed(tx, at)}
        where org_id = ${tx.orgId} and id = ${k.row.id}`
      await tx.named('drift.differences.merged_code')`update drift_difference_places set since = ${pr.mergedAt} where org_id = ${tx.orgId} and difference_id = ${k.row.id} and kind = 'code'`
      await recordOf(tx, env.events, who, k.row, 'specs.difference.merged', { found_by: 'pull_request' })
      if (k.row.state === 'open' || k.row.state === 'asked') waiting.push(k.row.id)
      settled.counted++
    }
    // who agreed to the documents may be another one than when the pull request was checked
    await assign(tx, projectId, waiting, at)
    const of = `pr:${pr.repositoryId}:${pr.number}:merged:${pr.mergedAt.getTime()}`
    if (settled.counted > 0) await askToTell(tx, projectId, of, env.now())
    await askToFollow(tx, { projectId, repositoryId: pr.repositoryId }, of)
    return settled
  })
}

/** What a later check of the agent says agrees now: those of `ids` that did not end are gone, with the commit it looked at. */
export async function endDifferences(env: DifferencesEnv, orgId: string, projectId: string, ids: readonly string[], by: { repositoryId: string | null; commit: string | null }, who: Who = SYSTEM): Promise<number> {
  if (!env.enabled(orgId) || ids.length === 0) return 0
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = [...(await lockRows(tx, ids)).values()].filter((d) => d.projectId === projectId && d.state !== 'gone' && d.state !== 'not_a_difference')
      for (const d of rows) await endDifference(tx, env.events, who, d, { why: 'agree', ...by }, new Date(env.now()))
      return rows.length
    },
    { name: 'drift.differences.end' },
  )
}
