/**
 * MAP-1: the boxes, arrows, decisions and marks of a project's system, made from what its design documents say. Pure: read.ts
 * reads the rows, and `levelOf` cuts one picture out of the whole.
 *
 * **Which level a design is on** (docs/specs/design-documents.md#the-map-of-the-system):
 *
 * | In the documents | On the map |
 * | --- | --- |
 * | a document of the scope Overview | the text of the system |
 * | a document of the scope Service | a part that runs: a service, or the `kind` its own block says |
 * | a document of the scope Module | a piece |
 * | a `component` block with a `kind` | a part of that kind; with `part_of` too, a piece inside that part |
 * | a `component` block without one, or of the kind `piece` | a piece of the document's part; in an overview without one, a service |
 * | an `integration` sheet | a system of others |
 * | a document of the scope Service "Cardway integration" that has one sheet and nothing else | that system, called Cardway |
 * | a row of an overview's Services table, a name in `depends_on` that nobody describes | a box that is not written yet |
 *
 * Two things with one name are one box, whatever signs and capitals it is written with: `CheckoutService` in the overview is
 * the document "Checkout service". The document's title is its name on the map.
 *
 * **Which part a piece is in:** the one its block names (`part_of`), else the document it is written in, else the only part
 * whose document links to it or is linked by it, else the part whose code it lies in, else the only part that uses it. A
 * piece that several parts use belongs to none: it is shared.
 */
import type { ComponentPartKind, DesignBlockDetails, DesignMap, DesignMapArrow, DesignMapBox, DesignMapDocument, DesignMapKind, DesignMapState, DesignMark, DesignMarkQuestion, DesignScopeName } from '@nexgile/platform-client'
import { DESIGN_MAP_LIMITS } from '@nexgile/platform-client'
import { filePage, type HostedRepository } from '../repo-sync/host-pages.ts'
import { shortened, type DesignFacts } from './facts.ts'
import { isMainframeSource } from './from-code/mainframe-files.ts'
import { knownOf, type KnownOfMap } from './known.ts'
import { placesOf } from './places.ts'

export interface MapDocument {
  id: string
  title: string
  /** Null for the design of a spec. */
  scope: DesignScopeName | null
  name: string | null
  spec: string | null
  /** The title of the spec of a feature's design. */
  feature: string | null
  createdAt: Date
  facts: DesignFacts
  /** A decision's status and day. */
  status: string | null
  date: string | null
  /** The repository its paths are in. */
  repository: string | null
}

export interface MapBlock {
  documentId: string
  name: string
  position: number
  details: Extract<DesignBlockDetails, { kind: 'component' | 'integration' }>
}

export interface MapLink {
  documentId: string
  href: string
  targetDocumentId: string | null
  /** The component a `#Name` mention names. */
  component: string | null
  /** A link into code: its repository and path, and what the last look found. */
  code: { repository: string | null; path: string; status: 'ok' | 'missing' | 'unchecked'; checkedAt: Date | null } | null
}

export interface MapPoint {
  pointId: string
  number: number
  title: string
  why: string | null
  verdict: 'keep' | null
  by: string | null
  at: Date
  until: string | null
  question: DesignMarkQuestion | null
  difference: number | null
  places: readonly PointPlace[]
  /** The design documents that somebody named with it: where a passage of one was marked. */
  documents: readonly string[]
}

export interface PointPlace {
  /** The repository's id; null once the project is no longer connected to it. */
  repositoryId: string | null
  /** Its name, or its place holder (`HIDDEN_REPOSITORY`). */
  repository: string
  path: string
  lineFrom: number | null
  lineTo: number | null
  isGone: boolean
}

export interface MapInput {
  /** The project's live designs, the oldest first. */
  documents: readonly MapDocument[]
  blocks: readonly MapBlock[]
  links: readonly MapLink[]
  points: readonly MapPoint[]
  /** Where the code of the project's repositories is opened, by their names in small letters. */
  hosts?: ReadonlyMap<string, CodeHost>
}

export interface CodeHost extends HostedRepository {
  /** The default branch. */
  branch: string | null
}

export interface Place {
  repository: string | null
  path: string
}

export interface MapBox {
  id: string
  kind: DesignMapKind
  /** Somebody wrote the kind down; else it is what the document's scope or the words say. */
  isKindSaid: boolean
  level: 'part' | 'piece'
  name: string
  line: string | null
  parent: string | null
  since: string
  /** The document that is about it; null when it only stands in others. */
  own: MapDocument | null
  documents: MapDocument[]
  component: string | null
  /** The document its component block, or the sheet of a system of others, is written in, which of the two it is, and what it says. */
  blockIn: string | null
  blockKind: 'component' | 'integration' | null
  block: MapBlock['details'] | null
  isWritten: boolean
  /** Every place that its block or its page names, those of its block first. */
  code: Place[]
  /** Those of them that are its own (`ownCode`): a page also cites the code of the parts around it. */
  home: Place[]
  /** What the links of its own document into the code say; known.ts adds the rest, and what its pieces have. */
  state: Extract<DesignMapState, 'differs' | 'matches' | 'not_checked' | 'not_written'>
  /** The places of these links that are not there, each once. */
  missing: Place[]
  checkedAt: Date | null
  usedBy: number
}

export interface SystemMap {
  boxes: MapBox[]
  arrows: DesignMapArrow[]
  input: MapInput
  truncated: boolean
}

/** What two names are compared by: letters and digits alone, so that `CheckoutService` is "Checkout service". */
export function nameKey(name: string): string {
  const key = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
  return key === '' ? name.trim().toLowerCase() : key
}

/** "Dellbrook Nursery integration", "Integration with Dellbrook Nursery": the page of a sheet is called after the system that it is about. */
const SHEET_TITLE_RE = /^(?:integration\s+(?:(?:of|with|to|for)\s+)?(?<behind>\S.*)|(?<before>.*\S)[\s-]+integration)$/i
/** The system of others that a document is about; null: its title names something of our own. */
const systemOfTitle = (title: string): string | null => {
  const at = SHEET_TITLE_RE.exec(title.trim())?.groups
  return at?.['behind'] ?? at?.['before'] ?? null
}

/** A name in `depends_on` longer than this is a sentence, and no box. */
const NAME_CHARS = 60

const STORE_WORDS = /\b(?:data ?base|db|postgres(?:ql)?|mysql|mariadb|oracle|sql server|mongo(?:db)?|redis|valkey|kafka|rabbitmq|queue|bucket|s3|storage|store|cache|datenbank|warteschlange|base de données|file d'attente|topic|elasticsearch|opensearch|sqlite)\b|(?:db|database|store|queue|cache|bucket)$/i
const JOB_WORDS = /\b(?:job|jobs|worker|cron|scheduler|batch|nightly)\b|(?:job|worker)$/i
const APPLICATION_WORDS = /\b(?:web ?app|web ?shop|web ?site|portal|front ?end|mobile app|ios app|android app|desktop app|react|vue|angular|svelte|next\.?js)\b/i

/** What a part is by its words, when nobody said it. */
export function kindOfWords(...words: ReadonlyArray<string | null>): ComponentPartKind {
  // `OrdersDb` is two words
  const text = words.filter((w) => w !== null).map((w) => w.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).join(' ')
  return STORE_WORDS.test(text) ? 'store' : JOB_WORDS.test(text) ? 'job' : APPLICATION_WORDS.test(text) ? 'application' : 'service'
}

export const documentJson = (d: MapDocument): DesignMapDocument => ({ id: d.id, title: d.title, scope: d.scope, name: d.scope === null ? null : d.name, spec: d.spec })
/** Stands with its id for the name of a repository that the reader may not know: places in it are compared, and the name is not answered. No name begins so. */
export const HIDDEN_REPOSITORY = '#'
const shownRepository = (name: string | null): string | null => (name?.startsWith(HIDDEN_REPOSITORY) ? null : name)

const placeKey = (p: Place): string => `${p.repository?.toLowerCase() ?? ''}//${p.path}`
export const eachOnce = (places: readonly Place[]): Place[] => [...new Map(places.map((p) => [placeKey(p), p] as const).toReversed()).values()].toReversed()
/** Whether `path` is the place itself or lies below it. */
const lies = (p: Place, below: Place): boolean => (p.repository?.toLowerCase() ?? null) === (below.repository?.toLowerCase() ?? null) && (below.path === '' || p.path === below.path || p.path.startsWith(`${below.path}/`))

/** A path whose last word has an ending, or that is a member of a library on a mainframe; else it is a folder. */
const isFile = (path: string): boolean => /[^/]\.[^./]+$/.test(path) || isMainframeSource(path)
/** Where a place is opened on its host, on the default branch; an import shows files, and its folders are opened at its list. */
function placeUrl(hosts: MapInput['hosts'], at: Place, line: number | null = null): string | null {
  const host = at.repository === null ? undefined : hosts?.get(at.repository.toLowerCase())
  if (!host) return null
  if (at.path === '' || (host.provider === 'import' && !isFile(at.path))) return host.htmlUrl !== null && /^https?:\/\//.test(host.htmlUrl) ? host.htmlUrl : null
  return filePage(host, { path: at.path, commit: null, branch: host.branch, ...(line === null ? {} : { from: line }) })
}

/** A place as a block writes it: `services/checkout`, or `owner/name//services/checkout`. */
export function placeOfText(text: string, repository: string | null): Place {
  const at = text.indexOf('//')
  const path = (at >= 0 ? text.slice(at + 2) : text).replace(/^\.?\/+/, '').replace(/\/+$|\/\*+$/g, '')
  return { repository: at > 0 ? text.slice(0, at) : repository, path: path === '.' ? '' : path }
}

export function buildMap(input: MapInput): SystemMap {
  const documents = new Map(input.documents.map((d) => [d.id, d]))
  const boxes: MapBox[] = []
  const byId = new Map<string, MapBox>()
  const byName = new Map<string, MapBox>()
  const byDocument = new Map<string, MapBox>()
  const uses: Array<{ from: MapBox; to: { name?: string; box?: MapBox }; word: string | null }> = []
  const parentNames = new Map<MapBox, string>()

  const add = (b: Omit<MapBox, 'parent' | 'state' | 'missing' | 'checkedAt' | 'usedBy' | 'code' | 'home' | 'blockKind' | 'block'>, ...names: Array<string | null>): MapBox => {
    const box: MapBox = { ...b, code: [], home: [], blockKind: null, block: null, parent: null, state: 'not_written', missing: [], checkedAt: null, usedBy: 0 }
    boxes.push(box)
    byId.set(box.id, box)
    for (const name of [b.name, ...names]) {
      const key = name === null ? '' : nameKey(name)
      if (key !== '' && !byName.has(key)) byName.set(key, box)
    }
    return box
  }
  /** A box nobody has a document for: its id is its name. */
  const named = (name: string, more: Partial<Pick<MapBox, 'line' | 'documents' | 'since' | 'component' | 'blockIn' | 'isWritten' | 'isKindSaid'>> & { kind: DesignMapKind; level: MapBox['level'] }): MapBox =>
    add({ id: `name:${nameKey(name)}`, own: null, line: null, documents: [], since: '~', component: null, blockIn: null, isWritten: false, isKindSaid: false, name, ...more }, null)
  const since = (d: MapDocument, position = 0): string => `${d.createdAt.toISOString()} ${String(position).padStart(6, '0')}`

  const blocksOf = Map.groupBy(input.blocks, (b) => b.documentId)
  /** Of the page of a sheet, as a long run writes it: the name of the system. Such a page is about nothing that we run. */
  const sheetPage = (d: MapDocument): string | null => {
    const blocks = blocksOf.get(d.id) ?? []
    return d.scope === 'service' && blocks.length === 1 && blocks[0]!.details.kind === 'integration' ? systemOfTitle(d.title) : null
  }

  // the documents that are about one part or piece
  for (const d of input.documents) {
    if (d.scope !== 'service' && d.scope !== 'module') continue
    const part = d.scope === 'service'
    const system = sheetPage(d)
    byDocument.set(
      d.id,
      add({ id: d.id, kind: part ? 'service' : 'piece', isKindSaid: false, level: part ? 'part' : 'piece', name: system ?? d.title, line: d.facts.line, since: since(d), own: d, documents: [d], component: null, blockIn: null, isWritten: true }, d.name, ...(system === null ? [] : [d.title])),
    )
  }

  // the blocks: one is the document's own, the others are what it is made of, or stands with
  for (const [documentId, blocks] of blocksOf) {
    const d = documents.get(documentId)
    if (!d) continue
    const mine = byDocument.get(documentId)
    const isMine = (b: MapBlock) => mine !== undefined && [b.name, b.details.kind === 'component' ? (b.details.title ?? null) : null].some((n) => n !== null && [d.title, d.name].some((t) => t !== null && nameKey(t) === nameKey(n)))
    const ordered = [...blocks].sort((a, b) => a.position - b.position)
    const saysKind = ordered.filter((b) => b.details.kind === 'component' && b.details.part !== undefined && b.details.part !== 'piece' && b.details.partOf === undefined)
    const own = ordered.find(isMine) ?? (sheetPage(d) === null ? undefined : ordered[0]) ?? (d.scope === 'service' && saysKind.length === 1 && saysKind[0]!.details.kind === 'component' && saysKind[0]!.details.part !== 'store' && saysKind[0]!.details.part !== 'outside' && saysKind[0]!.details.part !== 'person' ? saysKind[0] : undefined)
    for (const b of ordered) {
      const at = b.details
      const title = at.kind === 'component' ? (at.title ?? b.name) : b.name
      const line = at.kind === 'component' ? at.responsibility : at.purpose
      const said: DesignMapKind | null = at.kind === 'integration' ? 'outside' : (at.part ?? null)
      let box = b === own ? mine! : (byName.get(nameKey(title)) ?? byName.get(nameKey(b.name)))
      // a second block about a box that is there says more of it; the first word stands
      if (!box) {
        const isPart = at.kind === 'integration' || (at.partOf === undefined && said !== 'piece' && (said !== null || d.scope === 'overview'))
        box = named(title, { kind: said ?? (isPart ? kindOfWords(title) : 'piece'), isKindSaid: said !== null, level: isPart ? 'part' : 'piece', since: since(d, b.position), isWritten: true })
      } else if (said !== null && !box.isKindSaid && (said !== 'piece' || box.own?.scope !== 'service')) {
        // a document of the scope Service is a part, whatever a block says
        box.kind = said
        box.isKindSaid = true
        if (said === 'piece') box.level = 'piece'
        else if (at.kind === 'component' && at.partOf === undefined) box.level = 'part'
      }
      if (!byName.has(nameKey(b.name))) byName.set(nameKey(b.name), box)
      if (line !== null && (box.own === null || b === own) && (box.blockIn === null || box.line === null)) box.line = line
      if (box.component === null) {
        box.component = b.name
        box.blockIn = d.id
        box.blockKind = at.kind
        box.block = at
      }
      box.isWritten = true
      if (!box.documents.includes(d)) box.documents.push(d)
      if (at.kind !== 'component') continue
      if (at.partOf !== undefined && !parentNames.has(box)) {
        parentNames.set(box, at.partOf)
        if (box.own?.scope !== 'service') box.level = 'piece'
      }
      for (const path of at.code ?? []) box.home.push(placeOfText(path, d.repository))
      const words = new Map((at.dependsFor ?? []).map((w) => [w.on, w.word]))
      for (const on of at.dependsOn) uses.push({ from: box, to: { name: on }, word: words.get(on) ?? null })
    }
  }

  // the parts that an overview names in its table
  const links = Map.groupBy(input.links, (l) => l.documentId)
  const linked = (d: MapDocument, href: string | null): MapBox | undefined => {
    const link = href === null ? undefined : links.get(d.id)?.find((l) => l.href === href)
    return (link?.targetDocumentId ? byDocument.get(link.targetDocumentId) : undefined) ?? (link?.component ? byName.get(nameKey(link.component)) : undefined)
  }
  for (const d of input.documents) {
    if (d.scope !== 'overview') continue
    for (const [i, row] of d.facts.parts.entries()) {
      const box = linked(d, row.href) ?? byName.get(nameKey(row.name))
      if (!box) named(row.name, { kind: kindOfWords(row.name, row.technology), level: 'part', line: row.line ?? row.technology, documents: [d], since: since(d, 1000 + i) })
      else if (box.line === null) box.line = row.line
    }
  }

  // what each document's text says of others
  for (const d of input.documents) {
    const from = byDocument.get(d.id)
    if (!from) continue
    for (const r of d.facts.relations) {
      const other = linked(d, r.href)
      if (!other) continue
      uses.push(r.way === 'uses' ? { from, to: { box: other }, word: r.word } : { from: other, to: { box: from }, word: r.word })
    }
  }

  // the arrows; a name that nobody describes is a box that is not written yet
  const arrows = new Map<string, { from: MapBox; to: MapBox; word: string | null }>()
  for (const u of uses) {
    let to = u.to.box ?? byName.get(nameKey(u.to.name!))
    if (!to) {
      const name = u.to.name!.replace(/^#/, '').trim()
      if (name === '' || [...name].length > NAME_CHARS || name.includes('\n')) continue
      const kind = kindOfWords(name)
      to = byName.get(nameKey(name)) ?? named(name, { ...(kind === 'store' || u.from.level === 'part' ? { kind, level: 'part' as const } : { kind: 'piece' as const, level: 'piece' as const }), since: `${u.from.since} ${nameKey(name)}` })
    }
    if (to === u.from) continue
    const key = `${u.from.id}\n${to.id}`
    const known = arrows.get(key)
    if (!known) arrows.set(key, { from: u.from, to, word: u.word })
    else known.word ??= u.word
  }

  // the places in the code: those that a block says, and of a document those its links name
  for (const box of boxes) box.code.push(...box.home)
  for (const l of input.links) {
    const box = byDocument.get(l.documentId)
    if (!box || l.code === null) continue
    box.code.push({ repository: l.code.repository, path: l.code.path })
    if (l.code.status === 'missing') box.missing.push({ repository: l.code.repository, path: l.code.path })
    if (l.code.checkedAt !== null && (box.checkedAt === null || l.code.checkedAt < box.checkedAt)) box.checkedAt = l.code.checkedAt
  }
  const looked = Map.groupBy(input.links.filter((l) => l.code !== null && byDocument.has(l.documentId)), (l) => byDocument.get(l.documentId)!.id)
  for (const box of boxes) {
    box.code = eachOnce(box.code)
    box.missing = eachOnce(box.missing)
    const places = looked.get(box.id) ?? []
    if (box.isWritten) box.state = box.missing.length > 0 ? 'differs' : places.length > 0 && places.every((l) => l.code!.status === 'ok') ? 'matches' : 'not_checked'
    if (box.state === 'not_checked' || box.state === 'not_written') box.checkedAt = null
  }

  const own = ownCode(boxes)
  const parts = boxes.filter((b) => b.level === 'part')
  for (const box of parts) box.home = own(box)
  homes({ boxes, byId, byName, byDocument, documents, links: input.links, parentNames, arrows: [...arrows.values()], blocks: input.blocks })
  // which code is a piece's own depends on the part that it is in
  for (const box of boxes) if (box.level === 'piece') box.home = own(box, byId)

  const users = new Map<string, Set<string>>()
  for (const { from, to } of arrows.values()) users.set(to.id, (users.get(to.id) ?? new Set()).add(from.id))
  for (const box of boxes) box.usedBy = users.get(box.id)?.size ?? 0

  boxes.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.id < b.id ? -1 : 1))
  const kept = boxes.slice(0, DESIGN_MAP_LIMITS.boxes)
  const ids = new Set(kept.map((b) => b.id))
  for (const b of kept) if (b.parent !== null && !ids.has(b.parent)) b.parent = null
  const all = [...arrows.values()].filter((a) => ids.has(a.from.id) && ids.has(a.to.id)).map((a) => ({ from: a.from.id, to: a.to.id, word: a.word }))
  all.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1))
  return { boxes: kept, arrows: all, input, truncated: boxes.length > kept.length }
}

/**
 * Which code of a box is its own, for the page of a part also links the code around it: what it calls, what calls it, and what all of them share. The places
 * that its block says are its own, and then no others. A box of which no block says a place has what its page links, except
 *
 * - a file that lies in a place which the block of another box says, and a folder that is such a place. The part that a piece is in is no other box to it,
 *   and of a piece that is in none, no part is.
 * - where it links folders: a file outside of them in a folder that another such box links. One in a folder of its own is there with the folder.
 */
function ownCode(boxes: readonly MapBox[]): (box: MapBox, byId?: ReadonlyMap<string, MapBox>) => Place[] {
  const said = placesBy(boxes, (b) => b.home)
  const isSaid = new Set(boxes.filter((b) => b.home.length > 0))
  const foldersOf = (b: MapBox) => (isSaid.has(b) ? [] : b.code.filter((p) => p.path !== '' && !isFile(p.path)))
  const linked = placesBy(boxes, foldersOf)
  return (box, byId) => {
    if (isSaid.has(box)) return eachOnce(box.home)
    const around = new Set([box])
    for (let at = box.parent; at !== null && byId; ) {
      const next = byId.get(at)!
      if (around.has(next)) break
      around.add(next)
      at = next.parent
    }
    const isOther = (b: MapBox) => !around.has(b) && !(box.level === 'piece' && box.parent === null && b.level === 'part')
    const isSaidOfOther = (p: Place) => said(p).some((there) => there.some((b) => isOther(b) && (isFile(p.path) || b.home.some((at) => placeKey(at) === placeKey(p)))))
    const free = box.code.filter((p) => !isSaidOfOther(p))
    const folders = free.filter((p) => p.path !== '' && !isFile(p.path))
    if (folders.length === 0) return free
    return free.filter((p) => !isFile(p.path) || !(folders.some((f) => lies(p, f)) || linked(p).some((there) => there.some(isOther))))
  }
}

/** Finds the part each piece is in (see the file comment). */
function homes(m: {
  boxes: MapBox[]
  byId: Map<string, MapBox>
  byName: Map<string, MapBox>
  byDocument: Map<string, MapBox>
  documents: Map<string, MapDocument>
  links: readonly MapLink[]
  blocks: readonly MapBlock[]
  parentNames: Map<MapBox, string>
  arrows: ReadonlyArray<{ from: MapBox; to: MapBox }>
}): void {
  const { boxes, byName, byDocument } = m
  // what is written of a part that no document describes makes a box of it
  for (const [box, name] of [...m.parentNames]) {
    if (box.level !== 'piece') continue
    const key = nameKey(name)
    let at = byName.get(key)
    if (at === box) continue
    if (!at) {
      at = { id: `name:${key}`, kind: kindOfWords(name), isKindSaid: false, level: 'part', name, line: null, parent: null, since: `${box.since} ${key}`, own: null, documents: [], component: null, blockIn: null, blockKind: null, block: null, isWritten: false, code: [], home: [], state: 'not_written', missing: [], checkedAt: null, usedBy: 0 }
      boxes.push(at)
      m.byId.set(at.id, at)
      byName.set(key, at)
    }
    // `part_of` another piece: both are in the same part
    const seen = new Set([box])
    while (at && at.level === 'piece' && !seen.has(at)) {
      seen.add(at)
      const next: MapBox | undefined = at.parent !== null ? m.byId.get(at.parent) : m.parentNames.has(at) ? byName.get(nameKey(m.parentNames.get(at)!)) : undefined
      at = next
    }
    if (at?.level === 'part') box.parent = at.id
  }
  /** Those whose `part_of` ends at a piece that finds its part below. */
  const follow = () => {
    for (const [box, name] of m.parentNames) {
      const at = byName.get(nameKey(name))
      if (box.level === 'piece' && box.parent === null && at !== undefined && at !== box && at.parent !== null) box.parent = at.parent
    }
  }
  const pieces = boxes.filter((b) => b.level === 'piece')
  const partOfDocument = (id: string): MapBox | null => {
    const at = byDocument.get(id)
    return at === undefined ? null : at.level === 'part' ? at : at.parent !== null ? m.byId.get(at.parent)! : null
  }
  const between = new Map<MapBox, Set<MapBox>>()
  for (const l of m.links) {
    const from = byDocument.get(l.documentId)
    const to = l.targetDocumentId ? byDocument.get(l.targetDocumentId) : undefined
    if (!from || !to || from.level === to.level) continue
    const [piece, part] = from.level === 'piece' ? [from, to] : [to, from]
    between.set(piece, (between.get(piece) ?? new Set()).add(part))
  }
  const withCode = boxes.filter((b) => b.level === 'part' && b.home.length > 0)
  // the modules first: the blocks in their documents are where they are
  for (const box of [...pieces.filter((b) => b.own !== null), ...pieces.filter((b) => b.own === null)]) {
    if (box.parent !== null || m.parentNames.has(box)) continue
    const written = box.own === null && box.blockIn !== null ? partOfDocument(box.blockIn) : null
    const tied = between.get(box)
    if (written) box.parent = written.id
    else if (tied?.size === 1) box.parent = [...tied][0]!.id
    else if (tied === undefined && box.code.length > 0) {
      const its = box.home.length > 0 ? box.home : box.code
      const holds = withCode.filter((part) => its.every((p) => part.home.some((at) => at.path !== '' && lies(p, at))))
      if (holds.length === 1) box.parent = holds[0]!.id
    }
  }
  follow()
  // what only one part uses is a piece of it; a piece that found its part may be the only user of another
  const usersOf = Map.groupBy(m.arrows, (a) => a.to.id)
  for (let again = true; again; ) {
    again = false
    for (const box of pieces) {
      if (box.parent !== null || m.parentNames.has(box) || (between.get(box)?.size ?? 0) > 1) continue
      const users = (usersOf.get(box.id) ?? []).map((a) => (a.from.level === 'part' ? a.from.id : a.from.parent))
      if (users.length === 0 || users.includes(null) || new Set(users).size !== 1) continue
      box.parent = users[0]!
      again = true
    }
  }
  follow()
}

/**
 * Which words of a box a form can write (change.ts). The words of an outside system are those of its sheet, and a box that a list
 * only names has the name that the list gives it.
 */
export function changesOf(b: MapBox): DesignMapBox['changes'] {
  if (b.own === null && b.blockKind === 'integration') return []
  return b.own !== null || b.blockKind === 'component' ? ['name', 'line'] : ['line']
}

// ── one picture ─────────────────────────────────────────────────────────────

/** The box on a level that stands for one below it. */
const topOf = (box: MapBox): string => box.parent ?? box.id

/** One level of the map with what is known of its boxes; null when there is no such part. */
export function levelOf(map: SystemMap, level: string, known: KnownOfMap = knownOf(map)): Omit<DesignMap, 'waiting'> | null {
  const { input } = map
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  const part = level === 'system' ? null : byId.get(level)
  if (level !== 'system' && part?.level !== 'part') return null

  // the ends of the arrows on this picture: a piece stands for itself inside the part that is open, and else its part for it
  const endOf = (id: string): string => {
    const box = byId.get(id)!
    return part && box.parent === part.id ? box.id : topOf(box)
  }
  const arrows = new Map<string, DesignMapArrow>()
  for (const a of map.arrows) {
    const [from, to] = [endOf(a.from), endOf(a.to)]
    if (from === to) continue
    if (part && ![from, to].some((id) => id === part.id || byId.get(id)!.parent === part.id)) continue
    // a part and its own piece: the box around it says so
    if (byId.get(from)!.parent === to || byId.get(to)!.parent === from) continue
    const key = `${from}\n${to}`
    const known = arrows.get(key)
    // the words of the part's own arrow go before those of a piece
    const isOwn = a.from === from && a.to === to
    if (!known) arrows.set(key, { from, to, word: a.word })
    else if (a.word !== null && (known.word === null || isOwn)) known.word = a.word
  }

  const onIt = map.boxes.filter((b) => (part ? b.id === part.id || b.parent === part.id || [...arrows.values()].some((a) => a.from === b.id || a.to === b.id) : true))
  const ids = new Set(onIt.map((b) => b.id))
  const outer = onIt.filter((b) => b.parent === null || !ids.has(b.parent))
  // an arrow of a piece moves its part, as an arrow of the part does
  const lifted = [...arrows.values()].map((a) => ({ from: topOf(byId.get(a.from)!), to: topOf(byId.get(a.to)!) }))
  const places = new Map(placesOf(outer, lifted))
  const inside = Map.groupBy(onIt.filter((b) => b.parent !== null && ids.has(b.parent)), (b) => b.parent!)
  const inner = Map.groupBy(map.arrows.filter((a) => ids.has(a.from) && ids.has(a.to) && byId.get(a.from)!.parent !== null && byId.get(a.from)!.parent === byId.get(a.to)!.parent), (a) => byId.get(a.from)!.parent!)
  for (const [id, pieces] of inside) for (const [piece, place] of placesOf(pieces, inner.get(id) ?? [])) places.set(piece, place)

  const documents = new Map(input.documents.map((d) => [d.id, d]))
  /** DGN-1: an agent concluded that there is such a box, and nobody confirmed it yet. */
  const concludedOf = (b: MapBox): Pick<DesignMapBox, 'concludedFrom'> => {
    const from = b.block?.kind === 'component' ? (b.block.concludedFrom ?? []) : []
    if (from.length === 0) return {}
    return {
      concludedFrom: from.slice(0, DESIGN_MAP_LIMITS.code).map((text) => {
        const [, place, line] = /^(.*?)(?::(\d{1,7}))?$/s.exec(text)!
        const at = placeOfText(place!, documents.get(b.blockIn ?? '')?.repository ?? null)
        const n = Number(line ?? 0) || null
        return { repository: shownRepository(at.repository)?.slice(0, 512) ?? null, path: at.path.slice(0, 1024), line: n, url: placeUrl(input.hosts, at, n) }
      }),
    }
  }
  const pieceCount = new Map<string, number>()
  for (const b of map.boxes) if (b.parent !== null) pieceCount.set(b.parent, (pieceCount.get(b.parent) ?? 0) + 1)
  const boxJson = (b: MapBox): DesignMapBox => {
    const { work, checkedAt, ...facts } = known.of(b)
    const gone = new Set(b.missing.map(placeKey))
    return {
      id: b.id,
      kind: b.kind,
      level: b.level,
      name: b.name.slice(0, 200),
      line: b.line === null ? null : shortened(b.line.replace(/\s+/g, ' ').trim(), 160) || null,
      parent: b.parent !== null && ids.has(b.parent) ? b.parent : null,
      ...facts,
      checkedAt: checkedAt?.toISOString() ?? null,
      work: work.slice(0, DESIGN_MAP_LIMITS.work).map(({ id, key, title, status, run }) => ({ id, key, title, status, run })),
      workCount: work.length,
      pieces: pieceCount.get(b.id) ?? 0,
      usedBy: b.usedBy,
      documents: b.documents.slice(0, DESIGN_MAP_LIMITS.documents).map(documentJson),
      component: b.component,
      code: b.code.slice(0, DESIGN_MAP_LIMITS.code).map((at) => ({ ...at, repository: shownRepository(at.repository), url: gone.has(placeKey(at)) ? null : placeUrl(input.hosts, at) })),
      ...concludedOf(b),
      changes: changesOf(b),
      place: places.get(b.id)!,
    }
  }

  const boxesOf = boxesOfDocuments(map)
  const here = (found: readonly string[]) => found.filter((id) => ids.has(id)).slice(0, DESIGN_MAP_LIMITS.boxes)
  const some = <T extends { boxes: string[] }>(rows: T[]): T[] => (part ? rows.filter((r) => r.boxes.length > 0) : rows).slice(0, DESIGN_MAP_LIMITS.entries)
  const own = (part ? part.documents : input.documents.filter((d) => d.scope === 'overview')).map(documentJson)
  const all = [...arrows.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1))
  return {
    level,
    documents: own.slice(0, DESIGN_MAP_LIMITS.entries),
    boxes: onIt.map(boxJson),
    arrows: all.slice(0, DESIGN_MAP_LIMITS.arrows),
    decisions: some(input.documents.filter((d) => d.scope === 'decision').map((d) => ({ document: documentJson(d), status: d.status, date: d.date, boxes: here(boxesOf(d.id)) }))),
    marks: some(input.points.map((p) => ({ ...markJson(p), boxes: here(boxesOfPoint(map.boxes, p)) }))),
    features: some([...input.documents.filter((d) => d.scope === 'feature'), ...input.documents.filter((d) => d.scope === null)].map((d) => ({ document: documentJson(d), feature: (d.feature ?? d.title).slice(0, 200), boxes: here(boxesOf(d.id)) }))),
    // of a part: its own and those of its pieces, not those of its neighbours
    differences: known.differences.filter((d) => !part || d.boxes.some((id) => topOf(byId.get(id)!) === part.id)).map((d) => ({ ...d, boxes: here(d.boxes) })).slice(0, DESIGN_MAP_LIMITS.differences),
    release: known.release && { ...known.release, at: known.release.at.toISOString() },
    shows: known.shows,
    failed: known.failed,
    others: part ? [] : input.documents.filter((d) => d.scope === 'category').map(documentJson).slice(0, DESIGN_MAP_LIMITS.entries),
    truncated: map.truncated || all.length > DESIGN_MAP_LIMITS.arrows,
  }
}

const markJson = ({ places: _, documents: __, at, ...p }: MapPoint) => ({ ...p, at: at.toISOString() })

/** What is not to be touched, as a design document or the page of a component says it. */
export type MarkBeside = Omit<DesignMark, 'places' | 'hasHiddenPlaces'> & { places: readonly PointPlace[] }

/**
 * The marks beside a document (`documentId`): those of the part or the piece that it is about, with the pieces that no document
 * and no block describes, those of a passage in it, and those of each other component that its blocks describe. An overview also has what is in
 * no box. With `component`: the marks of the piece of that name.
 */
export function marksBeside(map: SystemMap, at: { documentId?: string | undefined; component?: string | undefined }): MarkBeside[] {
  const document = at.documentId === undefined ? undefined : map.input.documents.find((d) => d.id === at.documentId)
  if (at.documentId !== undefined && !document) return []
  const key = at.component === undefined ? null : nameKey(at.component)
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  const isAbout = (b: MapBox): boolean => {
    if (key !== null) return b.component !== null && nameKey(b.component) === key
    if (b.own !== null) return b.own.id === document!.id
    return b.blockIn === null && b.parent !== null && byId.get(b.parent)!.own?.id === document!.id
  }
  const names = new Map(document ? map.input.blocks.filter((b) => b.documentId === document.id).map((b) => [nameKey(b.name), b.name]) : [])
  return map.input.points.flatMap((p) => {
    const boxes = boxesOfPoint(map.boxes, p).map((id) => byId.get(id)!)
    const components = [...new Set(boxes.flatMap((b) => (b.component !== null && names.has(nameKey(b.component)) && !isAbout(b) ? [names.get(nameKey(b.component))!] : [])))]
    const isOfDocument = (document !== undefined && p.documents.includes(document.id)) || (boxes.length === 0 ? document?.scope === 'overview' : boxes.some(isAbout))
    return isOfDocument || components.length > 0 ? [{ ...markJson(p), isOfDocument, components, places: p.places }] : []
  })
}

/** The boxes a document has to do with: those it links or that link to it, those it names with `#`, and those its blocks describe. */
export function boxesOfDocuments(map: SystemMap): (documentId: string) => string[] {
  const byDocument = new Map(map.boxes.flatMap((b) => (b.own ? [[b.own.id, b.id] as const] : [])))
  const byName = new Map(map.boxes.flatMap((b) => (b.component !== null ? [[nameKey(b.component), b.id] as const] : [])))
  const found = new Map<string, Set<string>>()
  const add = (documentId: string, box: string | undefined) => {
    if (box !== undefined) found.set(documentId, (found.get(documentId) ?? new Set()).add(box))
  }
  for (const l of map.input.links) {
    if (l.targetDocumentId !== null) {
      add(l.documentId, byDocument.get(l.targetDocumentId))
      add(l.targetDocumentId, byDocument.get(l.documentId))
    }
    if (l.component !== null) add(l.documentId, byName.get(nameKey(l.component)))
  }
  for (const b of map.boxes) for (const d of b.documents) if (d !== b.own) add(d.id, b.id)
  return (id) => [...(found.get(id) ?? [])]
}

/** Where a mark stands: at the boxes whose code it is in, and at the box of a design document whose passage was marked. */
const boxesOfPoint = (boxes: readonly MapBox[], { places, documents }: Pick<MapPoint, 'places' | 'documents'>): string[] => [
  ...new Set([...markedBoxes(boxes, places), ...boxes.flatMap((b) => (b.own !== null && documents.includes(b.own.id) ? [b.id] : []))]),
]

/** The boxes whose code holds one of these places: of several, the one that names it most closely; where it is nobody's own, those whose pages cite it. */
export function markedBoxes(boxes: readonly MapBox[], places: ReadonlyArray<Place>): string[] {
  const boxesAt = boxFinder(boxes)
  return [
    ...new Set(
      places.flatMap((p) => {
        const { own, cited } = boxesAt(p)
        return own.length > 0 ? own : cited
      }),
    ),
  ]
}

/** The boxes that name a place, or one around it, the closest first: by going up from it, as fast for a thousand boxes as for one. */
function placesBy(boxes: readonly MapBox[], placesOf: (box: MapBox) => readonly Place[]): (place: Place) => MapBox[][] {
  const at = new Map<string, MapBox[]>()
  for (const b of boxes) {
    for (const p of placesOf(b)) {
      if (p.path === '') continue
      const key = placeKey(p)
      const there = at.get(key)
      if (!there) at.set(key, [b])
      else if (!there.includes(b)) there.push(b)
    }
  }
  return (place) => {
    const repository = place.repository?.toLowerCase() ?? ''
    const found: MapBox[][] = []
    for (let path = place.path; path !== ''; path = path.slice(0, Math.max(path.lastIndexOf('/'), 0))) {
      const there = at.get(`${repository}//${path}`)
      if (there) found.push(there)
    }
    return found
  }
}

/** The boxes of a place. `own`: it is their own code. `cited`: their pages only name it, or a folder around it. */
export interface BoxesOfPlace {
  own: string[]
  cited: string[]
}

/**
 * Finds the boxes of a place: those that name it most closely. A box that is a whole repository holds nothing here, unless `whole`: then it has as its own
 * what is no other box's own, where it is the only one for its repository.
 */
export function boxFinder(boxes: readonly MapBox[], options: { whole?: boolean } = {}): (place: Place) => BoxesOfPlace {
  const own = placesBy(boxes, (b) => b.home)
  const cited = placesBy(boxes, (b) => b.code)
  const wholes = Map.groupBy(options.whole ? boxes.flatMap((b) => b.home.flatMap((p) => (p.path === '' ? [{ key: placeKey(p), id: b.id }] : []))) : [], (x) => x.key)
  const idsOf = (found: readonly MapBox[] | undefined) => (found ?? []).map((b) => b.id)
  return (place) => {
    const closest = idsOf(own(place)[0])
    const all = closest.length > 0 ? [] : (wholes.get(placeKey({ ...place, path: '' })) ?? [])
    return { own: all.length === 1 ? [all[0]!.id] : closest, cited: idsOf(cited(place)[0]) }
  }
}
