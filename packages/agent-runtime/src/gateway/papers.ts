/**
 * Five invoices lie in the scan of one pile (#2215), and an agent took the amount of one and the account of the next. Both stand in "the file", so every
 * other check finds them where they should be. Here each value of an action is held against the pages of each paper. Where no single one has them all, the
 * agent hears it first, and then a person decides. docs/agents/files.md#several-documents-in-one-scan
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CaseFiles, DocumentOfFile, FileOfCase, FoundPapers, PapersOfValues } from '../agent-step/index.ts'
import type { Json, JsonObject, Observations, OutOfPapers, PagesOfPaper, PapersLeft, RunScope } from '../contracts/index.ts'
import { type Store, usedPapersOf } from '../store/index.ts'
import { wherePapers } from '../agent-step/papers.ts'
import { plain } from './amounts.ts'
import { Refused } from './refused.ts'
import { numbersIn, textsOf } from './said-amounts.ts'

interface Paper extends Pick<DocumentOfFile, 'from' | 'to' | 'number'> {
  text: string
  /** The letters and digits alone, and its numbers: made when somebody asks for the first of them. */
  signs?: string
  numbers?: ReadonlySet<string>
}
/** A value that says by itself out of which paper it is: an amount, a number of something, an address. */
interface Telling {
  path: string
  /** The row of a list in which it stands, such as `/lines/1`. */
  row: string
  isIn(paper: Paper): boolean
  /** Whether that paper names another one of its kind: then the one of a second paper is not what the first one meant. */
  hasOwn(paper: Paper): boolean
}

/** A shorter amount stands on every paper: 5.00 is a count, a day and a page too. */
const LEAST_DIGITS = 3
const LEAST_SIGNS = 5
const MOST_SIGNS = 60
/** So many values are looked for. An action with a thousand rows takes them out of no pile. */
const MOST_VALUES = 200
/** Of a file with more papers, nobody hears which ones are left: the list would be longer than what it is about. */
const MOST_PAPERS = 300

export class ValuesOfPapers implements PapersOfValues {
  constructor(private readonly parts: { files: Pick<CaseFiles, 'read'>; observations: Pick<Observations, 'answers'>; store: Pick<Store, 'inArea'> }) {}

  /** `piles`: files of the case in which several papers lie. Null: none of its values stands in one of them. */
  async look(scope: RunScope, piles: readonly string[], schema: DataSchema, input: JsonObject, observationIds: readonly string[]): Promise<FoundPapers | null> {
    const files: Array<{ file: string; papers: Paper[]; all: PagesOfPaper[] }> = []
    for (const id of piles) {
      const own = papersOf(await this.parts.files.read(scope, id))
      for (const { papers } of own) files.push({ file: id, papers, all: own.length > 1 || papers.length > MOST_PAPERS ? [] : papers.map(({ from, to }) => ({ from, to })) })
    }
    if (files.length === 0) return null
    const numbers = new Set(files.flatMap(({ papers }) => papers.flatMap(({ number }) => (number === null ? [] : [signsOf(number)]))))
    let telling = tellingIn(schema, input, numbers).slice(0, MOST_VALUES)
    const best = (): FoundPapers | null => {
      const all = files.flatMap(({ file, papers, all: every }) => { const of = outOf(telling, papers); return of ? [{ file, documents: papers.length, all: every, ...of }] : [] })
      return all.find(({ isMixed }) => isMixed) ?? all.toSorted((a, b) => countOf(b) - countOf(a))[0] ?? null
    }
    const found = best()
    if (!found?.isMixed || observationIds.length === 0) return found
    // what a system says stands in no paper by right: the account of a supplier is in the ERP, and by chance on their other invoice
    const answers = await this.parts.observations.answers(scope, observationIds)
    const system: Paper = { from: 0, to: 0, number: null, text: answers.flatMap((answer) => (answer && answer.tool.kind !== 'code' ? textsOf(answer.output) : [])).join('\n') }
    telling = telling.filter((one) => !one.isIn(system))
    return best()
  }

  async left({ areaId, caseId }: RunScope, { file, all, parts }: Pick<FoundPapers, 'file' | 'all' | 'parts'>): Promise<PapersLeft | null> {
    if (all.length === 0) return null
    const before = (await this.parts.store.inArea(areaId, (tx) => usedPapersOf(tx, [{ id: file, caseId }]))).get(file)
    const used = parts.map(({ from, to }) => ({ from, to }))
    return { file, documents: all.length, used, left: papersLeft(all, [...used, ...(before?.used ?? [])]) }
  }
}

/** What a person who decides reads of it. */
export const standsIn = ({ file, documents, isMixed, parts }: FoundPapers): OutOfPapers => ({ file, documents, isMixed, parts })

/** Somebody who has corrected a page can have made two papers of one. So a paper counts as used when a page of it was. */
export const papersLeft = (all: readonly PagesOfPaper[], used: readonly PagesOfPaper[]): PagesOfPaper[] => all.filter((one) => !used.some(({ from, to }) => from <= one.to && one.from <= to))

/** The agent takes them from one paper itself, when it hears of it. What it asks for again all the same is for a person. */
export function outOfSeveral(papers: OutOfPapers): Refused {
  return new Refused('mixed_papers', `Its values stand in ${wherePapers(papers)}. ` +
    'Take them all from one of these documents. What another one says is for an action of its own. When they belong together all the same, ask for the action again with the same input: a person reads it before it is done.', { paths: papers.parts.flatMap(({ paths }) => paths) })
}

const countOf = ({ parts }: Pick<OutOfPapers, 'parts'>): number => parts.reduce((all, { paths }) => all + paths.length, 0)

/** The papers of a file with their text. Of an archive, those of each file in it. None: it is one paper, or nobody can read it. */
function papersOf(file: FileOfCase | null): Array<{ papers: Paper[] }> {
  if (file?.kind !== 'text') return []
  return [...Map.groupBy(file.documents ?? [], ({ inside }) => inside)].filter(([, documents]) => documents.length > 1).map(([inside, documents]) => {
    const before = inside === null ? '' : `${inside}, `
    const pages = file.parts.flatMap(({ place, text }) => { const page = place.startsWith(before) ? /^Page (\d+)$/u.exec(place.slice(before.length))?.[1] : undefined; return page === undefined ? [] : [{ page: Number(page), text }] })
    return { papers: documents.map(({ from, to, number }) => ({ from, to, number, text: pages.filter(({ page }) => page >= from && page <= to).map(({ text }) => text).join('\n') })) }
  })
}

/**
 * Of each row, the paper with the most of its values comes first, and then the one with the most of what is left. It is mixed when the second one gives a
 * value of which the first has one of its own: another account, another amount. The number of a delivery note beside its invoice is none. A list of
 * payments takes each of its rows out of another paper, and that is right. What stands above the rows has to be of the same paper as each of them.
 */
function outOf(telling: readonly Telling[], papers: readonly Paper[]): Pick<OutOfPapers, 'isMixed' | 'parts'> | null {
  const standsIn = new Map(telling.map((one) => [one, new Set(papers.filter((paper) => one.isIn(paper)))]))
  const taken = new Map<Paper, Set<string>>()
  let isMixed = false
  for (const row of new Set(telling.map((one) => one.row))) {
    let left = telling.filter((one) => (one.row === row || one.row === '' || row.startsWith(`${one.row}/`)) && standsIn.get(one)!.size > 0)
    const before: Array<{ paper: Paper; own: Telling[] }> = []
    while (left.length > 0) {
      const ownOf = (paper: Paper) => left.filter((one) => standsIn.get(one)!.has(paper))
      const { paper, own } = papers.map((one) => ({ paper: one, own: ownOf(one) })).reduce((a, b) => (b.own.length > a.own.length ? b : a))
      for (const { path } of own) taken.set(paper, (taken.get(paper) ?? new Set()).add(path))
      left = left.filter((one) => !own.includes(one))
      // where both give as much, nobody can say which of them is the one that was meant
      isMixed ||= before.some((first) => own.some((one) => one.hasOwn(first.paper)) || (first.own.length === own.length && first.own.some((one) => one.hasOwn(paper))))
      before.push({ paper, own })
    }
  }
  if (taken.size === 0) return null
  return { isMixed, parts: papers.flatMap((paper) => (taken.has(paper) ? [{ from: paper.from, to: paper.to, paths: [...taken.get(paper)!] }] : [])) }
}

/** `numbers`: what the papers call themselves. */
function tellingIn(schema: DataSchema, value: Json | undefined, numbers: ReadonlySet<string>, path = '', row = ''): Telling[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, at) => tellingIn(schema.items, one, numbers, `${path}/${at}`, `${path}/${at}`)) : []
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return []
    return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? tellingIn(field, value[name], numbers, `${path}/${name}`, row) : []))
  }
  // a day stands on other papers by chance, and a file, a choice and sentences say nothing about one of them
  if (schema.type !== 'string' || typeof value !== 'string' || schema.enum !== undefined || schema.format === 'file' || schema.format === 'date' || schema.format === 'date-time') return []
  if (schema.format === 'decimal') {
    const amount = plain(value.replace(/^[-+]/u, '').replace(/^0+(?=\d)/u, ''))
    return amount.replace('.', '').replace(/^0+/u, '').length < LEAST_DIGITS ? [] : [{ path, row, isIn: (paper) => (paper.numbers ??= numbersIn(paper.text)).has(amount), hasOwn: ({ text }) => AMOUNT.test(text) }]
  }
  const signs = signsOf(value)
  const isNumber = numbers.has(signs)
  if (!isNumber && (!/[\d@]/u.test(value) || signs.length < LEAST_SIGNS || signs.length > MOST_SIGNS || value.trim().split(/\s+/u).length > 8)) return []
  // "DE89370400440532013000" stands there as "DE89 3704 0044 …", and "RE-2027-0815" as "RE 2027/0815"
  const written = patternOf([...signs])
  const alike = ADDRESS.test(value) ? ADDRESS : ACCOUNT.test(value.toUpperCase()) ? ACCOUNT : patternOf([...signs].map((sign) => (/\d/u.test(sign) ? '\\d' : '\\p{L}')))
  return [{ path, row, isIn: (paper) => (paper.signs ??= signsOf(paper.text)).includes(signs) && written.test(paper.text), hasOwn: ({ number, text }) => (isNumber && number !== null) || alike.test(text) }]
}

const AMOUNT = /(?<![\d.,])\d{1,3}(?:[.,'’ \u00a0\u202f]?\d{3})*[.,]\d{2}(?![.,]?\d)/u
const ACCOUNT = /(?<![\p{L}\d])[A-Z]{2}\d{2}(?:[^\p{L}\d\n]?[A-Z\d]){11,30}(?![\p{L}\d])/u
const ADDRESS = /[\p{L}\d]@[\p{L}\d]/u
const signsOf = (text: string): string => text.replace(/[^\p{L}\d]/gu, '').toLowerCase()
const patternOf = (signs: readonly string[]): RegExp => new RegExp(`(?<![\\p{L}\\d])${signs.join('[^\\p{L}\\d\\n]{0,2}')}(?![\\p{L}\\d])`, 'iu')
