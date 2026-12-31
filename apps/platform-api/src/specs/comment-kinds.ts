/**
 * What is wrong with the passage of a comment (RVW-1, docs/specs/comments.md#the-kind-of-a-comment): the parts of comments.ts that are about
 * findings, the threads with a `kind` (`FINDING_KINDS` of `@nexgile/platform-client`).
 *
 * - `offer`: the change that would settle the finding, as text. Nothing here writes it into a document: it becomes a
 *   suggestion when a person presses its button. It goes through the checks of a comment (credentials, personal data).
 * - `other`: the place the finding contradicts or repeats. Who writes it must be able to open that place (400 on
 *   `body.other…`, the same words for a document that is not there), and its words are looked up there. It is checked again
 *   for whoever reads the thread: a place that is gone or not theirs to open is `{ readable: false }` with its type, without
 *   its name, its words or its id.
 * - **No doubles.** `openThreadsOn` says which open threads stand on the passage of a new comment, by where they are in the
 *   live document now, so a passage that was moved or slightly changed is still the same one. comments.ts then asks
 *   `saysTheSame` (`@nexgile/spec-model/skills/review`) whether one of them says it already.
 * - **Counts.** `openFindingCounts`: the open findings of a project by document and kind, in one query on an index of
 *   its own (migration 0425). The home of a project and the tree of documents use it.
 * - **Old threads.** `specs.comments.kinds_from_labels` (worker, daily for a month after migration 0424) gives the threads
 *   that agents wrote before there were kinds the kind their label says. It writes no text and no activity, leaves a thread
 *   whose kind a person set or took away, and can stop anywhere and run again.
 */
import { createHash } from 'node:crypto'
import { wholeProject, type Db, type OrgTx } from '@nexgile/db'
import {
  FINDING_KINDS,
  type CommentAnchor,
  type CommentOffer,
  type CommentPlace,
  type CommentPlaceInput,
  type CommentSuggestion,
  type FindingCounts,
  type FindingKind,
  type OfferSide,
  type ProjectFindingCounts,
} from '@nexgile/platform-client'
import { resolveSourceAnchor, sourceAnchorsOf, wordOverlap, wordsOf, type SourceAnchor } from '@nexgile/spec-model'
import { kindOfLabel, placesOfMoved, samePassage, saysTheSame, type FindingKind as KindOfReview } from '@nexgile/spec-model/skills/review'
import type { SpecAnchor, SpecDocumentKind } from '@nexgile/spec-editor'
import { guestDocument } from '../authz/guest.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { readableKnowledgeFiles } from '../knowledge/authz.ts'
import { quoteForms } from '../mcp/tools/quote-forms.ts'
import { codeUrl, projectRepositories, type ConnectedRepository } from './agent-chat/citations.ts'
import { documentAccess, effectiveRole, findLiveDocumentProject } from './authz.ts'
import type { readLiveDocument } from './collab/index.ts'
import { checkNamedSources, SourceRefused, type CheckedSource, type NamedSource } from './requirement-sources.ts'
import { ticketLabel, ticketOfLabel } from '../trackers/quotes.ts'

/** The place as `spec_comment_threads.other` holds it. `range` is where the words were in the document: they are followed from it. */
export type StoredPlace =
  | { type: 'document'; documentId: string; anchor: string | null; quote: string | null; range: SpecAnchor | null; offer: CommentOffer | null }
  /** Without its words since the file was removed. */
  | { type: 'file'; fileId: string; quote?: string | null }
  | { type: 'code'; repository: string | null; path: string; line: number; endLine: number }
  /** SOU-2: words of a copied ticket (`refId`: its row), or of its comment with this number (`refId`: that one's). */
  | { type: 'ticket'; key: string; comment: number | null; refId: string | null; url: string | null; quote: string | null }
  /** SOU-2: words of a file that a person attached to their chat, by its name: nobody can open it here. */
  | { type: 'attachment'; refId: string; name: string; quote: string | null }

type ReadLive = typeof readLiveDocument

/** RVW-4: what a finding may offer: the change of its own passage, or that of the other place it contradicts. */
export interface FindingChanges {
  documentId: string
  anchor: CommentAnchor
  offer: CommentOffer | null
  other: StoredPlace | null
}

/** The change of one side, the document it is for and the words there; null when the finding offers none there. */
export function changeOf(finding: FindingChanges, side: OfferSide): { offer: CommentOffer; documentId: string; anchor: SpecAnchor } | null {
  const { documentId, anchor, offer, other } = finding
  if (side === 'here') return offer && anchor.type === 'range' ? { offer, documentId, anchor: anchor as unknown as SpecAnchor } : null
  if (other?.type !== 'document' || !other.offer || !other.range || other.quote === null) return null
  // the words as they were quoted: what a suggestion wrote between them is not one of them
  return { offer: other.offer, documentId: other.documentId, anchor: { ...other.range, quote: { ...other.range.quote, exact: other.quote } } }
}

/** Whether the words that a change was offered for still stand there (`unchangedPassages`). */
export async function stillFits(read: ReadLive, orgId: string, change: { documentId: string; anchor: SpecAnchor }): Promise<boolean> {
  return (await read(orgId, change.documentId, ({ doc, adapter, kind }) => adapter.unchangedPassages(doc, kind, [change.anchor])[0] !== null)) === true
}

const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

/** The texts of an offer, for the checks that every written text goes through. */
export const textsOfOffer = (offer: CommentOffer): string[] => [offer.text, offer.label]

/** An offer changes the passage of its thread: a thread on the whole document has none. */
export function checkOfferPlace(anchorType: CommentAnchor['type'], offer: CommentOffer): void {
  if (anchorType === 'document') throw wrong('offer', `needs a passage to ${offer.change === 'insert' ? 'add the text after' : 'change'}: this comment is on the whole document`)
}

// ── the other place, when it is written ─────────────────────────────────────

/** Whether the person may open the document: by their role on its project, by a share of it, or as a guest. */
async function mayOpenDocument(tx: OrgTx, userId: string, documentId: string): Promise<boolean> {
  if ((await documentAccess(tx, { userId }, documentId, { shares: true })) !== 'none') return true
  return Boolean(await guestDocument(tx, userId, documentId))
}

const folded = (text: string) => wordsOf(text).join(' ')

/** The ID of the criterion or requirement that holds the words, when one place does; a heading only when nothing else has them. */
function anchorWithWords(quote: string, anchors: readonly SourceAnchor[]): string | null {
  const words = folded(quote)
  if (!words) return null
  const holds = (a: SourceAnchor) => {
    const text = folded(a.whole ?? a.text)
    return text.includes(words) || (text.length > 0 && words.includes(text))
  }
  const found = anchors.filter(holds)
  const exact = found.filter((a) => a.kind !== 'heading')
  const of = exact.length > 0 ? exact : found
  return of.length === 1 ? of[0]!.id : null
}

/** A document named as the other place, with its words found in it. Null: it is not there, or not theirs to open. */
async function documentPlace(env: { db: Pick<Db, 'withOrg'>; read: ReadLive }, userId: string, orgId: string, input: Extract<CommentPlaceInput, { type: 'document' }>): Promise<StoredPlace> {
  const open = await env.db.withOrg(orgId, (tx) => mayOpenDocument(tx, userId, input.documentId), { userId, name: 'specs.comments.other_document' })
  // the whole document: nothing to look up in it
  const place = !open
    ? null
    : input.anchor === undefined && input.quote === undefined
      ? { type: 'document' as const, documentId: input.documentId, anchor: null, quote: null, range: null, offer: null }
      : await env.read(orgId, input.documentId, ({ doc, adapter, kind }): Extract<StoredPlace, { type: 'document' }> => {
        const anchors = sourceAnchorsOf(adapter.toMarkdown(doc, kind), kind)
        const named = input.anchor === undefined ? null : resolveSourceAnchor(input.anchor, anchors)
        if (input.anchor !== undefined && !named) throw wrong('other.anchor', 'is not a criterion, requirement or heading of that document')
        const stored = { type: 'document' as const, documentId: input.documentId, offer: input.offer ?? null }
        if (input.quote === undefined) return { ...stored, anchor: named?.id ?? null, quote: null, range: null }
        // as an agent copies it from the document's Markdown, or as the document's text has it
        for (const { quote } of quoteForms({ exact: input.quote })) {
          const found = adapter.findQuote(doc, kind, { exact: quote.exact, prefix: '', suffix: '' })
          if (found.count === 0) continue
          if (found.count > 1 && input.offer) throw wrong('other.quote', 'stands more than once in that document: quote more of it, so that the change has one place')
          const range = found.count === 1 && found.from !== undefined && found.to !== undefined ? adapter.anchorAt(doc, kind, found.from, found.to) : null
          return { ...stored, anchor: named?.id ?? anchorWithWords(quote.exact, anchors), quote: quote.exact, range }
        }
        throw wrong('other.quote', 'is not in that document')
      })
  if (!place) throw wrong('other.documentId', 'is not a document you can open')
  return place
}

/**
 * The other place of a new thread with what a document's words need: their place in the live document. A file is checked in the
 * thread's transaction (`checkedPlace`).
 */
export async function placeOfInput(env: { db: Pick<Db, 'withOrg'>; read: ReadLive }, userId: string, orgId: string, input: CommentPlaceInput): Promise<StoredPlace> {
  switch (input.type) {
    case 'document':
      return documentPlace(env, userId, orgId, input)
    case 'file':
      return { type: 'file', fileId: input.fileId, quote: input.quote }
    case 'code': {
      const endLine = input.endLine ?? input.line
      if (endLine < input.line) throw wrong('other.endLine', 'must not be before the first line')
      return { type: 'code', repository: input.repository ?? null, path: input.path, line: input.line, endLine }
    }
    case 'ticket':
      return { type: 'ticket', key: input.ticket, comment: input.comment ?? null, refId: null, url: null, quote: input.quote }
  }
}

/** What is looked up of a place among the files and the tickets, as a source is; null for a document, for lines of code, and for what was looked up already. */
export function namedOfPlace(place: StoredPlace): NamedSource | null {
  if (place.type === 'file') return { anchor: '', fileId: place.fileId, quote: place.quote ?? '' }
  if (place.type === 'ticket' && place.refId === null) return { anchor: '', ticket: place.key, ...(place.comment === null ? {} : { comment: place.comment }), quote: place.quote ?? '' }
  return null
}

/** The place whose words were found: with the words as the file or the ticket has them. */
export function placeOfSource(place: StoredPlace, said: CheckedSource): StoredPlace {
  if (said.kind === 'ticket') return { type: 'ticket', ...ticketOfLabel(said.label), refId: said.refId, url: said.url, quote: said.quote }
  if (said.kind === 'attachment') return { type: 'attachment', refId: said.refId!, name: said.label ?? '', quote: said.quote }
  return place.type === 'file' ? { ...place, quote: said.quote } : place
}

/** The place as it is stored: the words of a file or a ticket are those of its text (422 `source_refused` when it is not theirs to open, or does not have them). */
export async function checkedPlace(tx: OrgTx, userId: string, projectId: string, place: StoredPlace): Promise<StoredPlace> {
  const named = namedOfPlace(place)
  if (!named) return place
  const { checked, refused } = await checkNamedSources(tx, { userId }, projectId, [named])
  if (refused[0]) throw new SourceRefused(refused[0].problem)
  return placeOfSource(place, checked[0]!)
}

// ── the other place, for whoever reads it ───────────────────────────────────

/** What a thread says of its other place, as `rows` have it. */
export interface ThreadPlace {
  id: string
  projectId: string
  documentId: string
  other: StoredPlace | null
}

/** The other places of these threads (of one project) as the person may see them now. */
export async function placesOf(tx: OrgTx, userId: string, rows: readonly ThreadPlace[]): Promise<Map<string, CommentPlace>> {
  const out = new Map<string, CommentPlace>()
  const named = rows.flatMap((r) => (r.other ? [{ id: r.id, projectId: r.projectId, documentId: r.documentId, other: r.other }] : []))
  if (named.length === 0) return out
  const projectId = named[0]!.projectId

  const documentIds = [...new Set(named.flatMap((r) => (r.other.type === 'document' ? [r.other.documentId] : [])))]
  const documents = new Map<string, { name: string; projectKey: string; specSlug: string | null; kind: SpecDocumentKind; docName: string | null }>()
  if (documentIds.length > 0) {
    const found = await tx.named('specs.comments.other_documents')<{ id: string; name: string; projectKey: string; specSlug: string | null; kind: SpecDocumentKind; docName: string | null }>`
      select d.id, left(coalesce(s.title, d.title), 400) as name, p.key as "projectKey", s.slug as "specSlug", d.kind, d.name as "docName"
      from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id = any(${`{${documentIds.join(',')}}`}::uuid[]) and d.deleted_at is null and s.deleted_at is null`
    for (const { id, ...d } of found) {
      // whoever reads the thread reads the document it is on
      if (named.some((r) => r.documentId === id) || (await mayOpenDocument(tx, userId, id))) documents.set(id, d)
    }
  }

  const fileIds = named.flatMap((r) => (r.other.type === 'file' ? [r.other.fileId] : []))
  const files = fileIds.length > 0 ? await readableKnowledgeFiles(tx, userId, fileIds, { countingIn: projectId }) : new Map<string, { name: string }>()

  // lines of code, copied tickets and what somebody attached to a chat are for people of the project, as the sources of a requirement show them
  let ofProject = false
  if (named.some((r) => r.other.type === 'code' || r.other.type === 'ticket' || r.other.type === 'attachment')) {
    const project = await findLiveDocumentProject(tx, projectId)
    ofProject = Boolean(project && (await effectiveRole(tx, { userId }, project)))
  }

  const repositories = ofProject && named.some((r) => r.other.type === 'code') ? await projectRepositories(tx, projectId) : new Map<string, ConnectedRepository>()

  for (const { id, other } of named) out.set(id, placeFor(other, documents, files, ofProject, repositories))
  return out
}

function placeFor(
  other: StoredPlace,
  documents: ReadonlyMap<string, { name: string; projectKey: string; specSlug: string | null; kind: SpecDocumentKind; docName: string | null }>,
  files: ReadonlyMap<string, { name: string }>,
  ofProject: boolean,
  repositories: ReadonlyMap<string, ConnectedRepository>,
): CommentPlace {
  const shown = { readable: true as const, type: other.type, document: null, anchor: null, fileId: null, code: null, quote: null, offer: null }
  if (other.type === 'document') {
    const d = documents.get(other.documentId)
    if (d) return { ...shown, name: d.name, document: { id: other.documentId, projectKey: d.projectKey, specSlug: d.specSlug, kind: d.kind, docName: d.docName }, anchor: other.anchor, quote: other.quote, offer: other.offer }
  } else if (other.type === 'file') {
    const f = files.get(other.fileId)
    if (f) return { ...shown, name: Array.from(f.name).slice(0, 400).join(''), fileId: other.fileId, quote: other.quote ?? null }
  } else if (ofProject && other.type === 'ticket') {
    return { ...shown, name: ticketLabel(other.key, other.comment), ticket: { key: other.key, comment: other.comment, url: other.url }, quote: other.quote }
  } else if (ofProject && other.type === 'attachment') {
    return { ...shown, name: Array.from(other.name).slice(0, 400).join(''), quote: other.quote }
  } else if (ofProject && other.type === 'code') {
    // one that names no repository is in the only one that the project has
    const repository = other.repository !== null ? repositories.get(other.repository.toLowerCase()) : repositories.size === 1 ? [...repositories.values()][0] : undefined
    const url = repository ? codeUrl(repository, other.path, other.line, null) : null
    return { ...shown, name: other.path.split('/').pop()!.slice(0, 400), code: { repository: other.repository, path: other.path, line: other.line, endLine: other.endLine, url } }
  }
  return { readable: false, type: other.type }
}

// ── its change ──────────────────────────────────────────────────────────────

/**
 * RVW-4: of each open thread the suggestion that waits for it, of each resolved one the suggestion that settled it. Which one it is and in
 * which document is left out where the reader may not open that document, and with a role on a part of the project also whose it is.
 */
export async function changesOf(tx: OrgTx, userId: string, rows: ReadonlyArray<{ id: string; documentId: string; status: 'open' | 'resolved'; settledBy: string | null; other: StoredPlace | null }>): Promise<Map<string, CommentSuggestion>> {
  const out = new Map<string, CommentSuggestion>()
  const threads = new Map(rows.filter((r) => r.status === 'open' || r.settledBy !== null).map((r) => [r.id, r]))
  if (threads.size === 0) return out
  type Row = Omit<CommentSuggestion, 'id' | 'documentId'> & { id: string; documentId: string; threadId: string }
  const read = async (ids: Iterable<string>) => {
    const found = await tx.named('specs.comments.changes')<Row>`
      select s.id, s.document_id as "documentId", s.answers_thread_id as "threadId", s.status, s.source_ref->>'offer' as side, s.author_user_id as "authorUserId",
        left(u.display_name, 200) as "authorName", s.undo is not null as "canUndo"
      from spec_suggestions s left join users u on u.id = s.author_user_id
      where s.org_id = ${tx.orgId} and s.answers_thread_id = any(${`{${[...ids].join(',')}}`}::uuid[]) and s.status in ('pending', 'accepted')
      order by s.created_at, s.id`
    return found.filter(({ threadId, status, id }) => {
      const thread = threads.get(threadId)!
      return thread.status === 'open' ? status === 'pending' : id === thread.settledBy
    })
  }
  const readable = new Map<string, boolean>()
  for (const { threadId, ...suggestion } of await read(threads.keys())) {
    const { documentId } = suggestion
    if (!readable.has(documentId)) readable.set(documentId, documentId === threads.get(threadId)!.documentId || (await mayOpenDocument(tx, userId, documentId)))
    out.set(threadId, readable.get(documentId) ? suggestion : { ...suggestion, id: null, documentId: null })
  }
  // the rows of a document outside somebody's part are not theirs to read: that a change waits or was accepted there is known here all the same
  const elsewhere = [...threads.values()].filter((r) => !out.has(r.id) && r.other?.type === 'document' && r.other.documentId !== r.documentId).map((r) => r.id)
  if (elsewhere.length > 0) {
    for (const { threadId, status, side } of await wholeProject(tx, () => read(elsewhere))) out.set(threadId, { id: null, documentId: null, status, side, authorUserId: null, authorName: null, canUndo: false })
  }
  return out
}

// ── no doubles ──────────────────────────────────────────────────────────────

/** An open thread, as the rule against doubles reads it. */
export interface OpenThread {
  id: string
  anchor: CommentAnchor
  kind: FindingKind | null
}

/** The share of its words that a thread's place must still have for it to be the place of the thread. */
const STILL_ITS_WORDS = 0.5

type RangeAnchor = Extract<CommentAnchor, { type: 'range' }>

/**
 * Whether a new comment stands where these open threads stand, by their places in the live document: `true` or `false` for each
 * thread whose words are found there, no entry for one whose place nobody can say. `near`: a thread on another part of the
 * same paragraph, criterion or heading counts too.
 *
 * A thread whose words are not there any more as they were quoted (moved to another place and changed at once) is where most
 * of its words are now (`placesOfMoved`).
 */
export async function openThreadsOn(read: ReadLive, orgId: string, documentId: string, anchor: CommentAnchor, open: readonly OpenThread[], opts: { near: boolean }): Promise<Map<string, boolean>> {
  const ranges = open.flatMap((t) => (t.anchor.type === 'range' ? [{ id: t.id, anchor: t.anchor as RangeAnchor }] : []))
  if (anchor.type !== 'range' || ranges.length === 0) return new Map()
  const on = await read(orgId, documentId, ({ doc, adapter, kind }) => {
    const out = new Map<string, boolean>()
    const [own, ...placed] = adapter.resolveAnchors(doc, kind, [anchor as RangeAnchor, ...ranges.map((r) => r.anchor)])
    if (!own) return out
    const blocks: Array<{ from: number; to: number; text: string }> = []
    const pm = adapter.read(doc, kind)
    pm.descendants((node, pos) => {
      if (!node.isTextblock) return true
      blocks.push({ from: pos, to: pos + node.nodeSize, text: node.textContent })
      return false
    })
    const meets = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to
    const inBlocks = blocks.filter((b) => meets(b, own))
    ranges.forEach((r, i) => {
      const at = placed[i]
      const quoted = r.anchor.quote.exact
      if (at) {
        if (meets(at, own) || (opts.near && inBlocks.some((b) => meets(b, at)))) return void out.set(r.id, true)
        // still there, somewhere else; text that was written anew around the place says nothing of where the words went
        if (wordOverlap(wordsOf(quoted), wordsOf(pm.textBetween(at.from, at.to, '\n'))) >= STILL_ITS_WORDS) return void out.set(r.id, false)
      }
      const moved = placesOfMoved(quoted, blocks.map((b) => b.text))
      if (moved.length > 0) out.set(r.id, moved.some((n) => inBlocks.includes(blocks[n]!)))
    })
    return out
  })
  return on ?? new Map()
}

/** How a new thread is compared with those that are there: what `createThread` found out before it wrote. */
export interface OnlyOnce {
  kind: FindingKind | null
  /** An agent's finding: the paragraph it is in counts, and the words alone too. A person means the words they chose. */
  near: boolean
  block: string | null
  on: ReadonlyMap<string, boolean>
  /** The words that an agent's finding stands in now (`wordsAround`): one that a person called not a problem there is not written again. */
  mark?: string | null
}

const quoteOf = (a: CommentAnchor) => (a.type === 'range' ? a.quote.exact : null)

/** The first of the open threads that says what the new comment `body` on `anchor` would say, on the same passage. */
export async function threadThatSays(tx: OrgTx, open: readonly OpenThread[], anchor: CommentAnchor, body: string, once: OnlyOnce): Promise<string | null> {
  const quote = quoteOf(anchor)
  const near = open.filter((t) => {
    const at = once.on.get(t.id)
    if (once.near) return at === true || samePassage(quote, quoteOf(t.anchor), once.block)
    return at ?? samePassage(quote, quoteOf(t.anchor))
  })
  if (near.length === 0) return null
  const rows = await tx.named('specs.comments.thread_bodies')<{ threadId: string; body: string }>`
    select thread_id as "threadId", body from spec_comments
    where org_id = ${tx.orgId} and thread_id = any(${`{${near.map((t) => t.id).join(',')}}`}::uuid[]) and deleted_at is null
    order by seq`
  const same = near.find((t) => {
    const bodies = rows.filter((r) => r.threadId === t.id).map((r) => r.body)
    // an agent's finding, and those of agents before there were kinds, have it in their words too
    if (once.near) return saysTheSame({ quote, body, kind: once.kind }, { quote: quoteOf(t.anchor), bodies, kind: t.kind })
    // the whole document is no passage: a person may say of it twice that something is missing, but not in the same words
    return t.kind === once.kind && (quote !== null || folded(bodies[0] ?? '') === folded(body))
  })
  return same?.id ?? null
}

// ── not a problem ───────────────────────────────────────────────────────────

/** The words of a text as a mark that says later whether they changed: the text itself is not kept a second time. */
export const markOfWords = (text: string): string => createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex')

/** For each passage the mark of the words it stands in now: its whole paragraph, criterion or heading, the lines of code it touches, or all of the document. Null where its text is gone. */
export async function wordsAround(read: ReadLive, orgId: string, documentId: string, anchors: readonly CommentAnchor[]): Promise<Array<string | null>> {
  if (anchors.length === 0) return []
  const marks = await read(orgId, documentId, ({ doc, adapter, kind }) => {
    const pm = adapter.read(doc, kind)
    return anchors.map((anchor) => {
      if (anchor.type !== 'range') return markOfWords(pm.textBetween(0, pm.content.size, '\n'))
      const at = adapter.resolveAnchors(doc, kind, [anchor as SpecAnchor])[0]
      if (!at || at.from >= at.to) return null
      const parts: string[] = []
      pm.nodesBetween(at.from, at.to, (node, pos) => {
        if (!node.isTextblock) return true
        parts.push(node.type.spec.code ? linesOf(node.textContent, at.from - pos - 1, at.to - pos - 1) : node.textContent)
        return false
      })
      return markOfWords(parts.join('\n'))
    })
  })
  return marks ?? anchors.map(() => null)
}

/** A finding that a person resolved as not a problem. */
export interface DismissedFinding {
  id: string
  anchor: CommentAnchor
  kind: FindingKind | null
  other: StoredPlace | null
  of: string | null
}

/** At most so many of a document are looked at, the newest first. */
export const DISMISSED_MAX = 100

/** What people called not a problem on the document, the newest first. */
export async function dismissedFindings(tx: OrgTx, documentId: string): Promise<DismissedFinding[]> {
  return tx.named('specs.comments.dismissed')<DismissedFinding>`
    select id, anchor, kind, other, not_a_problem_of as "of" from spec_comment_threads
    where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'resolved' and not_a_problem is not null
    order by resolved_at desc, id desc limit ${DISMISSED_MAX}`
}

/** RVW-3: one of them as the next review reads it: what the finding said, and why it is none (each empty when that comment was deleted). */
export interface DismissedWithReason extends Omit<DismissedFinding, 'other'> {
  finding: string
  reason: string
  membersOnly: boolean
}

/** The newest `max` of them with their reasons; a guest gets those of threads for members only no more than the threads. */
export async function dismissedWithReasons(tx: OrgTx, documentId: string, max: number): Promise<DismissedWithReason[]> {
  return tx.named('specs.comments.dismissed_reasons')<DismissedWithReason>`
    select t.id, t.anchor, t.kind, t.not_a_problem_of as "of", t.members_only as "membersOnly", coalesce(r.body, '') as reason,
      coalesce((select f.body from spec_comments f where f.org_id = t.org_id and f.thread_id = t.id order by f.seq limit 1), '') as finding
    from spec_comment_threads t left join spec_comments r on r.org_id = t.org_id and r.id = t.not_a_problem
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.status = 'resolved' and t.not_a_problem is not null
    order by t.resolved_at desc, t.id desc limit ${max}`
}

/** Whether two findings of a kind name the same other place; one that names none could mean any. */
function sameOther(a: StoredPlace | null, b: StoredPlace | null): boolean {
  if (!a || !b) return true
  if (a.type === 'document' && b.type === 'document') {
    if (a.documentId !== b.documentId) return false
    if ((a.anchor ?? a.quote) === null || (b.anchor ?? b.quote) === null) return true
    return (a.anchor !== null && a.anchor === b.anchor) || samePassage(a.quote, b.quote)
  }
  if (a.type === 'ticket' && b.type === 'ticket') return a.key === b.key && a.comment === b.comment
  return a.type === 'file' && b.type === 'file' && a.fileId === b.fileId && (!a.quote || !b.quote || samePassage(a.quote, b.quote))
}

/**
 * RVW-3: the finding of the same kind that a person called not a problem in these words, or null: it is not written again
 * while they are the same. Another place that it contradicts is another finding. What the code does (`differs`) changes without the words, so
 * there the skill reads the reason and decides.
 */
export function dismissedThatSays(dismissed: readonly DismissedFinding[], kind: FindingKind | null, other: StoredPlace | null, mark: string | null): string | null {
  if (kind === null || kind === 'differs' || mark === null) return null
  return dismissed.find((d) => d.kind === kind && d.of === mark && sameOther(d.other, other))?.id ?? null
}

/** The whole lines of `text` that the characters from `from` to `to` touch. */
function linesOf(text: string, from: number, to: number): string {
  const start = text.lastIndexOf('\n', Math.max(0, from) - 1) + 1
  const end = text.indexOf('\n', Math.min(text.length, to))
  return text.slice(start, end === -1 ? text.length : end)
}

// ── counts ──────────────────────────────────────────────────────────────────

const none = (): FindingCounts => ({ contradicts: 0, missing: 0, unclear: 0, twice: 0, differs: 0 })

/**
 * The open findings of a project's documents, by kind. Reads what `tx` may read: for a person with a role for areas only their
 * documents. A deleted document or spec counts nothing. `documentId`: of that one only.
 */
export async function openFindingCounts(tx: OrgTx, projectId: string, documentId?: string): Promise<ProjectFindingCounts> {
  const rows = await tx.named('specs.comments.finding_counts')<{ documentId: string; kind: FindingKind; n: number }>`
    select c.document_id as "documentId", c.kind, c.n
    from (
      select t.document_id, t.kind, count(*)::int as n from spec_comment_threads t
      where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open' and t.kind is not null
        and (${documentId ?? null}::uuid is null or t.document_id = ${documentId ?? null}::uuid)
      group by t.document_id, t.kind
    ) c
    join spec_documents d on d.org_id = ${tx.orgId} and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where s.deleted_at is null
    order by c.document_id`
  const total = none()
  const documents: ProjectFindingCounts['documents'] = []
  for (const r of rows) {
    total[r.kind] += r.n
    let last = documents[documents.length - 1]
    if (last?.documentId !== r.documentId) documents.push((last = { documentId: r.documentId, counts: none() }))
    last.counts[r.kind] += r.n
  }
  return { total, documents }
}

/** How many open findings there are, of every kind. */
export const allFindings = (counts: FindingCounts): number => FINDING_KINDS.reduce((n, kind) => n + counts[kind], 0)

// ── the threads of before ───────────────────────────────────────────────────

export const KINDS_FROM_LABELS_JOB = 'specs.comments.kinds_from_labels'
const EVERY_SECONDS = 86_400
const BATCH = 500
/** The migration that gave threads a kind. */
const KINDS_MIGRATION = 424
/** While servers of the release before it may still write threads, and for the runs that fail: a month of days is plenty. */
const DAYS = 30

export interface KindsFromLabels {
  /** Threads of agents that start with a label and had no kind. */
  threads: number
  /** Threads that got one. */
  set: number
}

/** See the file comment. */
export async function kindsFromLabels(db: Pick<Db, 'system' | 'withOrg'>, opts: { batch?: number } = {}): Promise<KindsFromLabels> {
  const batch = opts.batch ?? BATCH
  const out: KindsFromLabels = { threads: 0, set: 0 }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const due = await db.system(
      'specs.comments.kinds_from_labels',
      (tx) => tx.named('specs.comments.labelled_threads')<{ orgId: string; id: string; body: string }>`
        select t.org_id as "orgId", t.id, left(first.body, 200) as body from spec_comment_threads t
        join organizations o on o.id = t.org_id and o.deleted_at is null
        join lateral (
          select c.body, c.source from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id order by c.seq limit 1
        ) first on first.source in ('agent', 'automation', 'mcp') and first.body ~* '^[[:space:]>*_]*(ambiguity|gap|conflict|duplicate)'
        where t.id > ${after}::uuid and t.kind is null and t.kind_set_at is null
          and now() < (select applied_at from schema_migrations where id = ${KINDS_MIGRATION}) + make_interval(days => ${DAYS})
        order by t.id limit ${batch}`,
      { name: 'specs.comments.labelled_threads' },
    )
    const byOrg = new Map<string, Array<{ id: string; kind: KindOfReview }>>()
    for (const t of due) {
      const kind = kindOfLabel(t.body)
      if (kind) byOrg.set(t.orgId, [...(byOrg.get(t.orgId) ?? []), { id: t.id, kind }])
    }
    for (const [orgId, threads] of byOrg) {
      out.threads += threads.length
      const set = await db.withOrg(
        orgId,
        (tx) => tx.named('specs.comments.kinds_from_labels')<{ id: string }>`
          update spec_comment_threads t set kind = l.kind
          from jsonb_to_recordset(${{ threads }}::jsonb -> 'threads') as l(id uuid, kind text)
          where t.org_id = ${tx.orgId} and t.id = l.id and t.kind is null and t.kind_set_at is null
          returning t.id`,
        { name: KINDS_FROM_LABELS_JOB },
      )
      out.set += set.length
    }
    if (due.length < batch) return out
    after = due[due.length - 1]!.id
  }
}

/** `specs.comments.kinds_from_labels`, daily. */
export function registerKindsFromLabelsJob(registry: JobRegistry): void {
  if (registry.has(KINDS_FROM_LABELS_JOB)) return
  registry.register(KINDS_FROM_LABELS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await kindsFromLabels(ctx.db)
      if (done.threads > 0) ctx.log.info('Kinds read from the labels of old comments', { event: KINDS_FROM_LABELS_JOB, threads: done.threads, set: done.set })
    },
  })
}
