/**
 * DRF-3 (#2448): what a draft takes out of handbooks, glossaries and other documents of Knowledge (docs/cloud/company-map-drafts.md).
 *
 * - **Reading.** A model without any tool gets one piece of a document at a time and answers with sentences. Code looks up each of them in the document, word by word, and throws away what does
 *   not stand there (`@nexgile/agent-ontology/papers`). Nothing of a document is kept but those sentences and where they stand.
 * - **Rights.** The files were chosen by a person, and are read as that person, without those that a label keeps from this model. Both are asked again before each question, and once more when
 *   something is written: what a document said that was closed in between is dropped.
 * - **Placing.** When the tables are in the map, each sentence goes to the thing, the number, the word or the table that it is about, and else becomes a word of its own. Where two documents say
 *   something else, the newer one comes first and a person is asked to look.
 * - **Which system is right.** "For the country, the ERP is right" is more than a sentence beside a thing that stands in several systems: the thing takes its country from there, and a person is
 *   asked whether that is so.
 *
 * Without a model, or when its money is spent, documents stay unread, and the run says so. With databases in the same run documents get at most half of the money.
 */
import { addedOf, type Against, againstQuestions, checkMeanings, type DocumentPart, type FromPaper, groupsOf, halves, holdsFromOf, joinReadings, leadsAdded, leadsQuestion, type Meaning, otherNumbers, type PaperGroup, type PaperOrigin, paperParts, type PaperReading, type PaperSentence, type PlaceEntry, placeQuestions, readAgainst, readLeads, readPlaces, type SaidLead, standsIn, wordFind } from '@nexgile/agent-ontology/papers'
import { type Added, type EntryContent, entryKey, textDigest } from '@nexgile/agent-ontology/entry'
import { QuoteBook, readDocument } from '@nexgile/agent-ontology/from-documents'
import type { DraftModelRequest } from '@nexgile/agent-ontology/from-sql'
import { sourceOfPart } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { type CitedPassage, keepPassages, passageKey } from '../../knowledge/passages/store.ts'
import { validityMarksOf } from '../../knowledge/validity/store.ts'
import { askerOf, type Viewer } from '../access.ts'
import { type CompanyFind, mapSeenBy, putFinds } from '../drafts.ts'
import { withoutPapers } from '../papers/hide.ts'
import { closedPapers, filesNamed, papersAreRead } from '../papers/store.ts'
import { paperText } from '../papers/text.ts'
import { sourceByKey } from '../sources/store.ts'
import { lockMap } from '../store.ts'
import { asReader, askForJson, ENDS_ASKING, type Ready, readerOf, type Words, wordsOf } from './model.ts'
import { type DraftWork, NoDraft } from './run.ts'
import * as store from './store.ts'

/** Pieces of documents that a model reads side by side. */
const AT_ONCE = 3
/** So often a piece is cut into halves whose answer was too long or could not be read. */
const MOST_HALVES = 4
/** Sentences that a question about two tables shows. */
const MOST_QUOTES = 4
/** As the table of passages takes it. */
const LONGEST_PASSAGE = 1_000

/** What a document said, until the run ends. */
interface Found {
  version: number
  digest: string
  /** Its name, for the question which documents do not fit together. */
  name: string
  model: string
  dated: string | null
  inCharge: PaperSentence | null
  meanings: Meaning[]
}
const FOUND = 'paper '
const PIECE = 'piece '
const PLACED = 'papers placed'
const LED = 'papers led'

/** The person may not open it any more, or its label keeps it from the model now. */
class Closed extends Error { constructor(readonly state: 'closed' | 'kept') { super(state) } }

/** `meaning`: what stands together in a document. */
export interface PaperLine { key: string; meaning: string; fileId: string; paper: string; dated: string | null; word: string; text: string }

export class DraftPapers {
  private rows: store.PaperRow[] = []
  private readonly found = new Map<string, Found>()
  private words: Words | null = null
  constructor(private readonly work: DraftWork, private readonly ready: Ready | null) {}

  // ── reading ────────────────────────────────────────────────────────────────

  /** Reads what nobody has read yet. What was read before a stop is there already. */
  async read(): Promise<void> {
    const { work } = this
    const { run } = work
    const { rows, found } = await work.read('papers', async (tx) => ({ rows: await store.papersOfRun(tx, run.id), found: await store.worksOf<Found>(tx, run.id, FOUND) }))
    this.rows = rows
    for (const { part, data } of found) this.found.set(part.slice(FOUND.length), data)
    this.says(rows.every(({ state }) => state !== 'waiting'))
    const waiting = rows.filter(({ state }) => state === 'waiting')
    if (waiting.length === 0) return
    try {
      if (!this.ready) throw new NoDraft('no_model')
      this.words = await wordsOf(work)
      await this.sideBySide(waiting, this.ready, this.words)
    } catch (error) {
      if (!(error instanceof NoDraft) || !ENDS_ASKING.has(error.why)) throw error
      for (const row of waiting) if (row.state === 'waiting') row.state = 'later'
      this.says(true)
      await work.save('papers_later', async (tx) => {
        await store.papersStay(tx, run.id)
        // beside databases the agent goes on, and says itself when it ends
        if (run.sources.length === 0) await store.change(tx, run.id, { why: error.why })
      })
    }
    this.says(true)
    await work.save('pieces_gone', (tx) => store.dropWork(tx, run.id, PIECE))
  }

  private async sideBySide(waiting: readonly store.PaperRow[], ready: Ready, words: Words): Promise<void> {
    const same = new Set([...this.found.values()].map(({ digest }) => digest))
    let next = 0
    let stop = false
    // the texts come one after the other, the newest first, so that of several copies always the newest one is read
    let turn: Promise<unknown> = Promise.resolve()
    const take = () => {
      const mine = turn.then(async () => {
        while (next < waiting.length && !stop) { const job = await this.begin(waiting[next++]!, ready, same); if (job) return job }
        return null
      })
      turn = mine.catch(() => undefined)
      return mine
    }
    await inTurn(Array.from({ length: Math.min(AT_ONCE, waiting.length) }), AT_ONCE, async () => {
      try { for (let job = await take(); job; job = await take()) await job(words) } catch (error) { stop = true; throw error }
    })
  }
  /** At most so many questions are on their way, whatever document they are about. */
  private busy = 0
  private readonly queue: (() => void)[] = []
  private async slot<T>(ask: () => Promise<T>): Promise<T> {
    if (this.busy >= AT_ONCE) await new Promise<void>((free) => this.queue.push(free))
    else this.busy++
    try { return await ask() } finally { const next = this.queue.shift(); if (next) next(); else this.busy-- }
  }

  /** Takes the text of a document. Null: there is nothing to ask about it, and its row says why. */
  private async begin(row: store.PaperRow, ready: Ready, same: Set<string>): Promise<((words: Words) => Promise<void>) | null> {
    const { work } = this
    const { fileId } = row
    const taken = await work.read('paper', async (tx) => {
      await work.rights(tx)
      const state = await this.stateOf(tx, fileId, ready)
      if (typeof state === 'string') return state
      const text = await asReader(tx, ready, work.userId, () => paperText(tx, fileId))
      return text === null ? 'closed' as const : text === 'no_text' ? text : { text, name: state.name, from: (await validityMarksOf(tx, [fileId])).get(fileId)?.from ?? null }
    })
    if (typeof taken === 'string') { await this.ends(row, { state: taken }); return null }
    const { text, name, from } = taken
    const digest = await textDigest(text.text)
    if (same.has(digest)) { await this.ends(row, { state: 'same' }); return null }
    same.add(digest)
    const document = readDocument({ name, text: text.text })
    const parts = paperParts(document)
    return async (words) => {
      const book = new QuoteBook(document)
      let readings: PaperReading[] = []
      try {
        readings = (await inTurn(parts, AT_ONCE, (part, index) => this.slot(() => this.piece(part, `${PIECE}${fileId} ${digest.slice(-12)} ${String(index).padStart(4, '0')}`, book, { row, ready, words })))).flat()
      } catch (error) {
        if (!(error instanceof Closed)) throw error
        await this.ends(row, { state: error.state })
        return
      }
      if (parts.length > 0 && readings.length === 0) { await this.ends(row, { state: 'unread' }); return }
      const { meanings, holdsFrom, inCharge, notTaken } = joinReadings(readings)
      const at = (sentence: PaperSentence): PaperSentence => ({ ...sentence, place: text.pageOf(sentence.text) ?? sentence.place })
      const found: Found = {
        version: text.version, digest, name, model: ready.selected.model, dated: from ?? holdsFromOf(document) ?? holdsFrom ?? row.dated, inCharge: inCharge && at(inCharge),
        meanings: meanings.map((meaning) => ({ ...meaning, sentences: meaning.sentences.map(at) })),
      }
      this.found.set(fileId, found)
      await this.ends(row, { state: 'read', dated: found.dated, dropped: notTaken.notThere + notTaken.joined + notTaken.orders }, (tx) => store.putWork(tx, work.run.id, `${FOUND}${fileId}`, found))
    }
  }

  /** Whether this model may read this file for this person now. */
  private async stateOf(tx: OrgTx, fileId: string, ready: Ready): Promise<{ name: string } | 'closed' | 'kept'> {
    const [own, given] = [await readableKnowledgeFiles(tx, this.work.userId, [fileId]), await tx.readForModel(readerOf(ready), () => readableKnowledgeFiles(tx, this.work.userId, [fileId]))]
    return given.get(fileId) ?? (own.has(fileId) ? 'kept' : 'closed')
  }

  private async ends(row: store.PaperRow, changed: Partial<store.PaperRow>, write: (tx: OrgTx) => Promise<void> = () => Promise.resolve()): Promise<void> {
    Object.assign(row, changed)
    this.says(false)
    await this.work.save('paper_read', async (tx) => { await write(tx); await store.changePaper(tx, this.work.run.id, row) })
  }

  /** What the model says about one piece. When its answer is too long or cannot be read, the piece is cut into halves. Empty: it gave none that could be read. */
  private async piece(part: DocumentPart, name: string, book: QuoteBook, of: { row: store.PaperRow; ready: Ready; words: Words }, depth = 0): Promise<PaperReading[]> {
    const { work } = this
    const kept = await work.read('piece', (tx) => store.workOf<PaperReading>(tx, work.run.id, name))
    if (kept) return [kept]
    const smaller = depth < MOST_HALVES ? halves(part) : null
    for (let tries = smaller ? 1 : 2; tries > 0; tries--) {
      await work.read('paper_right', async (tx) => {
        await work.rights(tx)
        const state = await this.stateOf(tx, of.row.fileId, of.ready)
        if (typeof state === 'string') throw new Closed(state)
      })
      const { json, counted } = await this.ask(part.request, of)
      const reading = json && checkMeanings(json, part, book)
      await work.save('paper_piece', async (tx) => { if (reading) await store.putWork(tx, work.run.id, name, reading) }, counted)
      if (reading) return [reading]
    }
    if (!smaller) return []
    return [...await this.piece(smaller[0], `${name}.0`, book, of, depth + 1), ...await this.piece(smaller[1], `${name}.1`, book, of, depth + 1)]
  }

  private ask(request: DraftModelRequest, { ready, words }: { ready: Ready; words: Words }, mostUsd = this.mostUsd) { return askForJson(this.work, ready, words, request, mostUsd) }
  private get mostUsd(): number { const { mostUsd, sources } = this.work.run; return sources.length > 0 ? mostUsd / 2 : mostUsd }

  private says(isDone: boolean): void {
    const all = this.rows.filter(({ state }) => state !== 'not_valid')
    const sentences = [...this.found.values()].reduce((sum, { meanings }) => sum + meanings.reduce((own, meaning) => own + meaning.sentences.length, 0), 0)
    this.work.step('papers', { isDone, papers: all.filter(({ state }) => !['waiting', 'later'].includes(state)).length, of: all.length, sentences, dropped: this.rows.reduce((sum, { dropped }) => sum + dropped, 0) })
  }

  /** Sentences that name one of these tables, for the question which of the two counts. */
  async quotesAbout(tables: readonly string[]): Promise<NonNullable<store.AskedQuestion['papers']>> {
    const { work, ready } = this
    const isNamed = (text: string) => tables.some((table) => standsIn(text, table))
    const papers = this.newest()
    // one that was closed or deleted since it was read has nothing to say any more
    const open = !ready || papers.length === 0 ? new Map<string, unknown>() : await work.read('paper_quotes', (tx) => asReader(tx, ready, work.userId, () => readableKnowledgeFiles(tx, work.userId, papers.map(([fileId]) => fileId))))
    return papers.filter(([fileId]) => open.has(fileId)).flatMap(([fileId, { meanings }]) => [...new Map(meanings.flatMap(({ sentences }) => sentences).filter(({ text }) => isNamed(text)).map((one) => [one.text, one])).values()].map(({ text, place }) => ({ fileId, quote: text, place }))).slice(0, MOST_QUOTES)
  }

  /** Every sentence that this person may open and this model may read now, the newest document first, each under the name by which `place` knows it. */
  async sentences(): Promise<PaperLine[]> {
    const { work, ready } = this
    const papers = this.newest()
    if (!ready || papers.length === 0) return []
    const open = await work.read('paper_sentences', (tx) => asReader(tx, ready, work.userId, () => readableKnowledgeFiles(tx, work.userId, papers.map(([fileId]) => fileId))))
    return papers.filter(([fileId]) => open.has(fileId)).flatMap(([fileId, { meanings, name, dated }]) => meanings.flatMap(({ word, sentences }, index) => sentences.map(({ text }, at) => ({ meaning: `${fileId} ${index}`, key: `${fileId} ${index} ${at}`, fileId, paper: name, dated, word, text }))))
  }

  // ── placing ────────────────────────────────────────────────────────────────

  /** What was read, the newest document first. One of which nobody knows the day is the oldest. */
  private newest(): [fileId: string, found: Found][] {
    const place = new Map(this.rows.map((row) => [row.fileId, row.place]))
    return [...this.found].filter(([fileId]) => place.has(fileId)).sort(([a, { dated: one }], [b, { dated: two }]) => (one === two ? place.get(a)! - place.get(b)! : (one ?? '') < (two ?? '') ? 1 : -1))
  }

  /**
   * Puts the sentences into the map, all in one step. How many are about tables that the map does not have. Until the last time only those that belong to an entry which is there. `belongs`: what
   * is known already, because a number was read out of this sentence. */
  async place({ isLast, belongs }: { isLast: boolean; belongs: ReadonlyMap<string, string> }): Promise<number> {
    const { work, ready } = this
    const papers = this.newest()
    const before = new Set((work.kept(PLACED) as string[] | undefined) ?? [])
    const all: FromPaper[] = papers.flatMap(([fileId, { meanings }], paper) => meanings.flatMap((meaning, index) => (before.has(`${fileId} ${index}`) ? [] : [{ paper, meaning }])))
    const names = papers.flatMap(([fileId, { meanings }]) => meanings.flatMap((_, index) => (before.has(`${fileId} ${index}`) ? [] : [`${fileId} ${index}`])))
    if (!ready) return 0
    // once in a run, when everything is in the map. Without an answer the sentences stand at the thing all the same
    const leads = isLast ? await this.leads(ready, papers) : []
    if (all.length === 0 && leads.length === 0) return 0
    const entries = all.length === 0 ? [] : await work.read('places', async (tx) => placesIn(tx, await work.rights(tx), ready, work.userId))
    const places = new Map<number, string | null>()
    const against: Against[] = []
    try {
      const words = this.words ??= await wordsOf(work)
      // both only propose. Without an answer the names and the numbers decide
      for (const asked of placeQuestions(all, entries)) {
        const { json, counted } = await this.ask(asked.request, { ready, words }, work.run.mostUsd)
        await work.save('papers_asked', () => Promise.resolve(), counted)
        if (json) for (const [index, entry] of readPlaces(json, asked)) places.set(index, entry)
      }
      for (const asked of againstQuestions(all, groupsOf(all, entries, places).groups, papers.map(([, { name }]) => name))) {
        const { json, counted } = await this.ask(asked.request, { ready, words }, work.run.mostUsd)
        await work.save('papers_asked', () => Promise.resolve(), counted)
        if (json) against.push(...readAgainst(json, all, asked))
      }
    } catch (error) { if (!(error instanceof NoDraft) || !ENDS_ASKING.has(error.why)) throw error }
    for (const [index, name] of names.entries()) { const entry = belongs.get(name); if (entry !== undefined && entries.some((one) => one.name === entry)) places.set(index, entry) }
    const { groups: every, withoutPlace } = groupsOf(all, entries, places)
    const groups = isLast ? every : every.filter(({ entry }) => entry !== null)
    against.push(...otherNumbers(all, groups).filter(({ newer, older }) => !against.some((one) => one.newer === newer && one.older === older)))
    await work.save('papers_placed', async (tx) => {
      await this.write(tx, ready, all, groups, against, leads)
      if (isLast) await store.putWork(tx, work.run.id, LED, true)
      await store.putWork(tx, work.run.id, PLACED, [...before, ...groups.flatMap(({ of }) => of.map((index) => names[index]!))])
    })
    return isLast ? withoutPlace.length : 0
  }

  /** For which fields of a thing that several systems have these documents say which one is right. */
  private async leads(ready: Ready, papers: readonly (readonly [fileId: string, found: Found])[]): Promise<SaidLead[]> {
    const { work } = this
    if (papers.length === 0 || work.kept(LED) === true) return []
    const { entries, names, open } = await work.read('papers_leads', async (tx) => {
      const viewer = await work.rights(tx)
      return { ...await thingsIn(tx, viewer), open: await asReader(tx, ready, work.userId, () => readableKnowledgeFiles(tx, work.userId, papers.map(([fileId]) => fileId))) }
    })
    const asked = leadsQuestion(entries, papers.flatMap(([fileId, { meanings }], paper) => (open.has(fileId) ? meanings.flatMap(({ sentences }) => sentences.map((sentence) => ({ paper, sentence }))) : [])), (key) => names.get(key) ?? null)
    if (!asked) return []
    try {
      const { json, counted } = await this.ask(asked.request, { ready, words: this.words ??= await wordsOf(work) }, work.run.mostUsd)
      await work.save('papers_asked', () => Promise.resolve(), counted)
      return json ? readLeads(json, asked) : []
    } catch (error) { if (!(error instanceof NoDraft) || !ENDS_ASKING.has(error.why)) throw error; return [] }
  }

  private async write(tx: OrgTx, ready: Ready, all: readonly FromPaper[], groups: readonly PaperGroup[], against: readonly Against[], leads: readonly SaidLead[]): Promise<void> {
    const { work } = this
    const { env, run } = work
    const papers = this.newest()
    const viewer = await work.rights(tx)
    await lockMap(tx)
    const open = await asReader(tx, ready, work.userId, () => readableKnowledgeFiles(tx, work.userId, papers.map(([fileId]) => fileId)))
    const at = new Date(env.now())
    const refs = await refsOf(tx, papers.map(([fileId, { name }]) => ({ fileId, name })))
    const origins = papers.map(([fileId, { digest, inCharge, model }]): PaperOrigin => ({ ref: refs.get(fileId)!, digest, inCharge, model }))
    // what a document said that was closed in the meantime is not written
    const own = groups.flatMap(({ entry, of }) => { const left = of.filter((index) => open.has(papers[all[index]!.paper]![0])); return left.length === 0 ? [] : [{ entry, word: all[left[0]!]!.meaning.word, of: left }] })
    const readAt = at.toISOString()
    const beside = new Map(own.flatMap((group): [string, Added][] => (group.entry === null ? [] : [[group.entry, addedOf(all, origins, group, against, readAt)]])))
    for (const [thing, said] of Map.groupBy(leads.filter(({ by }) => open.has(papers[by.paper]![0])), (one) => one.thing)) {
      const [name, { sources, leads: which }] = [entryKey('thing', thing), leadsAdded(said, origins, readAt)]
      const more = beside.get(name)
      beside.set(name, { ...more, sources: [...sources, ...(more?.sources ?? []).filter(({ ref, quote }) => !sources.some((one) => one.ref === ref && one.quote === quote))], ...(which && { leads: which }) })
    }
    const finds = own.flatMap((group) => (group.entry === null ? [wordFind(all, origins, group, against, readAt) as CompanyFind] : []))
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    const documents = Object.fromEntries(papers.map(([fileId], index) => [origins[index]!.ref, fileId]))
    const { placed, news } = await putFinds(env, tx, act, viewer, { from: 'agent', finds, beside, documents, standing: await work.standing(tx), writer: null })
    const written = [...new Set([...placed.filter((key) => key !== null), ...beside.keys()])].filter((key) => news.has(key))
    await store.putEntries(tx, run.id, written.map((key) => ({ kind: key.slice(0, key.indexOf('/')) as store.WrittenEntry['kind'], id: key.slice(key.indexOf('/') + 1), part: 'paper words', title: 'papers', place: PLACE_OF_WORDS })), at)
    // the address of each sentence in its document, for whoever wants to read on there
    const quoted = new Map(own.flatMap(({ of }) => of.flatMap((index) => { const [fileId, { version }] = papers[all[index]!.paper]!; return all[index]!.meaning.sentences.flatMap(({ text }): [string, CitedPassage][] => ([...text].length > LONGEST_PASSAGE ? [] : [[passageKey(fileId, text), { fileId, version, headingPath: [], quote: text }]])) })))
    await tx.readFilesAs({ userId: work.userId }, () => keepPassages(tx, [...quoted.values()]))
    await papersAreRead(tx, papers.flatMap(([fileId, { version, dated }], index) => (open.has(fileId) ? [{ ref: origins[index]!.ref, fileId, version, dated }] : [])), at)
    for (const [paper, [fileId]] of papers.entries()) {
      const row = this.rows.find((one) => one.fileId === fileId)!
      if (!open.has(fileId)) Object.assign(row, { state: 'closed' })
      else {
        const used = own.reduce((sum, { of }) => sum + of.filter((index) => all[index]!.paper === paper).reduce((more, index) => more + all[index]!.meaning.sentences.length, 0), 0)
        Object.assign(row, { used: row.used + used, newer: Math.max(row.newer, new Set(against.filter(({ older }) => all[older]!.paper === paper).map(({ newer }) => all[newer]!.paper)).size) })
      }
      await store.changePaper(tx, run.id, row)
    }
  }
}
/** Does each of them once, some side by side, and gives what came out in their order. After the first error nothing new begins, and the open ones end first. */
async function inTurn<Item, Result>(items: readonly Item[], atOnce: number, work: (item: Item, index: number) => Promise<Result>): Promise<Result[]> {
  const done: Result[] = []
  let next = 0
  let stop = false
  const results = await Promise.allSettled(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length && !stop) { const index = next++; try { done[index] = await work(items[index]!, index) } catch (error) { stop = true; throw error } }
  }))
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
  return done
}

/** After everything that came out of the sources. */
const PLACE_OF_WORDS = 1_000_000

/** The entries to which a sentence can belong, without what the model may not read of them. */
async function placesIn(tx: OrgTx, viewer: Viewer, ready: Ready, userId: string): Promise<PlaceEntry[]> {
  const closed = await asReader(tx, ready, userId, () => closedPapers(tx, [userId]))
  const { entries } = await mapSeenBy(tx, viewer)
  const wordsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])
  const tables = new Map(entries.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, tablesOf(content)] as const] : [])))
  return entries.flatMap(({ kind, content: whole }): PlaceEntry[] => {
    if (kind !== 'number' && kind !== 'thing' && kind !== 'word' && kind !== 'object') return []
    const content = withoutPapers(whole, closed)
    const own = kind === 'object' ? tablesOf(content) : kind === 'thing' ? Object.values((content.in ?? {}) as Record<string, { object?: unknown }>).flatMap(({ object }) => tables.get(String(object)) ?? []) : []
    const stands = kind === 'word' ? (content.stands_for as { thing?: string; number?: string } | undefined) : undefined
    const standsFor = stands?.thing !== undefined ? entryKey('thing', stands.thing) : stands?.number !== undefined ? entryKey('number', stands.number) : undefined
    return [{
      kind, name: entryKey(kind, content.id), title: content.title ?? content.id, also: wordsIn(content.also), more: [own.length > 0 ? `(${own.join(', ')})` : '', typeof content.description === 'string' ? content.description : ''].filter(Boolean).join(' '), tables: own,
      ...(standsFor !== undefined && entries.some((one) => entryKey(one.kind, one.content.id) === standsFor) && { standsFor }),
    }]
  })
}
/** The things of the map with the tables in which they stand, and what people call the sources that have them. */
async function thingsIn(tx: OrgTx, viewer: Viewer): Promise<{ entries: Array<{ kind: string; content: EntryContent }>; names: Map<string, string> }> {
  const entries = (await mapSeenBy(tx, viewer)).entries.filter(({ kind }) => kind === 'thing' || kind === 'object')
  const keys = new Set(entries.flatMap(({ kind, content }) => { const parts = kind === 'thing' ? Object.entries(content.in as Record<string, { object: string; source?: string }>) : []; return parts.length > 1 ? parts.map(([name, part]) => sourceOfPart(name, part)) : [] }))
  const names = new Map<string, string>()
  for (const key of keys) { const source = await sourceByKey(tx, key, askerOf(viewer)); if (source) names.set(key, source.name) }
  return { entries, names }
}
/** `dbo.VBAK`, and `VBAK` alone, as people write it. */
function tablesOf({ source, table }: EntryContent): string[] {
  const places = [typeof table === 'string' ? table : null, ...(Array.isArray(source) ? source : [source]).flatMap((one) => (one?.kind === 'database' && typeof one.place === 'string' ? [one.place] : []))].filter((one) => one !== null)
  return [...new Set(places.flatMap((place) => [place, place.slice(place.lastIndexOf('.') + 1)]))]
}

/** What the entries call each of these files: its name, and when another file has that one already, with a number behind it. */
async function refsOf(tx: OrgTx, files: readonly { fileId: string; name: string }[]): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  const taken = new Map<string, string>()
  for (const { fileId, name } of files) {
    for (let n = 1; !refs.has(fileId); n++) {
      const ref = n === 1 ? plain(name) : numbered(plain(name), n)
      const others = (await filesNamed(tx, [ref])).get(ref)
      if ((taken.get(ref) ?? fileId) !== fileId || (others && !others.has(fileId))) continue
      taken.set(ref, fileId)
      refs.set(fileId, ref)
    }
  }
  return refs
}
const plain = (name: string): string => [...name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 200).join('') || 'document'
/** `prices.pdf` and `prices (2).pdf`. */
const numbered = (name: string, n: number): string => { const dot = name.lastIndexOf('.'); return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})` }
