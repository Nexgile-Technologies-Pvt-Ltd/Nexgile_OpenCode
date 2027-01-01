/**
 * From written procedures to drafts, in steps that can stop and go on: cut each document into questions, ask the model, check each quote
 * and each number, join what is there twice, compare the rules with each other, and ask about the gaps.
 *
 * Every answer stands in `DocumentProgress`, which is plain JSON. When the run breaks, the same call with that progress asks only for what
 * is missing.
 */
import { textDigest } from '../entry/canonical.ts'
import type { Actor, BusinessMap } from '../entry/entry.ts'
import { freeId } from '../entry/map.ts'
import { mergeDrafts, type Find, type MergeReport } from '../entry/merge.ts'
import { costOf, jsonIn, type DraftModel, type DraftModelRequest, type ModelPrice } from '../from-sql/index.ts'
import { checkAnswer, nothingThrown, type FoundRole, type FoundRule, type FoundThing, type ThrownAway } from './answer.ts'
import { placeOf, readDocument, type ReadDocument, type WrittenDocument } from './document.ts'
import { AskedOnce, type AboutDocument } from './gaps.ts'
import { join, listed, readComparison, sameWordsOtherNumber, versionsAmong, withoutRepeats, type Compared } from './join.ts'
import { comparisons, documentParts, HALF_CHARACTERS, halves, PROMPT_VERSION, type DocumentPart } from './model.ts'
import { QuoteBook, signsOf } from './quotes.ts'
import { draftRule, draftThing, type DraftedRule, type Origin } from './rules.ts'

/** What was answered so far. Keep it to go on after a break. It holds words of the documents. */
export interface DocumentProgress {
  version: 1
  /** By the digest of a question. Null: twice no answer that could be read. */
  answers: Record<string, { text: string; model: string } | null>
  usage: { input: number; output: number; questions: number }
}
export const emptyDocumentProgress = (): DocumentProgress => ({ version: 1, answers: {}, usage: { input: 0, output: 0, questions: 0 } })

export type DocumentStep = 'read' | 'compare'

export interface DocumentOptions {
  documents: readonly WrittenDocument[]
  model: DraftModel
  /** When the documents were read. */
  readAt: string
  progress?: DocumentProgress
  /** Called after each answer, so that a break costs only one of them. */
  save?(progress: DocumentProgress): void | Promise<void>
  report?(step: DocumentStep, done: number, of: number): void
  /** Questions to the model side by side. */
  atOnce?: number
  signal?: AbortSignal
}

export interface DocumentDrafts {
  /** The drafts, with an id of its own for each. */
  finds: Find[]
  rules: DraftedRule[]
  roles: FoundRole[]
  /** Documents without any rule. */
  without: string[]
  /** Pieces that got no answer that could be read. What they say is missing in the drafts. */
  unread: { document: string; place: string }[]
  /** Comparisons without an answer: contradictions may be missing. */
  notCompared: number
  versions: { documents: [string, string]; same: number }[]
  /** Open changes, struck words and comments that belong to no rule, such as a paragraph that somebody wants to take out. */
  leftOut: { document: string; place: string; what: 'open_change' | 'struck_text' | 'comment'; text: string }[]
  thrown: ThrownAway
  usage: DocumentProgress['usage']
  model: { model: string; prompt: string } | null
}

export class TooMuchText extends Error {
  override name = 'TooMuchText'
}

/** About 950 pages. The comparisons grow with the square of the text, so far more pages would cost hundreds of times as much. */
const MOST_QUESTIONS = 1_000

/** Reads the documents. Two with one name get a number, because a source names its document. */
export function readDocuments(documents: readonly WrittenDocument[]): ReadDocument[] {
  const names = new Set<string>()
  return documents.map((document) => {
    const wanted = document.name.trim() || 'document'
    let name = wanted
    for (let number = 2; names.has(name); number++) name = `${wanted} (${number})`
    names.add(name)
    return readDocument({ ...document, name })
  })
}

function partsOf(documents: readonly ReadDocument[]): DocumentPart[] {
  const parts = documents.flatMap((document) => documentParts(document))
  const questions = parts.length + estimatedRounds(textOf(parts)).rounds
  if (questions > MOST_QUESTIONS) throw new TooMuchText(`These documents would need ${questions} questions to the model, and ${MOST_QUESTIONS} are possible at once. Give fewer of them.`)
  return parts
}

export async function draftFromDocuments(options: DocumentOptions): Promise<DocumentDrafts> {
  const { signal } = options
  const progress = options.progress ?? emptyDocumentProgress()
  const report = options.report ?? (() => {})
  const documents = readDocuments(options.documents)
  const parts = partsOf(documents)
  const ask = async (request: DraftModelRequest, attempts: number) => {
    const answer = await askOnce(options.model, request, progress, attempts, signal)
    await options.save?.(progress)
    return answer
  }

  // 1. Every piece, with the quotes checked
  const books = new Map(documents.map((document) => [document, new QuoteBook(document)]))
  const thrown = nothingThrown()
  const unread: DocumentDrafts['unread'] = []
  const answers = new Array<{ part: DocumentPart; json: Record<string, unknown>; model: string }[]>(parts.length)
  let done = 0
  report('read', 0, parts.length)
  await sideBySide(parts, options.atOnce ?? 4, async (part, index) => {
    answers[index] = await askPart(part, ask, unread)
    report('read', ++done, parts.length)
  })
  const found: { rule: FoundRule; piece: number }[] = []
  const things: FoundThing[] = []
  const abouts = new Map(documents.map((document): [ReadDocument, AboutDocument & { roles: FoundRole[]; dates: AboutDocument['dates'][number][] }] => [document, { document, roles: [], dates: [] }]))
  let model: string | null = null
  // In the order of the text, whatever answer came first
  answers.flat().forEach(({ part, json, model: name }, piece) => {
    const checked = checkAnswer(json, part, books.get(part.document)!, name, thrown)
    found.push(...checked.rules.toSorted((a, b) => a.statements[0]!.found.from - b.statements[0]!.found.from).map((rule) => ({ rule, piece })))
    things.push(...checked.things)
    const about = abouts.get(part.document)!
    about.roles.push(...checked.roles)
    about.dates.push(...checked.dates)
    model = name
  })

  // 2. What is there twice, and what does not fit together
  const rules = withoutRepeats(found, documents)
  const versions = versionsAmong(documents)
  const compared: Compared[] = [{ same: [], against: sameWordsOtherNumber(rules), exceptions: [] }]
  const questions = comparisons(listed(rules))
  let notCompared = 0
  if (questions.length > 0) report('compare', 0, questions.length)
  const results = new Array<Compared | null>(questions.length)
  done = 0
  await sideBySide(questions, options.atOnce ?? 4, async (request, index) => {
    const answer = await ask(request, 2)
    results[index] = answer ? readComparison(answer.json, rules.length) : null
    report('compare', ++done, questions.length)
  })
  for (const result of results) if (result) compared.push(result); else notCompared++

  // 3. The drafts, with what is still open
  const origin: Origin = { digests: new Map(await Promise.all(options.documents.map(async ({ text }, index) => [documents[index]!.name, await textDigest(text)] as const))), readAt: options.readAt }
  const asked = new AskedOnce()
  const ids = new Set<string>()
  const drafted = join(rules, compared, versions).map(({ rule, points }) => {
    const draft = draftRule(rule, abouts.get(rule.statements[0]!.document)!, points, asked, origin)
    const id = freeId(draft.find.content.id!, ids)
    ids.add(id)
    return { ...draft, find: { ...draft.find, content: { ...draft.find.content, id } } }
  })
  const objects = new Map<string, FoundThing[]>()
  for (const thing of things) objects.set(signsOf(thing.title), [...(objects.get(signsOf(thing.title)) ?? []), thing])
  const used = new Set(rules.flatMap(({ statements }) => statements.map(({ document }) => document)))
  return {
    finds: [...[...objects.values()].map((all) => draftThing(all, origin)), ...drafted.map(({ find }) => find)],
    rules: drafted,
    roles: uniqueRoles([...abouts.values()].flatMap(({ roles }) => roles)),
    without: documents.filter((document) => !used.has(document)).map(({ name }) => name),
    unread,
    notCompared,
    versions: versions.map(({ left, right, same }) => ({ documents: [left.name, right.name], same })),
    leftOut: documents.flatMap((document) => withoutRule(document, rules)),
    thrown,
    usage: progress.usage,
    model: model === null ? null : { model, prompt: PROMPT_VERSION },
  }
}

type Ask = (request: DraftModelRequest, attempts: number) => Promise<{ json: Record<string, unknown>; model: string } | null>

/** The answers for a piece. When an answer is too long or cannot be read, the piece is cut into halves. */
async function askPart(part: DocumentPart, ask: Ask, unread: DocumentDrafts['unread'], depth = 0): Promise<{ part: DocumentPart; json: Record<string, unknown>; model: string }[]> {
  const smaller = depth < 4 ? halves(part) : null
  const answer = await ask(part.request, smaller ? 1 : 2)
  if (answer) return [{ part, ...answer }]
  if (smaller) return [...(await askPart(smaller[0], ask, unread, depth + 1)), ...(await askPart(smaller[1], ask, unread, depth + 1))]
  unread.push({ document: part.document.name, place: placeOf(part.document, part.blocks[0]!.from, part.blocks[0]!.to) })
  return []
}

/** Asks a question that has no answer yet. Null when no answer could be read. */
async function askOnce(model: DraftModel, request: DraftModelRequest, progress: DocumentProgress, attempts: number, signal?: AbortSignal): Promise<{ json: Record<string, unknown>; model: string } | null> {
  const name = await textDigest(JSON.stringify([PROMPT_VERSION, request]))
  const read = (answer: { text: string; model: string } | null) => { const json = answer && jsonIn(answer.text); return json ? { json, model: answer.model } : null }
  if (name in progress.answers) return read(progress.answers[name]!)
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted()
    const answer = await model.ask(request)
    progress.usage.questions++
    progress.usage.input += answer.usage.input
    progress.usage.output += answer.usage.output
    if (jsonIn(answer.text)) return read((progress.answers[name] = { text: answer.text, model: answer.model }))
  }
  progress.answers[name] = null
  return null
}

/** Does each item once, some side by side. The first error stops the others, after the open ones have ended. */
async function sideBySide<Item>(items: readonly Item[], atOnce: number, work: (item: Item, index: number) => Promise<void>): Promise<void> {
  let next = 0
  let stop = false
  const results = await Promise.allSettled(Array.from({ length: Math.min(Math.max(1, atOnce), items.length) }, async () => {
    while (next < items.length && !stop) { const index = next++; try { await work(items[index]!, index) } catch (error) { stop = true; throw error } }
  }))
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
}

function uniqueRoles(roles: readonly FoundRole[]): FoundRole[] {
  const byName = new Map<string, FoundRole>()
  for (const role of roles) { const name = signsOf(role.title); const before = byName.get(name); if (!before || (before.standIn === null && role.standIn !== null)) byName.set(name, role) }
  return [...byName.values()]
}

/** What stands beside the text at a place that no rule has. Somebody may want to take a whole paragraph out, and no rule would show it. */
function withoutRule(document: ReadDocument, rules: readonly FoundRule[]): DocumentDrafts['leftOut'] {
  const own = rules.flatMap(({ statements }) => statements.filter((statement) => statement.document === document).map(({ found }) => found))
  const shown = (from: number, to: number) => own.some((found) => (from === to ? found.from < from && from < found.to : from < found.to && to > found.from))
  return [
    ...document.changes.filter(({ from, to }) => !shown(from, to)).map(({ from, to, old, new: now }) => ({ document: document.name, place: placeOf(document, from, to), what: 'open_change' as const, text: old === '' ? `“${now}” was added` : now === '' ? `“${old}” was taken out` : `“${old}” was changed to “${now}”` })),
    ...document.struck.filter(({ at }) => !shown(at, at)).map(({ at, text }) => ({ document: document.name, place: placeOf(document, at, at), what: 'struck_text' as const, text })),
    ...document.comments.filter(({ at }) => !own.some(({ from, block }) => from <= at && at <= (document.blocks[block.id]?.from ?? document.text.length))).map(({ at, text }) => ({ document: document.name, place: placeOf(document, at, at), what: 'comment' as const, text })),
  ]
}

/** Puts the drafts into a map. What a person wrote stays (`mergeDrafts`). */
export async function placeDocumentDrafts(map: BusinessMap, drafts: Pick<DocumentDrafts, 'finds'>, by: Extract<Actor, { kind: 'program' }>, at: string): Promise<{ map: BusinessMap; rules: MergeReport; objects: MergeReport }> {
  const objects = await mergeDrafts(map, drafts.finds.filter(({ kind }) => kind === 'object'), by, at)
  const rules = await mergeDrafts(objects.map, drafts.finds.filter(({ kind }) => kind === 'rule'), by, at)
  return { map: rules.map, rules: rules.report, objects: objects.report }
}

export interface DocumentEstimate {
  documents: number
  /** Standard pages of 1,800 characters. */
  pages: number
  modelQuestions: number
  inputTokens: number
  outputTokens: number
  /** Null when nobody set a price. */
  cost: { amount: string; currency: string } | null
}

/** A token is about three characters of German and four of English. The smaller one counts, so that no estimate is too low. */
const CHARACTERS_OF_A_TOKEN = 3
/** A procedure with a rule in every second sentence gives an answer that is about twice as long as its text. */
const ANSWER_FOR_TEXT = 2

const textOf = (parts: readonly DocumentPart[]): number => parts.reduce((sum, { request }) => sum + request.text.length, 0)

/** The rules that are compared: about half of the text comes back as sentences, and each half of a question meets each other one. */
function estimatedRounds(text: number): { compared: number; halfs: number; rounds: number } {
  const compared = Math.ceil(text / 2)
  const halfs = Math.ceil(compared / HALF_CHARACTERS)
  return { compared, halfs, rounds: halfs <= 1 ? halfs : (halfs * (halfs - 1)) / 2 }
}

/** What a draft will cost, before anything is sent. */
export function estimateDocuments(documents: readonly WrittenDocument[], price: ModelPrice | null): DocumentEstimate {
  const parts = partsOf(readDocuments(documents))
  const length = (request: DraftModelRequest) => request.instructions.length + request.text.length + JSON.stringify(request.answer).length
  const text = textOf(parts)
  const { compared, halfs, rounds } = estimatedRounds(text)
  const inputTokens = Math.ceil((parts.reduce((sum, { request }) => sum + length(request), 0) + rounds * 3_000 + compared * Math.max(1, halfs - 1)) / CHARACTERS_OF_A_TOKEN)
  const outputTokens = Math.ceil((text * ANSWER_FOR_TEXT) / CHARACTERS_OF_A_TOKEN) + rounds * 500
  const modelQuestions = parts.length + rounds
  return { documents: documents.length, pages: Math.ceil(documents.reduce((sum, one) => sum + one.text.length, 0) / 1_800), modelQuestions, inputTokens: modelQuestions === 0 ? 0 : inputTokens, outputTokens: modelQuestions === 0 ? 0 : outputTokens, cost: price && modelQuestions > 0 ? costOf(inputTokens, outputTokens, price) : null }
}
