/**
 * The answer about what is connected (LNK-1), from what was read (reader.ts). Pure: which things a person sees, in which state each
 * is, what an edge means, and what is cut when there are too many.
 *
 * Something the person may not open is one `hidden` thing for each link to it: two links to the same file look like two
 * things, so nobody learns that they are one. Its edge says what it is to the thing asked about, never its words.
 */
import {
  CONNECTIONS_MAX_NODES,
  CONNECTION_KINDS,
  CONNECTION_PARTS,
  CONNECTION_PLACES_MAX,
  type ConnectionEdge,
  type ConnectionFact,
  type ConnectionGroup,
  type ConnectionKind,
  type ConnectionMeaning,
  type ConnectionNode,
  type ConnectionPlace,
  type ConnectionWords,
  type Connections,
  type OpenConnectionNode,
  type ProofState,
  type RequirementSourceKind,
} from '@nexgile/platform-client'
import { compareAnchorIds, sourceAnchorsOf, writtenAnchorId, type SourceAnchor } from '@nexgile/spec-model'
import { specFinished } from '@nexgile/spec-model/features'
import { ApiError } from '../../http/errors.ts'
import { codeLinkUrl, type CodeLinkPlace } from '../design-docs/store.ts'
import { commentWords, opensSource, type OpenNames, type SourceRow } from '../requirement-sources.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { wordingKey } from '../rule-certainty.ts'
import type { DocumentDetails, LastResult, ProofRow } from './details.ts'
import { passageOf, type LinkRow } from './links.ts'
import { proofOf, testProof, weakestProof } from './proof.ts'
import { idOf, kindOf, numbersOf, placeOf } from './refs.ts'
import type { Walk } from './reader.ts'
import { compareNames } from '../../text-search/name-order.ts'

const TITLE_CHARS = 1200
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** An edge from what rests on something to what it rests on, whichever of the two was asked about. */
export function edgeOf(row: Pick<LinkRow, 'f' | 't' | 'm' | 'd'>): { from: string; to: string; meaning: ConnectionMeaning } {
  const { f, t, m, d } = row
  // a contradiction has no direction: always the same one, however it was found
  if (m === 'contradicts') return f < t ? { from: f, to: t, meaning: m } : { from: t, to: f, meaning: m }
  // a thing is decided in and asked by what is above it, and designed in, built, proved and changed by what is below it
  const isForward = m === 'decided_in' || m === 'asked_by' ? d === 'up' : m === 'refers_to' ? d !== 'in' : d === 'down'
  return isForward ? { from: f, to: t, meaning: m } : { from: t, to: f, meaning: m }
}

interface Thing {
  /** The name it was found by; a hidden thing gets one that says nothing at the end. */
  id: string
  step: number
  kind: ConnectionKind
  /** Null: the person may not open it. */
  node: OpenConnectionNode | null
}

/** The words of the places of a project's documents, each document read once. */
class Texts {
  private readonly anchors = new Map<string, readonly SourceAnchor[]>()
  private readonly criteria = new Map<string, Map<string, string>>()
  constructor(private readonly walk: Walk) {}

  of(documentId: string): readonly SourceAnchor[] | null {
    const text = this.walk.details.texts.get(documentId)
    // one of too many documents to read: nothing is known of its words
    if (!text || (text.markdown === '' && !text.isEmpty)) return null
    const known = this.anchors.get(documentId)
    if (known) return known
    const read = sourceAnchorsOf(text.markdown, text.kind)
    this.anchors.set(documentId, read)
    return read
  }
  /** What the criterion of a spec says now: undefined when that was not read. */
  criterion(specId: string, id: string): string | undefined {
    let known = this.criteria.get(specId)
    if (!known) {
      known = new Map()
      for (const [documentId, d] of this.walk.details.texts) if (d.specId === specId) for (const a of this.of(documentId) ?? []) if (a.kind === 'criterion' && !known.has(a.id)) known.set(a.id, a.text)
      this.criteria.set(specId, known)
    }
    return known.get(id)
  }
}

const hasSameWords = (texts: Texts, specId: string, criterion: string, key: string | null): boolean => {
  const now = key === null ? undefined : texts.criterion(specId, criterion)
  return now === undefined || wordingKey(now) === key
}

const resultFact = (last: LastResult | null): ConnectionFact | null => (last ? { code: 'result', result: last.result, at: new Date(last.at).toISOString() } : null)

/** The state of a place, how many tests it has, and how many drafts of tests, which prove nothing yet. */
function placeProof(walk: Walk, texts: Texts, documentId: string, anchor: string): { state: ProofState | null; tests: { total: number; done: number }; drafts: number } {
  if (walk.closed.has('tests') || walk.missing.has('tests')) return { state: null, tests: { total: 0, done: 0 }, drafts: 0 }
  const document = walk.details.texts.get(documentId)
  const { written, children } = numbersOf(anchor)
  const ofCriterion = (proofs: readonly ProofRow[]) => proofs.map((p) => testProof(p.last, p.fits && (document?.specId ? hasSameWords(texts, document.specId, p.id, p.key) : true)))
  const linked = walk.details.proofs.filter((p) => (document?.specId ? p.of === document.specId : p.of === documentId) && (p.id === written || (children !== null && p.id.startsWith(children))))
  const mine = linked.filter((p) => !p.isDraft)
  const drafts = new Set(linked.flatMap((p) => (p.isDraft ? [p.testId] : []))).size
  const byTest = new Map(mine.map((p) => [p.testId, p]))
  const tests = { total: byTest.size, done: [...byTest.values()].filter((p) => p.last?.result === 'pass').length }
  // a requirement holds when all its criteria do; a rule of one line has its tests itself
  const criteria = children !== null ? (texts.of(documentId) ?? []).filter((a) => a.kind === 'criterion' && a.id.startsWith(children)) : []
  if (criteria.length === 0) return { state: proofOf(ofCriterion(mine)), tests, drafts }
  return { state: weakestProof([...new Set(criteria.map((a) => writtenAnchorId(a.id).id))].map((id) => proofOf(ofCriterion(mine.filter((p) => p.id === id || p.id === written))))), tests, drafts }
}

/** Where a document of the project opens. */
const pageOf = (documentId: string, d: DocumentDetails): ConnectionPlace => ({ documentId, documentKind: d.kind, ...(d.spec ? { spec: d.spec } : {}), ...(d.name ? { name: d.name } : {}) })

const LINK_STATES: Readonly<Record<string, string>> = { ok: 'ok', checked: 'ok', missing: 'gone', gone: 'gone', changed: 'changed', wrong: 'changed' }
const WORST = ['gone', 'changed', 'earlier', 'unchecked', 'ok']

type CodeRow = Record<string, unknown>
/** A file of code, from every link to it and every line of it that a rule rests on. */
function codeNode(ref: string, rows: readonly CodeRow[]): OpenConnectionNode {
  const text = (x: CodeRow, k: string) => (typeof x[k] === 'string' ? (x[k] as string) : null)
  const number = (x: CodeRow, k: string) => (typeof x[k] === 'number' ? (x[k] as number) : null)
  const [first] = rows as [CodeRow]
  const path = text(first, 'path') ?? text(first, 'filePath') ?? text(first, 'targetPath') ?? text(first, 'href') ?? ''
  const states = rows.map((x) => {
    const state = LINK_STATES[text(x, 'status') ?? ''] ?? 'unchecked'
    return x.earlier === true && WORST.indexOf(state) > WORST.indexOf('earlier') ? 'earlier' : state
  })
  const urls = rows.flatMap((x) => {
    if (x.evidence !== true) return codeLinkUrl(x as unknown as CodeLinkPlace) ?? []
    if (x.commitGone === true) return []
    return codeLinesUrl({ provider: text(x, 'provider'), htmlUrl: text(x, 'htmlUrl') }, { path, lineFrom: number(x, 'lineFrom')!, lineTo: number(x, 'lineTo')!, commit: text(x, 'commit'), routine: text(x, 'routine') }) ?? []
  })
  const places = new Map(rows.flatMap((x) => (number(x, 'lineFrom') === null ? [] : [[`${number(x, 'lineFrom')}-${number(x, 'lineTo')}`, { from: number(x, 'lineFrom')!, to: number(x, 'lineTo') }]])))
  const [one] = places.values()
  // lines that were read at several commits have none in common
  const commits = new Set(rows.flatMap((x) => (x.evidence === true && x.commitGone !== true ? (text(x, 'commit') ?? []) : [])))
  return {
    ref,
    kind: 'code',
    key: null,
    title: cut(path.split('/').filter(Boolean).at(-1) ?? path, TITLE_CHARS),
    state: WORST.find((s) => states.includes(s)) ?? null,
    fact: places.size > 1 ? { code: 'places', count: places.size } : one ? { code: 'lines', ...one } : null,
    place: { ...(urls[0] ? { url: urls[0] } : {}), ...(text(first, 'repository') ? { repository: text(first, 'repository')! } : {}), path: cut(path, 400), ...(commits.size === 1 ? { commit: [...commits][0]! } : {}) },
  }
}

const field = (x: LinkRow['x'], k: string) => (typeof x?.[k] === 'string' ? (x[k] as string) : null)
/** The parts of a source's row that say who may see it. */
const sourceOf = (x: LinkRow['x']): Parameters<typeof opensSource>[0] & { kind: RequirementSourceKind } => ({
  kind: field(x, 'kind') as RequirementSourceKind,
  fileId: field(x, 'fileId'),
  missingFileId: field(x, 'missingFileId'),
  passageRemovedAt: x?.passageRemoved === true ? new Date(0) : null,
  label: field(x, 'label'),
  refId: field(x, 'refId'),
}) satisfies Pick<SourceRow, 'kind' | 'fileId' | 'missingFileId' | 'passageRemovedAt' | 'label' | 'refId'>

/** A source that is no thing of its own: a web page, somebody's words, a comment, a file that is gone. */
function sourceNode(walk: Walk, ref: string, x: NonNullable<LinkRow['x']>, quote: string | null): OpenConnectionNode {
  const { kind, missingFileId, passageRemovedAt, label } = sourceOf(x)
  const url = field(x, 'url')
  const fits: ConnectionFact | null = typeof x.fit === 'number' ? { code: 'fits', fit: x.fit } : null
  const base = { ref, key: null, state: null, fact: fits, place: url ? { url: cut(url, 2048) } : {} }
  if (kind === 'knowledge') return { ...base, kind: 'knowledge', title: label ?? '', state: missingFileId ? 'not_in_project' : passageRemovedAt ? 'removed' : 'deleted' }
  const said = walk.details.said.get(field(x, 'id') ?? '')
  const body = kind === 'comment' ? commentWords(said?.body ?? '') : null
  const [name, at] = kind === 'comment' ? [said?.author ?? null, said?.at ?? null] : [field(x, 'saidBy'), field(x, 'saidAt')]
  return {
    ...base,
    kind: 'source',
    source: kind,
    // an open point by its number and what it asks
    key: kind === 'open_point' ? label : null,
    title: cut(oneLine(kind === 'open_point' ? (field(x, 'point') ?? '') : (body ?? label ?? quote ?? url ?? '')), TITLE_CHARS),
    fact: at ? { code: 'said', name: name?.slice(0, 200) ?? null, at: new Date(at).toISOString() } : fits,
  }
}

/** A sentence of a knowledge file; of a recorded meeting without the name and the time that stand before it in the text. */
function wordsOf(walk: Walk, passage: string, quote: string): ConnectionWords {
  const said = walk.details.spoken.get(passage)
  return { passage, quote: cut(said?.words ?? quote, 1000), ...(said && { speaker: said.speaker, second: said.second }) }
}

/** Every thing that was found and is still there, in the order of an answer, and the links between them. */
export function thingsOf(walk: Walk): { things: Map<string, Thing>; edges: ConnectionEdge[] } {
  const { details, project } = walk
  const texts = new Texts(walk)
  const may: OpenNames = {
    role: true,
    knowledge: walk.knowledge,
    file: (id) => walk.files.has(id),
    comment: (id) => (walk.details.said.get(id)?.isThere ? true : undefined),
    attachment: (id) => walk.details.said.get(id)?.isThere === true,
    change: (id) => walk.changes === null || (id !== null && walk.changes.has(id)),
  }
  /** Of a source, by its own row: whether the comment or the file of a chat is there is known by the row. */
  const opens = (x: NonNullable<LinkRow['x']>) => {
    const source = sourceOf(x)
    return opensSource(source.kind === 'comment' || source.kind === 'attachment' ? { ...source, refId: field(x, 'id') } : source, may)
  }
  const isGone = (ref: string): string | null => {
    const { documentId, anchor } = placeOf(ref)
    const known = texts.of(documentId)
    return known && !known.some((a) => a.id === anchor || writtenAnchorId(a.id).id === anchor) ? anchor : null
  }
  /** The page of a place that is not in its text any more. */
  const pageRef = (documentId: string): string => {
    const d = details.texts.get(documentId)!
    return d.specId ? `spec:${d.specId}` : `${d.kind === 'feature' ? 'feature' : 'page'}:${documentId}`
  }

  const rowsTo = Map.groupBy(walk.rows, (r) => r.t)
  const nodeOf = (ref: string): OpenConnectionNode | null => {
    const [kind, id] = [kindOf(ref), idOf(ref)]
    switch (kind) {
      case 'spec': {
        const s = details.specs.get(id)
        if (!s) return null
        const total = s.total - s.canceled
        return { ref, kind, key: null, title: s.title, state: specFinished(s.workflow, s.statuses.map((status) => ({ status }))) ? 'finished' : 'open', fact: total > 0 ? { code: 'items', total, done: s.done } : null, place: { spec: s.slug } }
      }
      case 'feature':
      case 'design':
      case 'page': {
        const d = details.documents.get(id) ?? details.texts.get(id)
        if (!d) return null
        return { ref, kind, key: null, title: d.title, state: d.isRetired ? 'retired' : d.isEmpty ? 'empty' : d.isApproved ? 'approved' : 'open', fact: null, place: { ...pageOf(id, d), ...(d.specTitle ? { page: d.specTitle } : {}) } }
      }
      case 'requirement':
      case 'criterion': {
        const { documentId, anchor } = placeOf(ref)
        const d = details.texts.get(documentId)
        if (!d) return null
        const text = texts.of(documentId)?.find((a) => a.id === anchor || writtenAnchorId(a.id).id === anchor)?.text ?? ''
        const { state, tests, drafts } = placeProof(walk, texts, documentId, anchor)
        return { ref, kind, key: anchor, title: cut(text, TITLE_CHARS), state, fact: tests.total + drafts > 0 ? { code: 'tests', ...tests, ...(drafts > 0 ? { drafts } : {}) } : null, place: { ...pageOf(documentId, d), anchor, page: d.specTitle ?? d.title } }
      }
      case 'knowledge': {
        const file = walk.files.get(id)
        if (!file) return null
        const rows = rowsTo.get(ref) ?? []
        const headings = new Set(rows.flatMap((r) => field(r.x, 'heading') ?? []))
        const seconds = new Set(rows.flatMap((r) => walk.details.spoken.get(passageOf(r) ?? '')?.second ?? []))
        const fact: ConnectionFact | null = seconds.size === 1 ? { code: 'minute', second: [...seconds][0]! } : headings.size === 1 ? { code: 'heading', text: cut([...headings][0]!, 300) } : null
        // SOU-5: it may be the reason of a rule, and no source of anything here
        const fit = Math.max(0, ...rows.map((r) => (typeof r.x?.fit === 'number' ? r.x.fit : 0)))
        const isCompared = rows.length > 0 && rows.every((r) => typeof r.x?.fit === 'number')
        return { ref, kind, key: null, title: cut(file.name, TITLE_CHARS), state: walk.details.withdrawn.has(id) ? 'withdrawn' : 'here', fact: isCompared ? { code: 'fits', fit } : fact, place: {} }
      }
      case 'work_item': {
        const i = details.items.get(id)
        return i ? { ref, kind, key: `${project.key}-${i.number}`, title: i.title, state: i.status, fact: i.fromPast ? { code: 'from_past' } : i.statusName ? { code: 'status', name: cut(i.statusName, 40) } : null, place: {} } : null
      }
      case 'theme': {
        const h = details.themes.get(id)
        return h ? { ref, kind, key: `THM-${h.number}`, title: h.title, state: h.status, fact: h.people > 0 ? { code: 'people', count: h.people } : null, place: {} } : null
      }
      case 'feedback': {
        const f = details.feedback.get(id)
        return f ? { ref, kind, key: `FB-${f.number}`, title: f.title, state: f.status, fact: null, place: {} } : null
      }
      case 'test': {
        const t = details.tests.get(id)
        if (!t) return null
        const links = [...(rowsTo.get(ref) ?? []), ...(ref === walk.start ? walk.rows.filter((r) => r.f === ref) : [])]
        const sameWords = links.every((r) => r.x?.fits !== false && (field(r.x, 'spec') === null || hasSameWords(texts, field(r.x, 'spec')!, field(r.x, 'criterion')!, field(r.x, 'key'))))
        return { ref, kind, key: `TC-${t.number}`, title: t.title, state: t.status === 'draft' ? 'draft' : testProof(t.last, sameWords), fact: resultFact(t.last), place: {} }
      }
      case 'pull_request': {
        const x = (rowsTo.get(ref) ?? walk.rows.filter((r) => r.f === ref)).find((r) => r.x?.url)?.x
        const [, repository, number] = /^[a-z_]+\/(.+)#(\d+)$/.exec(id)!
        return { ref, kind, key: `#${number}`, title: cut(field(x ?? null, 'title') ?? '', TITLE_CHARS), state: field(x ?? null, 'state'), fact: null, place: { ...(field(x ?? null, 'url') ? { url: field(x ?? null, 'url')! } : {}), repository: field(x ?? null, 'repo') ?? repository! } }
      }
      case 'code':
        return codeNode(ref, (rowsTo.get(ref) ?? []).flatMap((r) => (r.x ? [r.x] : [])))
      case 'source': {
        const [r] = rowsTo.get(ref) ?? []
        return r?.x ? sourceNode(walk, ref, r.x, r.q) : null
      }
    }
  }

  const things = new Map<string, Thing>()
  const edges = new Map<string, ConnectionEdge>()
  const put = (id: string, step: number, hidden: ConnectionKind | null): Thing | null => {
    const known = things.get(id)
    if (known) {
      known.step = Math.min(known.step, step)
      return known
    }
    const node = hidden ? null : nodeOf(id)
    if (!hidden && !node) return null
    const thing: Thing = { id, step, kind: hidden ?? node!.kind, node }
    things.set(id, thing)
    return thing
  }
  const start = put(walk.start, 0, null)
  // it was there when the walk began: somebody deleted it meanwhile, unless a part of the answer could not be read
  if (!start && walk.missing.size === 0) throw new ApiError('not_found')
  if (!start) throw new Error('connections: the thing asked about could not be read')

  /** The passages of one file that is gone name one thing, as they did while it was there. */
  const goneFiles = new Map<string, string>()
  for (const [i, r] of walk.rows.entries()) {
    const step = walk.found.get(r.t)!
    const isPlace = (ref: string) => kindOf(ref) === 'requirement' || kindOf(ref) === 'criterion'
    let [f, t, place] = [r.f, r.t, r.p]
    // what was found from a place that is gone belongs to its page, which was found from the same thing
    if (isPlace(f) && f !== walk.start && isGone(f)) f = pageRef(placeOf(f).documentId)
    if (isPlace(t)) {
      const gone = isGone(t)
      if (gone) [t, place] = [pageRef(placeOf(t).documentId), gone]
    }
    if (f === t || !things.has(f)) {
      if (!things.has(f) && !put(f, walk.found.get(r.f)!, null)) continue
      if (f === t) continue
    }
    let hidden: ConnectionKind | null = null
    if (t.startsWith('closed:')) hidden = r.m === 'contradicts' ? 'spec' : 'page'
    else if (field(r.x, 'kind') && field(r.x, 'id') && !opens(r.x!)) hidden = kindOf(t) === 'knowledge' || field(r.x, 'kind') === 'knowledge' ? 'knowledge' : 'source'
    else if (kindOf(t) === 'knowledge' && !walk.files.has(idOf(t))) {
      // not known whether they may: the part is missing
      if (walk.missing.has('sources') || walk.gone.has(idOf(t))) continue
      hidden = 'knowledge'
    } else if (walk.isGuest && r.x?.evidence === true) hidden = 'code'
    if (!hidden && kindOf(t) === 'source' && field(r.x, 'kind') === 'knowledge') {
      const file = JSON.stringify([field(r.x, 'label'), field(r.x, 'fileId'), field(r.x, 'missingFileId'), r.x?.passageRemoved === true, r.x?.fit ?? null])
      t = goneFiles.get(file) ?? t
      goneFiles.set(file, t)
    }
    const thing = put(hidden ? `closed:${field(r.x, 'id') ?? `${t}|${f}|${i}`}` : t, step, hidden)
    if (!thing) continue
    const edge: ConnectionEdge = edgeOf({ f, t: thing.id, m: r.m, d: r.d })
    const key = JSON.stringify([edge.from, edge.to, edge.meaning])
    const known = edges.get(key) ?? edge
    edges.set(key, known)
    if (place !== null && !known.places?.includes(place) && (known.places?.length ?? 0) < CONNECTION_PLACES_MAX) known.places = [...(known.places ?? []), cut(place, 200)]
    if (r.q === null || hidden) continue
    known.quote ??= cut(r.q, 1000)
    const passage = passageOf(r)
    if (passage !== null && !known.words?.some((w) => w.passage === passage) && (known.words?.length ?? 0) < CONNECTION_PLACES_MAX) known.words = [...(known.words ?? []), wordsOf(walk, passage, r.q)]
  }

  // the work on a design that was found beside it: both belong to the same spec
  const designs = new Map([...things.values()].flatMap((x) => (x.node?.place.documentKind === 'design' && details.documents.get(idOf(x.id))?.specId ? [[details.documents.get(idOf(x.id))!.specId!, x.id] as const] : [])))
  for (const x of things.values()) {
    const design = x.node?.kind === 'work_item' ? designs.get(details.items.get(idOf(x.id))?.specId ?? '') : undefined
    if (design === undefined) continue
    const key = JSON.stringify([design, x.id, 'built_by'])
    if (!edges.has(key)) edges.set(key, { from: design, to: x.id, meaning: 'built_by' })
  }
  for (const e of edges.values()) {
    e.places?.sort(compareAnchorIds)
    e.words?.sort((a, b) => (a.second ?? 0) - (b.second ?? 0))
    if (e.words) e.quote = e.words[0]!.quote
  }
  return { things: new Map([...things].sort(([, a], [, b]) => compareThings(a, b))), edges: [...edges.values()] }
}

const numberOf = (key: string | null) => Number(/(\d+)$/.exec(key ?? '')?.[1] ?? 0)
/** The nearest first, then by kind in the order of the work, then as a list of that kind reads. */
function compareThings(a: Thing, b: Thing): number {
  if (a.step !== b.step) return a.step - b.step
  if (a.kind !== b.kind) return CONNECTION_KINDS.indexOf(a.kind) - CONNECTION_KINDS.indexOf(b.kind)
  if (!a.node || !b.node) return a.node ? -1 : b.node ? 1 : a.id < b.id ? -1 : 1
  const past = (x: Thing) => (x.node?.fact?.code === 'from_past' ? 1 : 0)
  if (past(a) !== past(b)) return past(a) - past(b)
  if (a.node.place.anchor && b.node.place.anchor && a.node.place.documentId === b.node.place.documentId) return compareAnchorIds(a.node.place.anchor, b.node.place.anchor)
  return numberOf(a.node.key) - numberOf(b.node.key) || compareNames(a.node.title, b.node.title) || (a.id < b.id ? -1 : 1)
}

/** How many of each kind are shown when there are more than `max`: the kinds with many give up first, and each the same. */
export function sharesOf(counts: ReadonlyMap<ConnectionKind, number>, max: number): Map<ConnectionKind, number> {
  const shares = new Map<ConnectionKind, number>()
  let [left, kinds] = [max, [...counts].sort((a, b) => a[1] - b[1])]
  while (kinds.length > 0) {
    const [[kind, count], ...rest] = kinds as [[ConnectionKind, number], ...Array<[ConnectionKind, number]>]
    const share = Math.min(count, Math.floor(left / kinds.length))
    shares.set(kind, share)
    left -= share
    kinds = rest
  }
  return shares
}

/** The groups of an answer: how many there are of each kind and in which state, whatever is shown. */
function groupsOf(things: Iterable<Thing>, shown: ReadonlySet<string>, start: string): ConnectionGroup[] {
  const groups = new Map<ConnectionKind, ConnectionGroup>()
  for (const x of things) {
    if (x.id === start) continue
    let g = groups.get(x.kind)
    if (!g) groups.set(x.kind, (g = { kind: x.kind, count: 0, shown: 0, states: {} }))
    g.count++
    if (shown.has(x.id)) g.shown++
    if (x.node?.state) g.states[x.node.state] = (g.states[x.node.state] ?? 0) + 1
  }
  return [...groups.values()].sort((a, b) => CONNECTION_KINDS.indexOf(a.kind) - CONNECTION_KINDS.indexOf(b.kind))
}

export function answerOf(walk: Walk, q: { group?: ConnectionKind | undefined; offset?: number | undefined }, max = CONNECTIONS_MAX_NODES): Connections {
  const { things, edges } = thingsOf(walk)
  /** The things nearer to the start that lead to one. */
  const nearer = new Map<string, string[]>()
  for (const e of edges) {
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]] as const) if (things.get(b)!.step < things.get(a)!.step) nearer.set(a, [...(nearer.get(a) ?? []), b])
  }
  const shown = new Set([walk.start])
  /** Those of the page itself, without the things in between that lead to them. */
  let listed = shown
  if (q.group === undefined) {
    const counts = new Map<ConnectionKind, number>()
    for (const x of things.values()) if (x.id !== walk.start) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1)
    const shares = things.size - 1 <= max ? counts : sharesOf(counts, max)
    for (const x of things.values()) {
      const left = shares.get(x.kind) ?? 0
      // one whose way to the start was cut would stand alone
      if (shown.has(x.id) || left === 0 || !(nearer.get(x.id) ?? []).some((n) => shown.has(n))) continue
      shares.set(x.kind, left - 1)
      shown.add(x.id)
    }
  } else {
    listed = new Set()
    for (const x of [...things.values()].filter((t) => t.kind === q.group && t.id !== walk.start).slice(q.offset ?? 0)) {
      const between = (nearer.get(x.id) ?? []).some((n) => shown.has(n)) ? [] : (nearer.get(x.id) ?? []).slice(0, 1)
      const more = [x.id, ...between].filter((id) => !shown.has(id))
      if (shown.size - 1 + more.length > max) break
      for (const id of more) shown.add(id)
      listed.add(x.id)
    }
  }

  // a hidden thing is only a number
  const names = new Map<string, string>()
  const nodes: ConnectionNode[] = []
  for (const x of things.values()) {
    if (x.node === null) names.set(x.id, `hidden:${names.size + 1}`)
    if (shown.has(x.id)) nodes.push(x.node ?? { ref: names.get(x.id)!, kind: x.kind, hidden: true })
  }
  const nameOf = (id: string) => names.get(id) ?? id
  return {
    of: walk.start,
    nodes,
    edges: edges.filter((e) => shown.has(e.from) && shown.has(e.to)).map((e) => ({ ...e, from: nameOf(e.from), to: nameOf(e.to) })),
    groups: groupsOf(things.values(), listed, walk.start),
    missing: CONNECTION_PARTS.filter((p) => walk.missing.has(p)),
    closed: CONNECTION_PARTS.filter((p) => walk.closed.has(p)),
  }
}
