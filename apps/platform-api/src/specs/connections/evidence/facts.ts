/**
 * What a file of evidence says (LNK-4), read as the person who makes it: for each requirement everything connected to it (`service.ts`),
 * and beside that what its boxes do not say: who agreed and to which revision, every source with its words, the versions of the
 * documents, files and tests, and the commit of each pull request.
 *
 * It is all of one moment: when the text was changed while it was read, it is read again. What could not be read stops it, because a
 * file that is kept as proof must not leave out a part that is there.
 */
import type { OrgTx } from '@nexgile/db'
import { EVIDENCE_MAX_PARTS, type ConnectionKind, type ConnectionPart, type CodeToday, type Connections, type OldSpecsOfRule, type OpenConnectionNode, type RequirementSource } from '@nexgile/platform-client'
import { sourceAnchorsOf, resolveSourceAnchor, type SourceAnchor } from '@nexgile/spec-model'
import type { Who } from '../../../authz/own-roles.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { uuidArray } from '../../../modules/storage/lifecycle.ts'
import type { Logger } from '../../../observability/logger.ts'
import { productRun } from '../../../testing/store.ts'
import { personScopeCheck } from '../../agent-jobs/person-scope.ts'
import { readApprovals } from '../../approvals.ts'
import { TELLING_RESULTS, type TellingResult } from '../../controls/state.ts'
import { placeKey } from '../../code-today/read.ts'
import { todayOf } from '../../doc-files/code-today.ts'
import { hasRole } from '../../doc-files/collect.ts'
import { approverWord, type Translate } from '../../doc-files/words.ts'
import { ofRules } from '../../old-specs/about.ts'
import { OLD_SPECS_FLAG } from '../../old-specs/events.ts'
import { RULE_DECISIONS_FLAG } from '../../open-points/behaviour.ts'
import { OPEN_POINTS_FLAG } from '../../open-points/service.ts'
import { valuesElsewhere } from '../../still-says.ts'
import { listSources, mayReadKnowledge, type SourceReader } from '../../requirement-sources.ts'
import { RULE_CERTAINTY_FLAG, RULES } from '../../rule-certainty.ts'
import { answersTo } from '../../spoken-sources.ts'
import { idOf, kindOf, numbersOf, parseStart, placeRef } from '../refs.ts'
import { connectionsOf } from '../service.ts'
import { commitsOf, type CommitsHost } from './commits.ts'
import { askedPoints, decidedDifferences, decidedPoints, type AskedPoint, type DecidedDifference, type DecidedPoint } from './decided.ts'

export interface EvidenceDocument {
  id: string
  kind: string
  title: string
  revision: number
  updatedAt: Date
  /** Of its text. */
  sha256: string
  isApproved: boolean
  spec: { id: string; title: string } | null
}
/** Who agreed to a page, or to one rule of it. */
export interface Agreed {
  by: string
  at: Date
  /** The revision they agreed to; null for a rule, which is agreed to by its words. */
  revision: number | null
  /** The text says something else since. */
  isOld: boolean
  step: string | null
}
export interface EvidenceTest {
  version: number
  /** Nobody has taken it over yet: an agent drafted it, or somebody still writes it. */
  isDraft: boolean
  last: { result: TellingResult; at: Date; version: number; by: string | null; isByAgent: boolean; run: string } | null
}
/** QAL-2: a suggestion with a source of its own that somebody accepted, and with it what the source says. */
export interface AcceptedSource {
  by: string
  at: Date
  /** The words that it put into the text. */
  words: string
}
/** What was said in a meeting right after the words that a source quotes, by somebody else: "Agreed." for example. */
export interface Answered {
  speaker: string
  second: number
  words: string
}
/** Places that still say a value that a rule has no more. */
export interface OldValue {
  was: string
  places: string[]
}
export interface EvidencePart {
  /** Null: the whole page, which has no requirement of its own. */
  place: SourceAnchor | null
  /** The requirement that a criterion belongs to. */
  parent: SourceAnchor | null
  answer: Connections
  /** What names this place or its requirement. */
  sources: RequirementSource[]
  /** Null: nobody can agree to a text of this kind. */
  agreed: Agreed[] | null
  /** What the old handbooks say of a rule of a feature, and who was right where they differ; null when nobody looked there. */
  handbook: OldSpecsOfRule | null
  /** What a rule of a feature said when its lines of code were named, while none are named for the words it has now. */
  readText: string | null
  /** Rules and designs that still say what this rule said before. */
  stillSay: OldValue[]
  /** What was decided about it at open points that none of its sources names. */
  points: DecidedPoint[]
  /** The questions about it that nobody has decided, and that none of its sources names. */
  asked: AskedPoint[]
  /** Where the code or another page says something else: what was decided, and what still waits. */
  differences: DecidedDifference[]
  /** Where the code does something else today than it says, or may do so since its lines were changed. */
  today: readonly CodeToday[]
}
export interface Evidence {
  org: string
  project: { key: string; name: string }
  page: EvidenceDocument
  /** What the map calls the page: the spec of its requirements, else its own title. */
  name: string
  /** What was asked for: the whole page, or one place of it. */
  of: SourceAnchor | null
  /** Everything connected to what was asked for. */
  whole: Connections
  parts: EvidencePart[]
  /** Sources of the page that name no requirement of it. */
  rest: RequirementSource[]
  /** By the id of the open point that a source names (`refId`). */
  points: ReadonlyMap<string, DecidedPoint>
  /** By the id of the source: who accepted it into the text. */
  accepted: ReadonlyMap<string, AcceptedSource>
  /** By the id of the source: when its file was added, a recording of a meeting for example, whose name often has no year. */
  added: ReadonlyMap<string, Date>
  /** By the id of the source: when the meeting was that it quotes, where a calendar said so. */
  held: ReadonlyMap<string, Date>
  /** By the id of the source: what somebody else answered in the meeting. */
  answered: ReadonlyMap<string, Answered>
  /** The design of the feature whose page this is. */
  design: EvidenceDocument | null
  documents: ReadonlyMap<string, EvidenceDocument>
  tests: ReadonlyMap<string, EvidenceTest>
  /** The commit of a pull request, by its `ref`; null when its host did not say. */
  commits: ReadonlyMap<string, string | null>
  madeBy: string
  madeAt: Date
}

export interface EvidenceEnv extends Pick<AppDeps, 'db' | 'flags' | 'git'> {
  host: CommitsHost | null
  log: Pick<Logger, 'warn'>
  now: () => number
}
export interface EvidenceRequest {
  orgId: string
  projectId: string
  of: string
  who: SourceReader
  member?: Who | null
}

/** Texts of these kinds are no page of requirements or of a design that somebody could agree to: an API contract is a file, a note is a source. */
const NOT_A_PAGE: ReadonlySet<string> = new Set(['contract', 'knowledge'])
/** Answers that are read at the same time. */
const AT_ONCE = 3
const TRIES = 3

interface PageRow extends Omit<EvidenceDocument, 'spec'> {
  markdown: string
  specId: string | null
  specTitle: string | null
}

const documentColumns = (tx: OrgTx) => tx.fragment`d.id, d.kind, coalesce(nullif(d.title, ''), d.name, d.kind) as title, d.revision::float8 as revision, d.updated_at as "updatedAt", d.markdown_sha256 as sha256, d.lock = 'approved' as "isApproved", s.id as "specId", s.title as "specTitle"`
const documentOf = ({ specId, specTitle, id, kind, title, revision, updatedAt, sha256, isApproved }: Omit<PageRow, 'markdown'>): EvidenceDocument => ({ id, kind, title, revision, updatedAt, sha256, isApproved, spec: specId === null ? null : { id: specId, title: specTitle ?? '' } })

/** The page that `of` names, or that has the place it names: 404 when it is not there. */
async function readPage(tx: OrgTx, projectId: string, of: string): Promise<{ page: PageRow; anchor: string | null }> {
  const start = parseStart(of)
  if (!start || (start.kind !== 'document' && start.kind !== 'spec' && start.kind !== 'place')) {
    throw new ApiError('validation_failed', 'Evidence is made of a page, of a requirement or of a criterion: name it as document:<id>, spec:<id>, requirement:<document id>/3 or criterion:<document id>/1.2.', { details: [{ path: 'query.of', message: 'names no page, requirement or criterion' }] })
  }
  const id = start.kind === 'place' ? start.documentId : start.id
  const [page] = await tx.named('specs.connections.evidence_page')<PageRow>`
    select ${documentColumns(tx)}, d.markdown from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and ${start.kind === 'spec' ? tx.fragment`d.spec_id = ${id} and d.kind in ('requirements', 'bugfix')` : tx.fragment`d.id = ${id}`}
    order by d.kind desc limit 1`
  if (!page || NOT_A_PAGE.has(page.kind)) throw new ApiError('not_found')
  return { page, anchor: start.kind === 'place' ? start.anchor : null }
}

/** The places a file has a part for: the criteria of what was asked for, and each requirement without any. */
export function placesOf(anchors: readonly SourceAnchor[], of: SourceAnchor | null): SourceAnchor[] {
  const criteriaOf = (r: SourceAnchor) => {
    const { children } = numbersOf(r.id)
    return children === null ? [] : anchors.filter((a) => a.kind === 'criterion' && a.id.startsWith(children))
  }
  if (of?.kind === 'criterion') return [of]
  const all = anchors.filter((a) => a.kind === 'criterion' || (a.kind === 'requirement' && criteriaOf(a).length === 0))
  if (of === null) return all
  const mine = criteriaOf(of)
  return mine.length > 0 ? mine : [of]
}

const PARTS: Readonly<Record<ConnectionPart, string>> = {
  documents: 'specs.connections.part.documents',
  sources: 'specs.connections.part.sources',
  feedback: 'specs.connections.part.feedback',
  work: 'specs.connections.part.work',
  tests: 'specs.connections.part.tests',
  code: 'specs.connections.part.code',
}

/** The words of a part of the answer: "tests", "where it comes from". */
export const partWord = (part: ConnectionPart, t: Translate): string => t(PARTS[part])

/** `before` is asked with the page before anything else is read of it. */
export async function readEvidence(env: EvidenceEnv, i: EvidenceRequest, t: Translate, before: (tx: OrgTx, documentId: string) => Promise<void>): Promise<Evidence> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(i.orgId, run, { userId: i.who.userId, name })
  for (let attempt = 1; ; attempt++) {
    const { page, anchor } = await inOrg('specs.connections.evidence_page', async (tx) => {
      const read = await readPage(tx, i.projectId, i.of)
      if (attempt === 1) await before(tx, read.page.id)
      return read
    })
    const anchors = sourceAnchorsOf(page.markdown, page.kind)
    const of = anchor === null ? null : resolveSourceAnchor(anchor, anchors)
    if (anchor !== null && (!of || of.kind === 'heading')) throw new ApiError('not_found')
    const places = placesOf(anchors, of)
    if (places.length > EVIDENCE_MAX_PARTS) {
      throw new ApiError('limit_reached', `${places.length} requirements are too many for one file: at most ${EVIDENCE_MAX_PARTS} are possible at once. Take one requirement of the page.`, { details: { limit: 'evidence_parts', count: places.length, max: EVIDENCE_MAX_PARTS } })
    }

    const connected = (ref: string) => connectionsOf(env, { orgId: i.orgId, projectId: i.projectId, of: ref, depth: 3, offset: 0, isProof: true, who: i.who, ...(i.member === undefined ? {} : { member: i.member }) }, env.log)
    const refs = [of ? placeRef(page.id, of.id) : `document:${page.id}`, ...places.filter((p) => p !== of).map((p) => placeRef(page.id, p.id))]
    const answers = await eachOf(refs, AT_ONCE, connected)
    const unread = [...new Set(answers.flatMap((a) => a.missing))]
    if (unread.length > 0) throw new ApiError('unavailable', `The file was not made, because a part of it could not be read just now: ${unread.map((p) => partWord(p, t)).join(', ')}. Try again in a moment.`)
    const answerOf = new Map(refs.map((ref, n) => [ref, answers[n]!]))

    // whose code they may read is asked outside a transaction: it can need the Git host
    const scope = await personScopeCheck({ db: env.db, git: env.git })({ orgId: i.orgId, projectId: i.projectId, userId: i.who.userId })
    const read = await inOrg('specs.connections.evidence', (tx) => readBeside(tx, env, i, page, answers, places, scope?.readable ?? null, t))
    if (read.revision !== page.revision) {
      // somebody writes in it now: what is connected may be to other words than those of the text that was read
      if (attempt < TRIES) continue
      throw new ApiError('conflict', 'The page is being changed right now. Try again in a moment.', { details: { reason: 'page_changing' } })
    }

    const named = new Set<string>()
    const parts = places.map((place): EvidencePart => {
      const { parent } = numbersOf(place.id)
      const requirement = parent === null ? null : (anchors.find((a) => a.kind === 'requirement' && a.id === parent) ?? null)
      const sources = read.sources.filter((s) => !s.anchorGone && (s.anchor === place.id || s.anchor === requirement?.id))
      for (const s of sources) named.add(s.id)
      const at = [place.id, ...(requirement ? [requirement.id] : [])]
      return { place, parent: requirement, answer: answerOf.get(placeRef(page.id, place.id))!, sources, agreed: read.agreed(place), handbook: read.handbook.get(place.id) ?? null, readText: read.rules.get(place.id)?.readText ?? null, stillSay: read.rules.get(place.id)?.stillSay ?? [], points: read.pointsAt(place, sources), asked: read.askedAt(place, sources), differences: at.flatMap((a) => read.differences.get(a) ?? []), today: at.flatMap((a) => read.today.get(placeKey(page.id, a)) ?? []) }
    })
    const whole = answers[0]!
    if (parts.length === 0) parts.push({ place: null, parent: null, answer: whole, sources: read.sources, agreed: read.agreed(null), handbook: null, readText: null, stillSay: [], points: [], asked: [], differences: [...read.differences.values()].flat(), today: [...read.today.values()].flat() })
    const start = whole.nodes[0] as OpenConnectionNode
    const pulls = [...new Set(answers.flatMap((a) => a.nodes.flatMap((n) => (n.kind === 'pull_request' && !('hidden' in n) ? [n.ref] : []))))]
    return {
      org: read.org,
      project: read.project,
      page: documentOf(page),
      name: page.specTitle ?? start.place.page ?? page.title,
      of,
      whole,
      parts,
      rest: of === null && places.length > 0 ? read.sources.filter((s) => !named.has(s.id)) : [],
      points: read.points,
      accepted: read.accepted,
      added: read.added,
      held: read.held,
      answered: read.answered,
      design: read.design,
      documents: read.documents,
      tests: read.tests,
      commits: env.host && pulls.length > 0 ? await commitsOf(env, env.host, i, pulls) : new Map(),
      madeBy: read.person,
      madeAt: new Date(env.now()),
    }
  }
}

/** Reads `items`, a few at a time, in their order. */
async function eachOf<A, B>(items: readonly A[], atOnce: number, read: (item: A) => Promise<B>): Promise<B[]> {
  const out: B[] = Array.from({ length: items.length })
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) {
        const n = next++
        out[n] = await read(items[n]!)
      }
    }),
  )
  return out
}

const DOCUMENT_KINDS: ReadonlySet<ConnectionKind> = new Set(['design', 'feature', 'page'])

async function readBeside(tx: OrgTx, env: EvidenceEnv, i: EvidenceRequest, page: PageRow, answers: readonly Connections[], places: readonly SourceAnchor[], readable: ReadonlySet<string> | null, t: Translate) {
  const [at] = await tx.named('specs.connections.evidence_head')<{ org: string; key: string; project: string; person: string | null; revision: number }>`
    select o.name as org, p.key, p.name as project, (select u.display_name from users u where u.id = ${i.who.userId}) as person,
      coalesce((select d.revision::float8 from spec_documents d where d.org_id = p.org_id and d.id = ${page.id}), 0) as revision
    from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${i.projectId}`
  if (!at) throw new ApiError('not_found')

  const refs = [...new Set(answers.flatMap((a) => a.nodes.flatMap((n) => ('hidden' in n ? [] : [n.ref]))))]
  const ids = (is: (kind: ConnectionKind) => boolean) => uuidArray(refs.flatMap((r) => (is(kindOf(r)) ? [idOf(r)] : [])))
  const documents = await tx.named('specs.connections.evidence_documents')<Omit<PageRow, 'markdown'>>`
    select ${documentColumns(tx)} from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${ids((k) => DOCUMENT_KINDS.has(k))}::uuid[])`
  // the same result as the box of the test speaks of (`details.ts`)
  const tests = await tx.named('specs.connections.evidence_tests')<{ id: string; version: number; isDraft: boolean; last: (Omit<NonNullable<EvidenceTest['last']>, 'at'> & { at: string }) | null }>`
    select c.id, c.version, c.status = 'draft' as "isDraft", (
      select jsonb_build_object('result', e.result, 'at', coalesce(e.finished_at, e.updated_at), 'version', e.case_version, 'run', t.name, 'isByAgent', e.recorded_source = 'agent',
        'by', (select u.display_name from users u where u.id = case when e.recorded_by is null then e.tester_id else e.recorded_by end))
      from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id and t.deleted_at is null and ${productRun(tx)}
      where e.org_id = c.org_id and e.case_id = c.id and e.result = any(${`{${TELLING_RESULTS.join(',')}}`}::text[])
      order by e.finished_at desc nulls last, e.id desc limit 1) as last
    from test_cases c where c.org_id = ${tx.orgId} and c.id = any(${ids((k) => k === 'test')}::uuid[])`

  const sources: RequirementSource[] = []
  if (!answers[0]!.closed.includes('sources') && env.flags.isEnabled('specs.requirement_sources', { orgId: i.orgId, userId: i.who.userId })) {
    let cursor: string | undefined
    do {
      const read = await listSources(tx, i.who, { id: page.id, projectId: i.projectId }, { cursor })
      sources.push(...read.items)
      cursor = read.nextCursor ?? undefined
    } while (cursor)
  }
  const isMember = await hasRole(tx, i.who.userId, i.projectId)
  const handbook = await handbooksOf(tx, env, i, page, places)
  const flagged = { orgId: i.orgId, userId: i.who.userId }
  const decisions = env.flags.isEnabled(OPEN_POINTS_FLAG, flagged) && env.flags.isEnabled(RULE_DECISIONS_FLAG, flagged)
  const points = isMember ? await pointsOf(tx, i, page, sources, handbook, t) : { all: new Map<string, DecidedPoint>(), at: () => [], asked: () => [] }

  return {
    org: at.org,
    project: { key: at.key, name: at.project },
    person: at.person ?? t('specs.comments.someone'),
    revision: at.revision,
    documents: new Map(documents.map((d) => [d.id, documentOf(d)])),
    tests: new Map(tests.map(({ id, version, isDraft, last }): [string, EvidenceTest] => [id, { version, isDraft, last: last && { ...last, at: new Date(last.at) } }])),
    sources,
    points: points.all,
    pointsAt: points.at,
    askedAt: points.asked,
    differences: isMember ? await decidedDifferences(tx, env, { orgId: i.orgId, projectId: i.projectId, documentId: page.id, who: i.who, readable }, t) : new Map<string, DecidedDifference[]>(),
    today: isMember ? await todayOf(tx, i.who.userId, i.projectId, [page.id], { readable, decisions }, new Date(env.now())) : new Map<string, CodeToday[]>(),
    accepted: isMember ? await acceptedOf(tx, sources, t) : new Map<string, AcceptedSource>(),
    ...(await meetingsOf(tx, i, sources)),
    design: page.kind === 'feature' ? await designOf(tx, page.id) : null,
    rules: page.kind === 'feature' ? await rulesOf(tx, i, page.id) : new Map(),
    agreed: await agreedOf(tx, env, i, page, t),
    handbook,
  }
}

/** What was decided at the open points that these sources and handbooks name, and at those about a rule of the page: a statement alone does not say who said it, or why. */
async function pointsOf(tx: OrgTx, i: EvidenceRequest, page: PageRow, sources: readonly RequirementSource[], handbook: ReadonlyMap<string, OldSpecsOfRule>, t: Translate) {
  const rules = page.kind !== 'feature' ? [] : await tx.named('specs.connections.evidence_rules_at')<{ id: string; anchor: string }>`
    select r.id, r.anchor from (${RULES(tx, tx.fragment`f.document_id = ${page.id}`)}) r where r.anchor is not null`
  const ids = [...new Set(sources.flatMap((s) => ((s.kind === 'statement' || s.kind === 'open_point') && s.readable && s.refId ? [s.refId] : [])))]
  const numbersOfPoints = (said: OldSpecsOfRule | undefined) => (said?.differences ?? []).flatMap(({ difference: { point } }) => (point?.status === 'decided' ? [point.number] : []))
  const all = await decidedPoints(tx, i.projectId, { ids, numbers: [...new Set([...handbook.values()].flatMap(numbersOfPoints))], rules: rules.map((r) => r.id) }, t)
  const asked = await askedPoints(tx, i.projectId, rules.map((r) => r.id))
  const ruleAt = (place: SourceAnchor) => rules.find((r) => r.anchor === place.id)?.id
  return {
    all,
    /** Those that no source of the place names already. */
    at: (place: SourceAnchor, named: readonly RequirementSource[]): DecidedPoint[] => {
      const [rule, numbers, known] = [ruleAt(place), numbersOfPoints(handbook.get(place.id)), new Set(named.map((s) => s.refId))]
      return [...all].flatMap(([id, p]) => (!known.has(id) && ((rule !== undefined && p.ruleId === rule) || numbers.includes(p.number)) ? [p] : []))
    },
    asked: (place: SourceAnchor, named: readonly RequirementSource[]): AskedPoint[] => (asked.get(ruleAt(place) ?? '') ?? []).filter((p) => !named.some((s) => s.refId === p.id)),
  }
}

/** Who accepted a source into the text: a decision of a meeting is agreed to by whoever puts it there. Lines of code are what a rule was read from, and nobody's word. */
async function acceptedOf(tx: OrgTx, sources: readonly RequirementSource[], t: Translate): Promise<Map<string, AcceptedSource>> {
  const ids = sources.flatMap((s) => (s.readable && s.kind !== 'code' && s.suggestionId ? [s.id] : []))
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.connections.evidence_accepted')<{ id: string; at: Date; words: string; by: string | null; isGone: boolean }>`
    select s.id, g.decided_at as at, coalesce(g.accepted_text, g.after_text) as words, u.display_name as by, g.decided_by is null as "isGone"
    from requirement_sources s join spec_suggestions g on g.org_id = s.org_id and g.id = s.suggestion_id left join users u on u.id = g.decided_by
    where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(ids)}::uuid[]) and g.status = 'accepted' and g.decided_at is not null`
  return new Map(rows.map((r) => [r.id, { by: r.by ?? t(r.isGone ? 'specs.comments.deletedUser' : 'specs.comments.someone'), at: r.at, words: r.words }]))
}

/** Of the files that the sources quote: when each was added, and of a meeting when it was and what somebody answered. */
async function meetingsOf(tx: OrgTx, i: EvidenceRequest, sources: readonly RequirementSource[]): Promise<Pick<Evidence, 'added' | 'held' | 'answered'>> {
  const files = sources.filter((s) => s.readable && s.fileId !== null && s.fileState !== 'not_in_project')
  if (files.length === 0) return { added: new Map(), held: new Map(), answered: new Map() }
  const rows = await tx.named('specs.connections.evidence_added')<{ id: string; at: Date; held: Date | null }>`
    select f.id, f.created_at as at, (select min(m.started_at) from knowledge_meetings m where m.org_id = f.org_id and m.source_id = f.source_id and m.external_id = f.external_id) as held
    from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuidArray([...new Set(files.map((s) => s.fileId!))])}::uuid[])`
  const byFile = new Map(rows.map((r) => [r.id, r]))
  const at = (which: 'at' | 'held') => new Map(files.flatMap((s) => { const day = byFile.get(s.fileId!)?.[which]; return day ? [[s.id, day] as const] : [] }))
  return { added: at('at'), held: at('held'), answered: mayReadKnowledge(i.who) ? await answersTo(tx, i.who.userId, files.map((s) => s.id)) : new Map() }
}

async function designOf(tx: OrgTx, featureId: string): Promise<EvidenceDocument | null> {
  const [row] = await tx.named('specs.connections.evidence_design')<Omit<PageRow, 'markdown'>>`
    select ${documentColumns(tx)} from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.design_feature_id = ${featureId} and d.deleted_at is null and d.retired_at is null order by d.created_at, d.id limit 1`
  return row ? documentOf(row) : null
}

/** Of the rules of a feature that say something else than when their code was read: what they said, and who still says it. Places on other pages are for somebody with a role on the project. */
async function rulesOf(tx: OrgTx, i: EvidenceRequest, featureId: string): Promise<Map<string, { readText: string; stillSay: OldValue[] }>> {
  const rows = await tx.named('specs.connections.evidence_reworded')<{ id: string; anchor: string; readText: string }>`
    select r.id, r.anchor, r.read_text as "readText" from (${RULES(tx, tx.fragment`f.document_id = ${featureId}`)}) r
    where r.anchor is not null and r.read_text is not null
      and exists (select 1 from requirement_sources s where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.removed_at is null and s.activated_at is not null)
      and not exists (select 1 from requirement_sources s where s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.wording_key = r.text_key)`
  if (rows.length === 0) return new Map()
  const old = (await hasRole(tx, i.who.userId, i.projectId)) ? await valuesElsewhere(tx, i.projectId, [featureId]) : []
  return new Map(rows.map((r) => [r.anchor, { readText: r.readText, stillSay: old.filter((v) => v.rule.id === r.id).map((v) => ({ was: v.was, places: v.places.map((p) => p.name) })) }]))
}

/** What the old handbooks say of the rules at these places of a feature, by the place. */
async function handbooksOf(tx: OrgTx, env: EvidenceEnv, i: EvidenceRequest, page: PageRow, places: readonly SourceAnchor[]): Promise<Map<string, OldSpecsOfRule>> {
  if (page.kind !== 'feature' || places.length === 0 || !env.flags.isEnabled(OLD_SPECS_FLAG, { orgId: i.orgId, userId: i.who.userId })) return new Map()
  const rules = await tx.named('specs.connections.evidence_rules')<{ id: string; anchor: string }>`
    select r.id, r.anchor from (${RULES(tx, tx.fragment`f.document_id = ${page.id}`)}) r where r.anchor is not null`
  const asked = new Set(places.map((p) => p.id))
  const mine = rules.filter((r) => asked.has(r.anchor))
  const said = await ofRules(tx, i.projectId, mine.map((r) => r.id), new Date(env.now()))
  return new Map(mine.flatMap((r) => (said.get(r.id)?.looked ? [[r.anchor, said.get(r.id)!] as const] : [])))
}

/** Who agreed to a place: the approvals of its page, or for a rule of a feature the person who said that it is right. */
async function agreedOf(tx: OrgTx, env: EvidenceEnv, i: EvidenceRequest, page: PageRow, t: Translate): Promise<(place: SourceAnchor | null) => Agreed[] | null> {
  if (page.kind === 'feature') {
    if (!env.flags.isEnabled(RULE_CERTAINTY_FLAG, { orgId: i.orgId, userId: i.who.userId })) return () => null
    const rows = await tx.named('specs.connections.evidence_confirmed')<{ anchor: string; at: Date; isOld: boolean; by: string | null; isGone: boolean }>`
      select r.anchor, r.confirmed_at as at, r.confirmed_key is distinct from r.text_key as "isOld", u.display_name as by, r.confirmed_by is null as "isGone"
      from (${RULES(tx, tx.fragment`f.document_id = ${page.id}`)}) r left join users u on u.id = r.confirmed_by where r.confirmed_at is not null and r.anchor is not null`
    const byAnchor = new Map(rows.map((r) => [r.anchor, r]))
    return (place) => {
      if (place === null) return null
      const r = byAnchor.get(place.id)
      return r ? [{ by: r.by ?? t(r.isGone ? 'specs.comments.deletedUser' : 'specs.comments.someone'), at: r.at, revision: null, isOld: r.isOld, step: null }] : []
    }
  }
  if (page.specId === null || !(await hasRole(tx, i.who.userId, i.projectId))) return () => null
  const { gated, phases } = await readApprovals(tx, { userId: i.who.userId, source: 'person' }, page.specId)
  const phase = gated ? phases.find((p) => p.phase === page.kind) : undefined
  if (!phase) return () => null
  const agreed = phase.approvals.map((a): Agreed => ({ by: approverWord(a, t), at: new Date(a.createdAt), revision: a.revision, isOld: a.outdated === true || a.earlierText === true, step: a.step?.name ?? null })).sort((a, b) => a.at.getTime() - b.at.getTime())
  return () => agreed
}
