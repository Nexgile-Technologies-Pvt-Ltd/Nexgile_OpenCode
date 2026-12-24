/**
 * SRC-18 (#921): what somebody changed in the text of a page that we published in Confluence comes back into its document.
 *
 * Before a page is written, and once a day, its version there is compared with the one that we wrote. When somebody else
 * wrote one since, both texts are read there and compared (`doc-files/page-edits.ts`, in the file maker's process), and each
 * change becomes, once:
 *
 * - **a suggestion** at its paragraph, where the document can be edited;
 * - **a comment** at its paragraph that asks to open the phase again, where the document is approved. Once the phase is open
 *   again, it becomes a suggestion, and the comment is resolved;
 * - **one comment** on the document that quotes all changes without a place in it: the paragraph is gone or says something
 *   else now, or they are on the page of the spec, or in the lines above the text.
 *
 * As long as one of them is open, nothing of the spec is published (`waits`), for `PUBLISHING_LIMITS.editDays` days at most. A page
 * of which everything was accepted says already what the document says, and stays as it is until a newer version is
 * approved (`keep`). Any other is written again (`decided`), which takes back what was refused.
 *
 * Nobody is named: Confluence says who changed the page, and we do not take it over.
 */
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { COMMENT_MENTION, PUBLISHING_LIMITS, type CommentAnchor } from '@nexgile/platform-client'
import { placedTexts, placeFingerprint, type PlacedText } from '@nexgile/spec-editor'
import { squashed, type PageEdit, type PageEdits } from '../../doc-files/page-edits.ts'
import { inMakerFolder, MakerFailed, runMaker } from '../../doc-files/run-maker.ts'
import type { ReturnedBlock, ReturnedChange } from '../../doc-files/word-returned.ts'
import { ApiError } from '../../http/errors.ts'
import { readLiveDocument } from '../collab/service.ts'
import { checkBody, insertThread, resolveAnsweredThread, type CommentsEnv } from '../comments.ts'
import { anchorOf, atEdge, ownSuggestionId, quotable, suggestChange, textRange, type ChangeTarget, type NewBlock, type PlacedAnchor, type PlacedChange } from '../doc-files/placed-changes.ts'
import { Places } from '../doc-files/returned-places.ts'
import type { Translate } from '../doc-files/words.ts'
import { withdrawSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import type { ConfluencePages, PageThere } from './confluence.ts'
import { dayOf } from './content.ts'
import { deleteEdits, editsOf, editSuggested, insertEdits, isApproved, pageSeen, standsFor, suggestionsThere, type EditRow } from './edit-store.ts'
import type { PublishEnv, PublishTask } from './publish.ts'
import type { ApprovedPhase, PageRow } from './store.ts'

export const PUBLISHED_EDITS_FLAG = 'specs.published_edits'

export interface EditsEnv {
  suggestions: SuggestionsEnv
  comments: CommentsEnv
}

/** A page that is there, and what we know of it. */
export interface PageToLookAt {
  row: PageRow
  there: PageThere
  phase: ApprovedPhase | null
}

export interface Looked {
  /** Until when, at the latest, somebody has to decide before anything is written; null: nobody has to. */
  waits: Date | null
  /** The rows of the pages that say already what was accepted. */
  keep: ReadonlySet<string>
  /** A page has to be written again because of what was decided. */
  decided: boolean
  /** Changes that nobody decided in time, and that are written over. */
  overdue: number
  /** What was made of the changes that are new. */
  suggestions: number
  comments: number
}

/** Changes of one page that become suggestions of their own, or comments at their paragraph, in one look; the rest is one comment, which quotes some. */
export const PAGE_EDITS_TOLD = { suggestions: 50, comments: 20, quotes: 8 } as const
const QUOTE_CHARS = 200
const DAY_MS = 86_400_000

/** One change, as it is told. */
interface Edit {
  /** The same change of the same version of ours has the same key. */
  key: string
  said: { what: 'changed' | 'removed' | 'added' | 'title'; before: string; after: string } | { what: 'unknown' } | { what: 'more'; count: number }
  /** What it does to the text; null for the title and for what cannot be told. */
  change: (Omit<PageEdit, 'as'> & { blocks: NewBlock[]; top: boolean }) | null
}

/** Where a change goes in the document as it is now. */
interface Spot {
  /** The words, or the paragraph, for a comment. */
  at: PlacedAnchor
  /** Null when no suggestion can say it there. */
  suggestion: { change: Omit<PlacedChange, 'id'>; target: ChangeTarget } | null
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Whether a version there is one that we wrote, though its answer never came: people write no such message. */
export function isOurs(t: Translate, message: string): boolean {
  const [before, after] = t('specs.publishing.page.change', { version: '#' }).split('#') as [string, string]
  return message === t('specs.publishing.page.changeSpec') || new RegExp(`^${escaped(before)}\\d+${escaped(after)}$`).test(message)
}

export class PublishedEdits {
  private readonly out = { suggestions: 0, comments: 0 }
  private person: string | null = null

  constructor(
    private readonly env: PublishEnv & { edits: EditsEnv },
    private readonly task: Pick<PublishTask, 'orgId' | 'subject' | 'signal'>,
    private readonly writer: Pick<ConfluencePages, 'text'>,
    private readonly t: Translate,
  ) {}

  async look(pages: readonly PageToLookAt[]): Promise<Looked> {
    const { inTx } = this
    const changed = pages.filter(({ row, there }) => row.contentHash !== null && row.externalVersion !== String(there.version) && !isOurs(this.t, there.message))
    const keep = new Set<string>()
    let waits = null as Date | null
    let decided = false
    let overdue = 0
    for (const page of changed) {
      const { row, phase } = page
      const { known, approved } = await inTx('edits', async (tx) => ({ known: await editsOf(tx, [row.id]), approved: phase === null || (await isApproved(tx, phase.documentId)) }))
      const read = row.seenVersion !== String(page.there.version) || (!approved && known.some((e) => isAlone(e, known)))
      const now = read ? await this.compare(page, known, approved) : known
      const open = now.filter((e) => e.state === 'open')
      const until = open[0] && new Date(open[0].foundAt.getTime() + PUBLISHING_LIMITS.editDays * DAY_MS)
      if (until && until.getTime() > this.env.now()) waits = waits && waits > until ? waits : until
      else if (now.length > 0 && now.every((e) => e.state === 'accepted') && row.versionId === (phase?.versionId ?? null)) keep.add(row.id)
      else if (now.length > 0) {
        decided = true
        overdue += open.length
      }
    }
    return { waits, keep, decided, overdue, ...this.out }
  }

  private inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => this.env.db.withOrg(this.task.orgId, work, { name: `specs.publishing.${name}` })

  /** The document that a page is about; what is said of the page of the spec goes to its first. */
  private documentOf = ({ phase }: PageToLookAt): string => (phase ?? this.task.subject.phases[0]!).documentId

  private async actor(row: PageRow): Promise<SuggestionActor> {
    this.person ??= await this.inTx('stands_for', (tx) => standsFor(tx, this.task.subject.project.id))
    return { userId: this.person, source: 'automation', sourceRef: `published-page:${row.id}`, sourceDetails: { automationName: 'Confluence', publishedPage: true } }
  }

  /** Reads both texts there, tells what is new, takes back what is not on the page any more, and answers what is known then. */
  private async compare(page: PageToLookAt, known: readonly EditRow[], approved: boolean): Promise<EditRow[]> {
    const { row } = page
    const now = await this.writer.text(row.externalId, null)
    // the next run finds out that it is gone
    if (!now) return [...known]
    const { edits, blocks } = await this.editsOn(page, now)
    const keys = new Set(edits.map((e) => e.key))
    await this.settle(page, known, known.filter((e) => !keys.has(e.key)))

    const byKey = new Map(known.map((e) => [e.key, e]))
    const fresh = edits.filter((e) => !byKey.has(e.key))
    const again = approved ? [] : edits.filter((e) => byKey.has(e.key) && isAlone(byKey.get(e.key)!, known))
    if (fresh.length + again.length > 0) {
      const spots = page.phase ? await this.place(page.phase.documentId, blocks, [...fresh, ...again]) : []
      await this.tell(page, now.url, fresh.map((edit, i) => ({ edit, spot: spots[i] ?? null })), approved)
      for (const [i, edit] of again.entries()) await this.reopened(page, now.url, edit, spots[fresh.length + i] ?? null, byKey.get(edit.key)!)
    }
    return this.inTx('edits_seen', async (tx) => {
      await pageSeen(tx, row.id, String(now.version))
      return editsOf(tx, [row.id])
    })
  }

  /** What is different between the page as we wrote it and as it is now. */
  private async editsOn(page: PageToLookAt, now: PageThere & { storage: string }): Promise<{ edits: Edit[]; blocks: string[] }> {
    const { row } = page
    const key = (...what: unknown[]) => new Bun.CryptoHasher('sha256').update(JSON.stringify([row.id, row.externalVersion, ...what])).digest('hex')
    const published = await this.writer.text(row.externalId, Number(row.externalVersion))
    const found = published && (await this.compared(published.storage, now.storage))
    const edits: Edit[] = []
    if (squashed(now.title) !== squashed(row.title)) edits.push({ key: key('title', now.title), said: { what: 'title', before: row.title, after: now.title }, change: null })
    if (!found) return { edits: [...edits, { key: key('unknown'), said: { what: 'unknown' }, change: null }], blocks: [] }
    const { blocks } = found
    // new paragraphs behind the same one are one change
    const groups = found.edits.reduce<PageEdit[][]>((out, e) => {
      const before = out.at(-1)?.at(-1)
      if (e.kind === 'added' && before?.kind === 'added' && before.block === e.block) out.at(-1)!.push(e)
      else out.push([e])
      return out
    }, [])
    for (const group of groups) {
      const [{ as: _as, ...e }] = group as [PageEdit]
      const change = { ...e, blocks: group.map((g) => ({ text: g.text, level: g.as?.level ?? 0 })), top: group.every((g) => g.as?.top === true) }
      const text = blocks[e.block] ?? ''
      const said =
        e.kind === 'added'
          ? { what: 'added' as const, before: '', after: short(group.map((g) => g.text).join(' ')) }
          : e.kind === 'removed'
            ? { what: 'removed' as const, before: short(text), after: '' }
            : { what: 'changed' as const, before: around(text, e.from, e.to), after: around(text.slice(0, e.from) + e.text + text.slice(e.to), e.from, e.from + e.text.length) }
      edits.push({ key: key(e.kind, e.block, e.from, e.to, change.blocks), said, change })
    }
    if (found.more > 0) edits.push({ key: key('more'), said: { what: 'more', count: found.more }, change: null })
    return { edits, blocks }
  }

  /** Null when the page cannot be read: it takes too much time or memory, or ends the process. */
  private async compared(published: string, now: string): Promise<PageEdits | null> {
    return inMakerFolder(async (folder) => {
      await Promise.all([Bun.write(join(folder, 'published'), published), Bun.write(join(folder, 'now'), now)])
      const answer = await runMaker<true>(folder, 'edits', { ...this.env.maker, signal: this.task.signal }).catch((err: unknown) => {
        if (err instanceof MakerFailed && !this.task.signal.aborted) return null
        throw err
      })
      return answer && 'ok' in answer ? ((await Bun.file(join(folder, 'out')).json()) as PageEdits) : null
    })
  }

  /** Where each change goes in the document as it is now; null for one without a place. */
  private async place(documentId: string, published: readonly string[], edits: readonly Edit[]): Promise<(Spot | null)[]> {
    const read = this.env.edits.suggestions.readLiveDocument ?? readLiveDocument
    const found = await read(this.task.orgId, documentId, ({ doc, adapter, kind }) => {
      const written = adapter.read(doc, kind)
      const own = placedTexts(written)
      const live = own.map(squashedPlace)
      const texts = ownTexts(published, live)
      const marks = texts.map(({ text }, place) => ({ document: 0, place, fingerprint: placeFingerprint(text), changed: false }))
      const places = new Places(live, { marks }, 0)
      const placed = edits.map(({ change }) => change && spotOf(change, places, live, texts, marks, (index, beside) => atEdge(written, own, index, beside)))
      const anchors = adapter.anchorsAt(doc, kind, placed.flatMap((p) => (p ? [p.range, p.words, p.whole] : [])))
      let next = 0
      return placed.map((p): Spot | null => {
        if (!p) return null
        const [range, words, whole] = [anchors[next++]!, anchors[next++]!, anchors[next++]!]
        const { index } = p
        const target = { block: { text: own[index]!.text, index, topLevel: own[index]!.topLevel }, around: anchorOf(whole), outside: true }
        return { at: anchorOf(words), suggestion: p.change && { change: { ...p.change, anchor: anchorOf(range) }, target } }
      })
    })
    if (!found) throw new ApiError('not_found')
    return found
  }

  private async tell(page: PageToLookAt, url: string | null, edits: ReadonlyArray<{ edit: Edit; spot: Spot | null }>, approved: boolean): Promise<void> {
    const loose: Edit[] = []
    let [suggested, commented] = [0, 0]
    for (const { edit, spot } of edits) {
      if (!approved && spot?.suggestion && suggested < PAGE_EDITS_TOLD.suggestions) {
        const suggestionId = await this.suggest(page, url, edit, spot.suggestion)
        if (suggestionId) {
          await this.inTx('edit_found', (tx) => insertEdits(tx, page.row.id, [{ key: edit.key, suggestionId, threadId: null }], new Date(this.env.now())))
          suggested++
          continue
        }
      }
      if (spot && commented < PAGE_EDITS_TOLD.comments) {
        await this.comment(page, url, [edit], spot.at, approved && spot.suggestion !== null)
        commented++
      } else loose.push(edit)
    }
    if (loose.length > 0) await this.comment(page, url, loose, null, false)
    this.out.suggestions += suggested
    this.out.comments += commented + (loose.length > 0 ? 1 : 0)
  }

  /** The suggestion's id; null when the document cannot hold it. */
  private async suggest(page: PageToLookAt, url: string | null, edit: Edit, { change, target }: NonNullable<Spot['suggestion']>): Promise<string | null> {
    const documentId = this.documentOf(page)
    const id = ownSuggestionId(documentId, edit.key)
    // a run that ended between the suggestion and its row
    if ((await this.inTx('suggestions_there', (tx) => suggestionsThere(tx, [id]))).has(id)) return id
    try {
      return await suggestChange(this.env.edits.suggestions, this.task.orgId, await this.actor(page.row), documentId, { ...change, id, note: [this.t('specs.publishing.edits.note'), url ?? ''].join('\n').trim() }, target)
    } catch (err) {
      if (isRefusal(err)) return null
      throw err
    }
  }

  /** A comment, and the rows of what it tells, in one transaction. */
  private async comment(page: PageToLookAt, url: string | null, edits: readonly Edit[], at: PlacedAnchor | null, reopen: boolean): Promise<void> {
    const { t } = this
    const env = this.env.edits.comments
    const found = new Date(this.env.now())
    const actor = await this.actor(page.row)
    const documentId = this.documentOf(page)
    const date = dayOf(new Date(found.getTime() + PUBLISHING_LIMITS.editDays * DAY_MS), this.task.subject)
    const quoted = edits.filter((e) => e.said.what !== 'more').slice(0, PAGE_EDITS_TOLD.quotes)
    const more = edits.length - quoted.length + edits.reduce((n, e) => n + (e.said.what === 'more' ? e.said.count - 1 : 0), 0)
    const bodyOf = (quotes: readonly string[]) =>
      [t('specs.publishing.edits.note'), ...quotes, ...(more > 0 ? [t(quotes.length > 0 ? 'specs.publishing.edits.more' : 'specs.publishing.edits.many', { count: more, number: more.toLocaleString('en-GB') })] : []), t(reopen ? 'specs.publishing.edits.reopen' : 'specs.publishing.edits.byHand', { date }), ...(url ? [`[${t('specs.publishing.edits.open')}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})`] : [])]
        .join('\n')
        .replace(COMMENT_MENTION, '@$1')
    const write = (body: string) =>
      this.inTx('comment', async (tx) => {
        checkBody(env, body, { document_id: documentId })
        const anchor = (at?.quote ? { type: 'range', start: at.start, end: at.end, quote: at.quote } : { type: 'document' }) as CommentAnchor
        const { id } = await insertThread(env, tx, actor, documentId, { anchor, body, mentions: [] })
        await insertEdits(tx, page.row.id, edits.map((e) => ({ key: e.key, suggestionId: null, threadId: id })), found)
      })
    try {
      await write(bodyOf(quoted.map((e) => this.words(e))))
    } catch (err) {
      if (!isRefusal(err)) throw err
      // it looks like it holds a credential, or personal data that the organisation wants nowhere
      await write(bodyOf([t('specs.publishing.edits.hidden')]))
    }
    env.metrics.created.inc({ source: actor.source })
  }

  private words({ said }: Edit): string {
    const { t } = this
    switch (said.what) {
      case 'changed':
        return t('specs.publishing.edits.changed', said)
      case 'removed':
        return t('specs.publishing.edits.removed', said)
      case 'added':
        return t('specs.publishing.edits.added', said)
      case 'title':
        return t('specs.publishing.edits.title', said)
      default:
        return t('specs.publishing.edits.unknown')
    }
  }

  /** The document was approved when the change was found, and can be edited now. */
  private async reopened(page: PageToLookAt, url: string | null, edit: Edit, spot: Spot | null, row: EditRow): Promise<void> {
    const suggestionId = spot?.suggestion ? await this.suggest(page, url, edit, spot.suggestion) : null
    if (!suggestionId) return
    const actor = await this.actor(page.row)
    await this.inTx('edit_suggested', async (tx) => {
      await editSuggested(tx, row.id, suggestionId)
      await resolveAnsweredThread(this.env.edits.comments, tx, actor, { threadId: row.threadId!, documentId: this.documentOf(page), note: this.t('specs.publishing.edits.suggested') })
    })
    this.out.suggestions++
  }

  /** Changes that somebody took back there: what waits for a decision goes, too. */
  private async settle(page: PageToLookAt, known: readonly EditRow[], gone: readonly EditRow[]): Promise<void> {
    if (gone.length === 0) return
    const actor = await this.actor(page.row)
    for (const e of gone) {
      if (e.state !== 'open' || !e.suggestionId || !e.authorId) continue
      await withdrawSuggestion(this.env.edits.suggestions, { ...actor, userId: e.authorId }, this.task.orgId, e.suggestionId).catch((err: unknown) => {
        // somebody decides it at this moment
        if (!isRefusal(err)) throw err
      })
    }
    const left = new Set(known.filter((e) => !gone.includes(e)).map((e) => e.threadId))
    const threads = new Set(gone.flatMap((e) => (e.state === 'open' && !e.suggestionId && e.threadId && !left.has(e.threadId) ? [e.threadId] : [])))
    await this.inTx('edits_gone', async (tx) => {
      for (const threadId of threads) await resolveAnsweredThread(this.env.edits.comments, tx, actor, { threadId, documentId: this.documentOf(page), note: this.t('specs.publishing.edits.gone') })
      await deleteEdits(tx, gone.map((e) => e.id))
    })
  }
}

/** An open comment that tells this change and no other: with the document open again, it can be a suggestion. */
const isAlone = (e: EditRow, all: readonly EditRow[]) => e.state === 'open' && !e.suggestionId && all.filter((x) => x.threadId === e.threadId).length === 1

const isRefusal = (err: unknown): err is ApiError => err instanceof ApiError && err.status < 500

const cut = (text: string, from: number, to: number) => text.slice(from, to).toWellFormed().replaceAll('\uFFFD', '')
/** The beginning of a longer text. */
const short = (text: string) => (text.length > QUOTE_CHARS ? `${cut(text, 0, QUOTE_CHARS).trimEnd()}…` : text)

/** Characters `from`..`to` of a paragraph with the words around them. */
export function around(text: string, from: number, to: number): string {
  if (text.length <= QUOTE_CHARS) return text
  const room = Math.max(20, Math.floor((QUOTE_CHARS - (to - from)) / 2))
  // whole words, where they are not too long for that
  const back = from - room <= 0 ? 0 : text.indexOf(' ', from - room) + 1
  const start = back > 0 && back <= from ? back : Math.max(0, from - room)
  const end = to + room >= text.length ? text.length : text.lastIndexOf(' ', to + room)
  const stop = Math.min(end >= to ? end : Math.min(text.length, to + room), start + 2 * QUOTE_CHARS)
  return `${start > 0 ? '…' : ''}${cut(text, start, stop)}${stop < text.length ? '…' : ''}`
}

// ── the page beside the document ─────────────────────────────────────────────

/** A block of the document as `page-edits.ts` has the text of a page: white space is one space, and pictures are no text. */
export function squashedPlace(block: PlacedText): PlacedText {
  if (!block.textual) return { ...block, fingerprint: placeFingerprint(squashed(block.text)), text: squashed(block.text) }
  let text = ''
  const positions: number[] = []
  let space = false
  for (let i = 0; i < block.text.length; i++) {
    const c = block.text[i]!
    if (/[\u200B\u2060\uFEFF\uFFFC]/.test(c)) continue
    if (/\s/.test(c)) {
      space = text !== ''
      continue
    }
    if (space) {
      text += ' '
      positions.push(block.positions[i - 1]!)
      space = false
    }
    text += c
    positions.push(block.positions[i]!)
  }
  // behind the last character, as `placedTexts` has it
  positions.push(text === '' ? block.positions.at(-1)! : positions.at(-1)! + 1)
  return { ...block, text, positions, fingerprint: placeFingerprint(text) }
}

/** What a page of ours writes around the text of a task: its box, its number, and its state behind it; and before a numbered line of such a list. */
const TASK = /^(?:[☐☒] (?:[\d.]+\.? )?|\d{1,9}[.)] )/

/** The text of each block of the page as its document has it, and how many characters of the page stand before that. */
export function ownTexts(published: readonly string[], live: readonly PlacedText[]): Array<{ text: string; before: number }> {
  const known = new Set(live.map((b) => b.text))
  return published.map((text) => {
    const head = TASK.exec(text)?.[0]
    if (head === undefined || known.has(text)) return { text, before: 0 }
    const choices = [...new Set([head.length, 2])].flatMap((before) => [{ text: text.slice(before), before }, { text: text.slice(before).replace(/ \([^()]*\)$/, ''), before }])
    return choices.find((c) => known.has(c.text)) ?? choices[0]!
  })
}

type Mark = { document: number; place: number; fingerprint: string }
interface PlacedEdit {
  index: number
  /** Of the change, of the words for a comment, and of the whole block. */
  range: Range
  words: Range
  whole: Range
  change: Omit<PlacedChange, 'id' | 'anchor'> | null
}
type Range = { from: number; to: number }

function spotOf(edit: NonNullable<Edit['change']>, places: Places, live: readonly PlacedText[], texts: ReadonlyArray<{ text: string; before: number }>, marks: readonly Mark[], edge: (index: number, beside: 'after' | 'before') => boolean): PlacedEdit | null {
  const at = (block: number, change: Pick<ReturnedChange, 'kind' | 'paragraph'>, from: number, to: number) => {
    const text = texts[block]?.text
    if (text === undefined || from < 0 || to > text.length) return null
    const blocks: ReturnedBlock[] = [{ mark: marks[block]!, after: null, text }]
    const placed = places.place({ ...change, author: '', at: null, span: { block: 0, from, endBlock: 0, to }, words: '', text: '', row: false, cut: false, inside: null }, blocks)
    const whole = textRange(placed.block)
    if (!placed.block || placed.place === 'gone' || !placed.words || !whole) return null
    return { place: placed.place, block: placed.block, index: live.indexOf(placed.block), range: placed.range ?? whole, whole }
  }
  const { kind, block } = edit
  if (kind === 'added') {
    // beside a paragraph that says the same as on the page: behind the whole list or table that ends with it, and not in it
    for (const [beside, paragraph] of [[block, 'after'], [block + 1, 'before']] as const) {
      const near = at(beside, { kind: 'insert', paragraph }, 0, 0)
      if (near?.place !== 'found') continue
      const { index, whole } = near
      const change = edit.top && edge(index, paragraph) ? { kind: 'insert' as const, paragraph, text: edit.text, blocks: edit.blocks } : null
      if (change || !edit.top) return { index, range: whole, words: whole, whole, change }
    }
    return null
  }
  const { before } = texts[block]!
  if (kind === 'removed') {
    const { text } = texts[block]!
    const near = at(block, { kind: 'delete', paragraph: 'whole' }, 0, text.length)
    return near && { index: near.index, range: near.whole, words: near.whole, whole: near.whole, change: near.block.suggestions ? { kind: 'delete', paragraph: 'whole', text: '' } : null }
  }
  const does = edit.text === '' ? 'delete' : edit.from === edit.to ? 'insert' : 'replace'
  const near = at(block, { kind: does, paragraph: null }, edit.from - before, edit.to - before)
  return near && { index: near.index, range: near.range, words: quotable(near.range) ?? near.whole, whole: near.whole, change: near.block.suggestions ? { kind: does, paragraph: null, text: edit.text } : null }
}
