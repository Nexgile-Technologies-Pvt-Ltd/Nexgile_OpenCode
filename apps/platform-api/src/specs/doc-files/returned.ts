/**
 * Comments and tracked changes of a Word file that came back (SGN-3.3; the routes are in `returned-routes.ts`).
 *
 * `readReturnedFile` reads the file in the maker's process (`doc-files/word-returned.ts`), finds each of its items in the
 * documents as they are now (`returned-places.ts`) and answers a list. It writes nothing, and the file is not kept: the
 * page sends back what a person confirmed, and `addReturnedItems` adds it.
 *
 * - Nothing is added twice. Each item has a key made of what it says, which its comment or suggestion keeps
 *   (`source_ref.wordKey`), also once it was answered, decided or deleted. The document's own comments and suggestions,
 *   which a file made with them has too, are known by their author and time.
 * - Nothing is lost. An item whose text is gone is added to the whole document with the words it was on, and a change that
 *   no suggestion can hold is written down as a comment, such as one in the text that another suggestion adds.
 * - Names in the file are texts. What is added is written by the person who brings it, "from <name> in Word", and a mention
 *   in the file mentions nobody.
 */
import { join } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import {
  COMMENT_LIMITS,
  COMMENT_MENTION,
  RETURNED_FILE_LIMITS,
  type AddedReturnedItem,
  type CommentAnchor,
  type ReturnedAnswer,
  type ReturnedDocument,
  type ReturnedFileAnswer,
  type ReturnedFileRefusal,
  type ReturnedItem,
  type ReturnedItemInput,
  type SuggestionSourceRef,
} from '@nexgile/platform-client'
import { NAMED_PASSWORD, namedPasswordLines } from '@nexgile/shared/artifacts/secret-check'
import { commentAuthor } from '@nexgile/shared/specs/comment-author'
import { placedTexts, type PlacedText } from '@nexgile/spec-editor'
import { inMakerFolder, MakerFailed, runMaker, type RunMakerOptions } from '../../doc-files/run-maker.ts'
import type { ReturnedAnswer as FileEntry, ReturnedChange, ReturnedFile, ReturnedInside, ReturnedItem as FileItem, ReturnedPerson } from '../../doc-files/word-returned.ts'
import { ApiError } from '../../http/errors.ts'
import { documentActions } from '../authz.ts'
import { readLiveDocument } from '../collab/service.ts'
import { checkBody, insertReply, insertThread, lockThreadsOf, rangeAnchor, type CommentActor, type CommentsEnv } from '../comments.ts'
import { combinedTitle, type CombinedEntry } from '../repo-sync/combined.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SuggestionsEnv } from '../suggestions.ts'
import { anchorOf, ownSuggestionId, pieces, quotable, suggestChange, textRange, type ChangeTarget, type PlacedChange } from './placed-changes.ts'
import { Places, type Placed } from './returned-places.ts'
import type { Translate } from './words.ts'

export interface ReturnedEnv {
  db: Db
  comments: CommentsEnv
  suggestions: SuggestionsEnv
  t: Translate
  /** Tests only. */
  maker?: RunMakerOptions
}

/** A file is of a much older version when this share of its text blocks is not in the document any more, of at least so many. */
const MUCH_OLDER = { share: 0.4, blocks: 5 } as const

const refused = (reason: ReturnedFileRefusal) => new ApiError('word_file_refused', undefined, { details: { reason } })
const squash = (text: string) => text.replace(/\s+/g, ' ').trim()
/** A name as `word-returned.ts` reads it. */
const nameOf = (label: string) => squash(label).slice(0, 200).trim()
const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const minute = (at: string | Date) => Math.floor(new Date(at).getTime() / 60_000)

/** The keys of a document's items: what an item says and when, and which one it is among equal ones. */
class Keys {
  private readonly seen = new Map<string, number>()

  of(kind: string, entry: { author: string; at: string | null; text: string }, words: string): string {
    // Word keeps the minute of a time only
    const says = JSON.stringify([kind, entry.author, entry.at === null ? null : minute(entry.at), squash(entry.text), squash(words)])
    const n = this.seen.get(says) ?? 0
    this.seen.set(says, n + 1)
    return sha256(`${says}${n}`).slice(0, 32)
  }
}

// ── what the document holds already ─────────────────────────────────────────

interface KnownComment {
  threadId: string
  at: Date
  text: string
}

/** The comments and suggestions of a document, as a file that was made from it shows them. */
class Known {
  /** Keys of what was brought back before, with the thread of a comment. */
  private readonly keys = new Map<string, string | null>()
  private readonly comments = new Map<string, KnownComment[]>()
  /** The suggestions by their minute and author, and whether one of them is still open. */
  private readonly changes = new Map<string, boolean>()

  static async read(tx: OrgTx, documentId: string, t: Translate): Promise<Known> {
    interface Row {
      authorUserId: string | null
      authorName: string | null
      source: string
      sourceRef: SuggestionSourceRef | null
      createdAt: Date
    }
    const known = new Known()
    const author = (r: Row) => nameOf(commentAuthor({ ...r, sourceRef: r.sourceRef ?? {} }, t))
    const comments = await tx.named('specs.returned_files.comments')<Row & { threadId: string; body: string }>`
      select c.thread_id as "threadId", c.author_user_id as "authorUserId", u.display_name as "authorName", c.source, c.source_ref as "sourceRef", c.body, c.created_at as "createdAt"
      from spec_comment_threads th join spec_comments c on c.org_id = th.org_id and c.thread_id = th.id left join users u on u.id = c.author_user_id
      where th.org_id = ${tx.orgId} and th.document_id = ${documentId} order by c.seq`
    for (const r of comments) {
      if (r.sourceRef?.wordKey) known.keys.set(r.sourceRef.wordKey, r.threadId)
      const theirs = known.comments.get(author(r)) ?? []
      theirs.push({ threadId: r.threadId, at: r.createdAt, text: squash(r.body.replace(COMMENT_MENTION, '@$1')) })
      known.comments.set(author(r), theirs)
    }
    const suggestions = await tx.named('specs.returned_files.suggestions')<Row & { open: boolean }>`
      select s.status = 'pending' as open, s.author_user_id as "authorUserId", u.display_name as "authorName", s.source, s.source_ref as "sourceRef", s.created_at as "createdAt"
      from spec_suggestions s left join users u on u.id = s.author_user_id where s.org_id = ${tx.orgId} and s.document_id = ${documentId}`
    for (const r of suggestions) {
      if (r.sourceRef?.wordKey) known.keys.set(r.sourceRef.wordKey, null)
      const says = `${minute(r.createdAt)} ${author(r)}`
      known.changes.set(says, r.open || known.changes.get(says) === true)
    }
    return known
  }

  hasKey = (key: string): boolean => this.keys.has(key)

  /** The thread a comment or an answer of the file is in already. */
  threadOf(entry: FileEntry, key: string): string | null {
    const brought = this.keys.get(key)
    if (brought) return brought
    const theirs = this.comments.get(entry.author) ?? []
    const text = squash(entry.text)
    const at = theirs.findIndex((c) => {
      if (entry.at !== null && Math.floor(c.at.getTime() / 1000) === Math.floor(new Date(entry.at).getTime() / 1000)) return true
      // Word drops the seconds, and another program may write the time of its own zone
      const apart = entry.at === null ? 0 : Math.abs(minute(entry.at) - minute(c.at))
      return c.text !== '' && text.includes(c.text) && apart % 15 === 0 && apart <= 26 * 60
    })
    // each of them is in the file once
    return at < 0 ? null : theirs.splice(at, 1)[0]!.threadId
  }

  hasChange = (change: ReturnedChange, key: string): boolean => this.keys.has(key) || this.suggestion(change) !== null

  /** What became of the suggestion that a person of the file made: null when the document has none. */
  suggestion(by: ReturnedPerson): 'open' | 'decided' | null {
    const open = by.at === null ? undefined : this.changes.get(`${minute(by.at)} ${by.author}`)
    return open === undefined ? null : open ? 'open' : 'decided'
  }

  /**
   * A change in the text that somebody else added. Where that is no suggestion of the document, both came in Word: what the
   * second one took out again was never in the document.
   */
  settled(item: FileItem): FileItem[] {
    if (item.kind === 'comment' || !item.inside || this.suggestion(item.inside)) return [item]
    return item.text === '' ? [] : [{ ...item, kind: 'insert', words: '', inside: null }]
  }
}

// ── reading a file ──────────────────────────────────────────────────────────

interface DocumentRow extends CombinedEntry {
  specTitle: string | null
}

/**
 * One file is read at a time by a process of the service, because one may take most of a gigabyte (files.ts does the
 * same). It takes a second at most for an ordinary file, so the next ones wait for their turn, but not for long.
 */
let turn: Promise<unknown> = Promise.resolve()
const WAIT_MS = 30_000

export async function inTurn<T>(use: () => Promise<T>, waitMs: number = WAIT_MS): Promise<T> {
  const before = turn
  const mine = Promise.withResolvers<void>()
  turn = before.then(() => mine.promise)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(resolve, waitMs, 'late')))
    if ((await Promise.race([before, late])) === 'late') throw new ApiError('unavailable')
    return await use()
  } finally {
    clearTimeout(timer)
    mine.resolve()
  }
}

async function readFile(env: ReturnedEnv, body: ReadableStream<Uint8Array> | null): Promise<ReturnedFile> {
  return inMakerFolder(async (folder) => {
    await Bun.write(join(folder, 'in'), new Response(body))
    const answer = await inTurn(() => runMaker<true>(folder, 'returned', env.maker)).catch((err: unknown) => {
      // a file that ends the process is refused, not tried again
      if (err instanceof MakerFailed) throw refused(err.reason === 'failed' ? 'unreadable' : 'too_large')
      throw err
    })
    if ('refused' in answer) throw refused(answer.refused as ReturnedFileRefusal)
    return (await Bun.file(join(folder, 'out')).json()) as ReturnedFile
  })
}

/** What a returned file says about the documents it was made from, for a person who looks at `documentId`. */
export async function readReturnedFile(env: ReturnedEnv, orgId: string, userId: string, documentId: string, body: ReadableStream<Uint8Array> | null): Promise<ReturnedFileAnswer> {
  const file = await readFile(env, body)
  const unknown = file.documents.length === 0
  const named = unknown ? [{ index: null, id: documentId, revision: null }] : file.documents
  const home = named.find((d) => d.id === documentId) ?? named[0]!
  const itemsOf = new Map<string, FileItem[]>([[home.id, []]])
  for (const item of file.items) {
    const block = item.span ? file.blocks[item.span.block]! : null
    const number = (block?.mark ?? block?.after)?.document
    // what stands on a title or on a text of nobody is the first document's
    const { id } = (number === undefined ? undefined : named.find((d) => d.index === number)) ?? home
    itemsOf.set(id, [...(itemsOf.get(id) ?? []), item])
  }

  const documents: ReturnedDocument[] = []
  let hidden = 0
  for (const [id, items] of itemsOf) {
    const { index, revision } = named.find((d) => d.id === id)!
    const read = await env.db.withOrg(
      orgId,
      async (tx) => {
        const actions = await documentActions(tx, { userId }, id)
        const row = actions.includes('document.comment') ? await documentRow(tx, id) : null
        return row && { row, maySuggest: actions.includes('document.suggest'), known: await Known.read(tx, id, env.t) }
      },
      { userId, name: 'specs.returned_files.read' },
    )
    const answer = read && (await documentAnswer(env, orgId, file, { index, revision, items, ...read }))
    if (answer) documents.push(answer)
    else hidden += items.length
  }
  return { madeFrom: unknown ? 'unknown' : home.id === documentId ? 'this' : 'other', documents, hidden, formatting: file.formatting }
}

async function documentRow(tx: OrgTx, id: string): Promise<DocumentRow | null> {
  const [row] = await tx.named('specs.returned_files.document')<DocumentRow>`
    select d.id, d.spec_id as "specId", d.kind, d.title, d.name, d.revision::float8 as revision, d.lock = 'approved' as approved, s.title as "specTitle"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${id} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return row ?? null
}

/** An item with its range, before the range is an anchor. */
interface Draft {
  item: Omit<ReturnedItem, 'anchor' | 'now'>
  range: { from: number; to: number } | null
  /** The text of the paragraph as it is now. */
  now: string | null
}

async function documentAnswer(
  env: ReturnedEnv,
  orgId: string,
  file: ReturnedFile,
  of: { index: number | null; revision: number | null; items: readonly FileItem[]; row: DocumentRow; maySuggest: boolean; known: Known },
): Promise<ReturnedDocument | null> {
  const { row, known } = of
  const read = env.comments.readLiveDocument ?? readLiveDocument
  const found = await read(orgId, row.id, ({ doc, adapter, kind }) => {
    const live = placedTexts(adapter.read(doc, kind))
    const { places, index } = placesIn(live, file, of.index)
    const keys = new Keys()
    let already = 0
    const drafts = of.items.flatMap((item) => known.settled(item)).flatMap((item): Draft[] => {
      const placed = item.kind !== 'comment' && item.inside ? (places.accepted(item) ?? inSuggestion(item.inside, known)) : places.place(item, file.blocks)
      const made = item.kind === 'comment' ? commentDrafts(item, placed, keys, known) : changeDraft(item, placed, keys, known, of.maySuggest)
      already += (item.kind === 'comment' ? 1 + item.answers.length : 1) - made.reduce((n, d) => n + 1 + d.item.answers.length, 0)
      return made
    })
    const anchors = adapter.anchorsAt(doc, kind, drafts.flatMap((d) => d.range ?? []))
    let next = 0
    const items = drafts.map(({ item, range, now }): ReturnedItem => {
      const anchor = range ? anchorOf(anchors[next++]!) : null
      // a comment stands on words
      const usable = item.as === 'suggestion' || anchor?.quote ? anchor : null
      return { ...item, anchor: usable, now: (item.place === 'unsure' && now?.slice(0, RETURNED_FILE_LIMITS.wordsChars)) || null }
    })
    const marks = file.marks.filter((m) => m.document === index)
    return { items, already, blocks: places.total, changedBlocks: places.changed, untracked: marks.filter((m) => m.changed).length + takenOut(marks, live, of.revision === row.revision) }
  })
  if (!found) return null
  return {
    documentId: row.id,
    kind: row.kind as ReturnedDocument['kind'],
    title: (row.specTitle === null ? combinedTitle(row) : `${row.specTitle}: ${combinedTitle(row)}`).slice(0, 300),
    revision: of.revision,
    currentRevision: row.revision,
    // a file that does not name its document has text of its own, such as its title
    muchOlder: of.index !== null && found.blocks >= MUCH_OLDER.blocks && found.changedBlocks >= found.blocks * MUCH_OLDER.share,
    ...found,
  }
}

/** The document beside its text in the file; in a file that lost its properties, beside the text most like it. */
function placesIn(live: readonly PlacedText[], file: ReturnedFile, index: number | null): { places: Places; index: number } {
  const numbers = index === null ? [...new Set(file.marks.map((m) => m.document))] : [index]
  const all = (numbers.length > 0 ? numbers : [0]).map((n) => ({ places: new Places(live, file, n), index: n }))
  return all.reduce((best, one) => (one.places.total - one.places.changed > best.places.total - best.places.changed ? one : best))
}

/**
 * How many blocks of ours are not in the file any more: each has a number, and one that is taken out with "Track changes" on
 * stays in the file. Of an older version only the numbers that are left out are known, and not which of them no file shows.
 */
function takenOut(marks: ReturnedFile['marks'], live: readonly PlacedText[], isSameVersion: boolean): number {
  const there = new Set(marks.map((m) => m.place))
  if (isSameVersion) return live.filter((b, place) => !b.hidden && !there.has(place)).length
  return there.size === 0 ? 0 : Math.max(0, Math.max(...there) + 1 - there.size - live.filter((b) => b.hidden).length)
}

/** A comment with its answers; the answers that are new when the comment is in the document already. */
function commentDrafts(item: Extract<FileItem, { kind: 'comment' }>, placed: Placed, keys: Keys, known: Known): Draft[] {
  const written = [item, ...item.answers].map((entry, i) => {
    const key = keys.of(i === 0 ? 'comment' : 'answer', entry, i === 0 ? item.words : item.text)
    return { key, author: entry.author, at: entry.at, text: entry.text, threadId: known.threadOf(entry, key) }
  })
  const threadId = written.find((e) => e.threadId !== null)?.threadId ?? null
  const fresh = written.filter((e) => e.threadId === null && e.text !== '').map(({ threadId: _, ...answer }): ReturnedAnswer => answer)
  const rest = { place: placed.place, paragraph: null, resolved: item.resolved, as: 'comment' as const }
  if (threadId !== null) {
    const words = item.text.slice(0, RETURNED_FILE_LIMITS.wordsChars)
    return fresh.map((answer) => ({ item: { ...rest, ...answer, kind: 'answer', place: 'found', words, answers: [], threadId }, range: null, now: null }))
  }
  const [first, ...answers] = fresh
  if (!first) return []
  return [{ item: { ...rest, ...first, kind: 'comment', words: item.words.slice(0, RETURNED_FILE_LIMITS.wordsChars), answers: answers.slice(0, COMMENT_LIMITS.commentsPerThread - 1), threadId: null }, range: quotable(placed.range), now: placed.block?.text ?? null }]
}

/** A change in the text of a suggestion of ours that was not accepted. */
const inSuggestion = (by: ReturnedPerson, known: Known): Placed => ({ place: known.suggestion(by) === 'open' ? 'found' : 'gone', range: null, words: false, block: null })

function changeDraft(change: ReturnedChange, placed: Placed, keys: Keys, known: Known, maySuggest: boolean): Draft[] {
  const key = keys.of(change.kind, change, change.words)
  if (known.hasChange(change, key)) return []
  const { block } = placed
  const beside = change.paragraph === 'after' || change.paragraph === 'before'
  const suggestion =
    maySuggest &&
    placed.place !== 'gone' &&
    placed.words &&
    block !== null &&
    // whole paragraphs may stand beside a block of code, and the block may go as a whole
    (block.suggestions || (block.textual && block.topLevel && change.paragraph !== null)) &&
    !change.cut &&
    !change.row &&
    !isOfParagraphs(change.paragraph) &&
    change.words.length <= RETURNED_FILE_LIMITS.wordsChars &&
    // a new line of a list, a table or a quote is no block of the document
    (!beside || block.topLevel) &&
    (!change.paragraph || block.text !== '')
  const { kind, author, at, text, paragraph } = change
  return [
    {
      item: { key, kind, author, at, text, words: change.words.slice(0, RETURNED_FILE_LIMITS.wordsChars), answers: [], paragraph, threadId: null, place: placed.place, resolved: false, as: suggestion ? 'suggestion' : 'comment', ...(change.inside && !block ? { inSuggestion: around(change.inside, change.words || text) } : {}) },
      range: suggestion && !change.paragraph ? placed.range : change.paragraph ? textRange(block) : (quotable(placed.range) ?? textRange(block)),
      now: block?.text ?? null,
    },
  ]
}

/** What is said of a paragraph, and is no text for it. */
const isOfParagraphs = (paragraph: ReturnedChange['paragraph']): paragraph is Exclude<ReturnedChange['paragraph'], PlacedChange['paragraph']> => paragraph === 'split' || paragraph === 'joined' || paragraph === 'note' || paragraph === 'picture'

/** What a change in another one's text is in, as it was. */
const around = ({ before, after }: ReturnedInside, words: string): string => {
  const room = RETURNED_FILE_LIMITS.wordsChars - before.length - after.length - 1
  return `${before}${words.length > room ? `${words.slice(0, room)}…` : words}${after}`.trim()
}

// ── adding what a person confirmed ──────────────────────────────────────────

/** Adds the items, each of them whole or not at all, in their order. */
export async function addReturnedItems(env: ReturnedEnv, orgId: string, actor: SpecsChangeActor, documentId: string, items: readonly ReturnedItemInput[]): Promise<AddedReturnedItem[]> {
  const { known, maySuggest } = await env.db.withOrg(
    orgId,
    async (tx) => ({ known: await broughtKeys(tx, documentId), maySuggest: (await documentActions(tx, actor, documentId)).includes('document.suggest') }),
    { userId: actor.userId, name: 'specs.returned_files.known' },
  )
  const targets = await targetsOf(env, orgId, documentId, items)
  const out: AddedReturnedItem[] = []
  for (const [i, item] of items.entries()) {
    const answer = (outcome: AddedReturnedItem['outcome'], made: Partial<AddedReturnedItem> = {}) => out.push({ key: item.key, outcome, threadId: null, suggestionId: null, failure: null, ...made })
    if (known.has(item.key)) {
      answer('already')
      continue
    }
    known.add(item.key)
    try {
      const target = targets[i] ?? null
      const suggestionId = item.as === 'suggestion' && maySuggest && target ? await addSuggestion(env, orgId, actor, documentId, item, target) : null
      if (suggestionId) answer('added', { suggestionId })
      else {
        // what a suggestion cannot hold after all is a comment on the text around it
        const threadId = await addComment(env, orgId, actor, documentId, item.as === 'suggestion' ? { ...item, anchor: target?.around ?? null } : item)
        if (threadId) answer('added', { threadId })
        else answer('already')
      }
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) throw err
      if (err.code === 'conflict') answer('already')
      else answer('failed', { failure: err.code === 'secret_in_comment' ? 'secret' : err.code.startsWith('personal_data') ? 'personal_data' : err.code === 'limit_reached' ? 'limit' : 'refused' })
    }
  }
  return out
}

/** The keys of all that was brought back into a document. */
async function broughtKeys(tx: OrgTx, documentId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.returned_files.keys')<{ key: string }>`
    select c.source_ref ->> 'wordKey' as key from spec_comment_threads th join spec_comments c on c.org_id = th.org_id and c.thread_id = th.id
    where th.org_id = ${tx.orgId} and th.document_id = ${documentId} and c.source_ref ? 'wordKey'
    union all
    select source_ref ->> 'wordKey' from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and source_ref ? 'wordKey'`
  return new Set(rows.map((r) => r.key))
}

/** The places of the suggestions among `items`; null for one whose text is not what the person saw. */
async function targetsOf(env: ReturnedEnv, orgId: string, documentId: string, items: readonly ReturnedItemInput[]): Promise<(ChangeTarget | null)[]> {
  if (!items.some((item) => item.as === 'suggestion')) return []
  const read = env.suggestions.readLiveDocument ?? readLiveDocument
  const found = await read(orgId, documentId, ({ doc, adapter, kind }) => {
    const live = placedTexts(adapter.read(doc, kind))
    return items.map((item): ChangeTarget | null => {
      if (item.as !== 'suggestion' || !item.anchor) return null
      const { start, end, quote } = item.anchor
      const range = adapter.resolveAnchor(doc, kind, { start, end, quote: quote ?? { exact: '', prefix: '', suffix: '' } })
      if (!range || range.to - range.from > 2 * COMMENT_LIMITS.quoteExact) return null
      const [now] = adapter.anchorsAt(doc, kind, [{ from: range.from, to: Math.min(range.to, range.from + COMMENT_LIMITS.quoteExact) }])
      if (now!.quote.exact !== (quote?.exact ?? '')) return null
      const index = live.findLastIndex((b) => b.positions[0]! <= range.from)
      const block = live[index]
      if (!block) return null
      const whole = textRange(block)
      return { block: { text: block.text, index, topLevel: block.topLevel }, around: whole ? anchorOf(adapter.anchorsAt(doc, kind, [whole])[0]!) : null }
    })
  })
  if (!found) throw new ApiError('not_found')
  return found
}

const writtenIn = (actor: SpecsChangeActor, item: { author: string; at: string | null; key: string }) => ({ ...actor, word: { author: item.author, at: item.at, key: item.key } })

/** The suggestion's id; null when the document cannot hold it as a suggestion. */
async function addSuggestion(env: ReturnedEnv, orgId: string, actor: SpecsChangeActor, documentId: string, item: ReturnedItemInput, target: ChangeTarget): Promise<string | null> {
  const { paragraph } = item
  if (isOfParagraphs(paragraph)) return null
  return suggestChange(env.suggestions, orgId, writtenIn(actor, item), documentId, { ...item, paragraph, id: ownSuggestionId(documentId, item.key), kind: item.kind as 'insert' | 'delete' | 'replace', anchor: item.anchor! }, target)
}

/** The thread's id; null when the item is in the document already. */
async function addComment(env: ReturnedEnv, orgId: string, actor: SpecsChangeActor, documentId: string, item: ReturnedItemInput): Promise<string | null> {
  const ids = { document_id: documentId }
  const entries = [{ ...item, text: bodyOf(item, env.t) }, ...item.answers].map((entry) => {
    const text = entry.text.replace(COMMENT_MENTION, '@$1').trim()
    checkBody(env.comments, text, ids)
    // somebody else wrote it: a line such as "Password: …" is more than an example here
    if (namedPasswordLines(text.split('\n')).length > 0) throw new ApiError('secret_in_comment', undefined, { details: { rule: NAMED_PASSWORD.id } })
    return { author: writtenIn(actor, entry), key: entry.key, bodies: pieces(text, COMMENT_LIMITS.bodyChars) }
  })
  let written = 0
  const thread = await env.db.withOrg(
    orgId,
    async (tx) => {
      await lockThreadsOf(tx, documentId)
      const known = await broughtKeys(tx, documentId)
      if (known.has(item.key)) return null
      let threadId = item.kind === 'answer' ? await threadIn(tx, documentId, item.threadId) : null
      for (const { author, key, bodies } of entries) {
        if (known.has(key)) continue
        for (const body of bodies) {
          if (threadId === null) threadId = (await insertThread(env.comments, tx, author as CommentActor, documentId, { anchor: commentAnchor(item), body, mentions: [] })).id
          else await insertReply(env.comments, tx, author as CommentActor, threadId, { body, mentions: [] })
          written++
        }
      }
      return threadId
    },
    { userId: actor.userId, name: 'specs.returned_files.comment' },
  )
  if (thread) env.comments.metrics.created.inc({ source: actor.source }, written)
  return thread
}

async function threadIn(tx: OrgTx, documentId: string, threadId: string | null): Promise<string> {
  const [row] = await tx.named('specs.returned_files.thread')<{ id: string }>`select id from spec_comment_threads where org_id = ${tx.orgId} and document_id = ${documentId} and id = ${threadId}::uuid`
  if (!row) throw new ApiError('not_found')
  return row.id
}

const commentAnchor = ({ anchor }: ReturnedItemInput): CommentAnchor => (anchor?.quote ? rangeAnchor({ ...anchor, quote: anchor.quote }) : { type: 'document' })

function bodyOf(item: ReturnedItemInput, t: Translate): string {
  if (!item.inSuggestion) return said(item, t)
  return `${said(item, t)}\n${t('specs.docFiles.returned.comment.inSuggestion', { text: squash(item.inSuggestion) })}`
}

function said(item: ReturnedItemInput, t: Translate): string {
  const words = squash(item.words)
  if (item.paragraph === 'split') return t(item.text ? 'specs.docFiles.returned.comment.splitWith' : 'specs.docFiles.returned.comment.split', { words, text: item.text })
  if (item.paragraph === 'joined') return t('specs.docFiles.returned.comment.joined', { words })
  if (item.paragraph === 'picture') {
    const shows = item.text || words
    if (item.kind === 'delete') return t(shows ? 'specs.docFiles.returned.comment.noPictureShows' : 'specs.docFiles.returned.comment.noPicture', { shows })
    return t(shows ? 'specs.docFiles.returned.comment.pictureShows' : 'specs.docFiles.returned.comment.picture', { shows })
  }
  if (item.paragraph === 'note') return t('specs.docFiles.returned.comment.note', { text: item.text })
  switch (item.kind) {
    case 'insert':
      return t('specs.docFiles.returned.comment.insert', { text: item.text })
    case 'delete':
      // rows of a table, each on a line of its own
      return t('specs.docFiles.returned.comment.delete', { words: item.words.split('\n').map(squash).filter(Boolean).join('\n') })
    case 'replace':
      return t('specs.docFiles.returned.comment.replace', { words, text: item.text })
    case 'answer':
      return item.text
    case 'comment': {
      // the words it was on, unless it stands on them again
      const on = squash(item.anchor?.quote?.exact ?? '')
      return words === '' || on === words || (on.length >= COMMENT_LIMITS.quoteExact - 100 && words.startsWith(on)) ? item.text : `${t('specs.docFiles.returned.comment.words', { words })}\n${item.text}`
    }
  }
}
