/**
 * New terms hold from 1 January, and the order is of December (#2215, docs/agents/which-day-counts.md). What is approved and in use is compared with today, and
 * for this customer another text held. Here the days of the documents that were read stand beside the day of the thing that the case is about. An agent hears
 * it as soon as both are known. When it still takes a number out of the wrong text, it hears that once more, and after that a person decides.
 */
import { type CaseDay, caseDaysIn, caseDaysOfText, holdsOn, saidNumbersIn, spanOutside } from '@nexgile/agent-spec/holding-days'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { DocumentSpan, Json, JsonObject, OtherDay, Refusal, RunScope, SeenThrough, SourceDocument } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import type { DocumentRead } from './parts.ts'
import type { PreparedAction } from './release.ts'
import { amountsIn, numbersIn, type Said, type SaidAmounts } from './said-amounts.ts'
import { dayIn } from './taken.ts'

export const ANOTHER_DAY: Refusal = 'another_day'
/** Whoever decides reads so many of each. */
const MOST_SHOWN = 5
/** A list with more records is no case that somebody works on. */
const MOST_RECORDS = 3

export interface WhichDayParts {
  store: Store
  keys: RuntimeKeys
  said: Pick<SaidAmounts, 'each'>
}

/** Where and when it is asked. */
interface Now {
  scope: RunScope
  /** What was read before. */
  observationIds: readonly string[]
  timeZone: string
  now: Date
  /** What a read is about, such as `order`. `documents`: it finds documents, and no record of a case. */
  objectOf: (read: SeenThrough) => string | null | 'documents'
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
}

export interface ActionOfAnotherDay extends Now {
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden. */
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  documents: readonly DocumentRead[]
}

export interface OfAnotherDay {
  shown: OtherDay
  /** The agent has been told so in this run, and sends it all the same. */
  isHeard: boolean
}

/** A day of the case, and whether only the person whose access it was read with may see it. */
type KnownDay = CaseDay & { isTheirs: boolean }

export class WhichDayCounts {
  constructor(private readonly parts: WhichDayParts) {}

  /**
   * What an agent hears beside what it has read just now: documents that hold on other days than the case is of, or the day of a case for which the documents
   * that it has read before do not hold. Null: there is nothing to say. `before`: these documents.
   */
  async beside(asked: Now & { sources: readonly SourceDocument[]; output: Json; read: SeenThrough; forPerson: string | null; about: JsonObject; /** The field in which it can name a day. */ askWith?: string | null; before: () => Promise<readonly DocumentRead[]> }): Promise<string | null> {
    const { sources, output, read, forPerson, about, askWith = null, before, objectOf, isTheirs, timeZone, now } = asked
    const today = dayIn(now.toISOString(), timeZone)
    if (objectOf(read) === 'documents') {
      const found = sources.flatMap(({ why, holds }) => (why === null && holds ? [holds.spans] : []))
      if (found.length === 0) return null
      const days = [...daysIn(about, null, timeZone), ...(await this.days(asked))].map((one) => ({ ...one, isTheirs: false }))
      // whoever has named a day has asked for what held then
      const on = sources.find((one) => one.on !== undefined)?.on ?? null
      const outside = outsideOf(found, days, on ?? today)
      return outside && tellBesideDocuments(outside, sources.filter(({ why }) => why === null).length, today, on, askWith)
    }
    const days = daysIn(output, objectOf(read), timeZone).map((one) => ({ ...one, isTheirs: isTheirs(read, forPerson) }))
    if (days.length === 0 || new Set(days.map(({ ids, day }) => ids[0] ?? day)).size > MOST_RECORDS) return null
    const found = (await before()).flatMap(({ pages }) => pages.flatMap(({ holds }) => (holds ? [holds] : [])))
    const outside = outsideOf(found, days, today)
    return outside && outside.of !== null ? tellBesideRecord(outside) : null
  }

  /** Null: nothing of it was taken out of a document that holds on other days. */
  async look(asked: ActionOfAnotherDay): Promise<OfAnotherDay | null> {
    const { scope, requestKey, input, fields, documents, timeZone, now, objectOf, isTheirs } = asked
    const reads = documents.filter(({ pages }) => pages.some(({ holds }) => holds !== undefined))
    if (reads.length === 0) return null
    const all = await this.parts.said.each(scope, asked.observationIds)
    const said = strings(input)
    const known = daysOf(all, objectOf, isTheirs, timeZone, now)
    // whoever does something with the order 4711 means the day of that one
    const meant = known.filter(({ ids }) => ids.some((id) => said.has(id)))
    const days = meant.length > 0 ? meant : known
    const today = dayIn(now.toISOString(), timeZone)
    const isOutside = (spans: readonly DocumentSpan[] | undefined): boolean => spans !== undefined && (days.length > 0 ? days.every(({ day }) => !holdsOn(spans, day)) : !holdsOn(spans, today))
    const outside = reads.map((read) => ({ read, pages: read.pages.filter(({ holds }) => isOutside(holds)) })).filter(({ pages }) => pages.length > 0)
    if (outside.length === 0) return null

    const answers = await this.documentsOf(scope, documents.map(({ observationId }) => observationId))
    const isOf = ({ observationId }: DocumentRead, { page, version }: SourceDocument): boolean => outside.some(({ read, pages }) => read.observationId === observationId && pages.some((one) => one.page === page && one.version === version))
    const found = documents.flatMap((read) => (answers.get(read.observationId) ?? []).filter(({ why }) => why === null).map((one) => ({ read, one, isOutside: isOf(read, one) })))
    const wrong = found.filter((one) => one.isOutside)
    const keysOf = (texts: readonly string[]): Set<string> => new Set(texts.flatMap((text) => saidNumbersIn(text).flatMap(({ keys }) => keys)))
    const theirs = keysOf(wrong.flatMap(({ one }) => one.holds?.says ?? []))
    // what another document says that holds then, or a system, a rule or a colleague, does not come from the wrong one alone
    const others = keysOf([...found.filter((one) => !one.isOutside).flatMap(({ one }) => one.holds?.says ?? []), ...saidByUs(all, objectOf)])
    const plain = new Set(all.flatMap(({ by, value, read }) => ((by === 'system' && read && objectOf(read.tool) !== 'documents') || by === 'rule' ? [...strings(value ?? null)].flatMap((text) => (/^-?\d+(?:[.,]\d+)?$/u.test(text) ? [...numbersIn(text)] : [])) : [])))
    const numbers = numbersOf(asked.tool, input, fields).filter(({ keys }) => keys.some((key) => theirs.has(key)) && !keys.some((key) => others.has(key)) && !plain.has(keys[0]!.split(' ')[0]!))
    // an answer that was held to approved documents rests on them, whatever it says, where none of them held then
    const hasRight = found.some((one) => !one.isOutside && one.one.holds && one.one.holds.spans.length > 0)
    const decided = hasRight ? [] : outside.filter(({ read, pages }) => read.isDecided && pages.some(({ holds }) => holds!.some(({ by }) => by !== 'words')))
    if (numbers.length === 0 && decided.length === 0) return null

    const taken = wrong.filter(({ read, one }) => decided.some((each) => each.read === read) || [...keysOf(one.holds?.says ?? [])].some((key) => numbers.some(({ keys }) => keys.includes(key))))
    const first = days.toSorted((a, b) => a.day.localeCompare(b.day)).at(-1)
    const day = first?.day ?? today
    const shown: OtherDay = {
      says: [...new Set(numbers.map(({ words }) => words))].slice(0, MOST_SHOWN),
      documents: taken.slice(0, MOST_SHOWN).map(({ read, one }) => {
        const span = spanOutside(one.holds!.spans, day)
        const isHidden = isTheirs(read.tool, read.forPerson)
        return { title: isHidden ? null : one.title, address: isHidden ? null : one.address, from: span?.from ?? null, until: span?.until ?? null }
      }),
      of: first ? { kind: first.kind, day: first.isTheirs ? null : first.day } : null, day,
    }
    if (shown.documents.length === 0) return null
    return { shown, isHeard: await this.isHeard(scope, requestKey, shown.says) }
  }

  private async days({ scope, observationIds, objectOf, isTheirs, timeZone, now }: Now): Promise<KnownDay[]> {
    return daysOf(await this.parts.said.each(scope, observationIds), objectOf, isTheirs, timeZone, now)
  }

  /** What these reads have found, with what each document says of its days. */
  private async documentsOf(scope: RunScope, observationIds: readonly string[]): Promise<Map<string, SourceDocument[]>> {
    const wanted = new Set(observationIds)
    const found = new Map<string, SourceDocument[]>()
    for (const event of await this.events(scope, 'action.done')) {
      if (event.type === 'action.done' && 'documents' in event && wanted.has(event.receipt)) found.set(event.receipt, (event.documents as SourceDocument[]).map((one) => ({ ...one, parts: [] })))
    }
    return found
  }

  /** Whether this run was told of each of these before. Who sends them once more means them so, and a person decides. */
  private async isHeard(scope: RunScope, requestKey: string, says: readonly string[]): Promise<boolean> {
    const heard = new Set<string>()
    let isTold = false
    for (const event of await this.events(scope, 'action.refused', (runId, key) => runId === scope.runId && key === requestKey)) {
      if (event.type !== 'action.refused' || event.problem.code !== ANOTHER_DAY) continue
      isTold = true
      const { details } = event.problem
      const words = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.says : null
      if (Array.isArray(words)) for (const word of words) if (typeof word === 'string') heard.add(word)
    }
    return isTold && says.every((word) => heard.has(word))
  }

  /** `isOwn`: the same request comes again after a restart, and hears the same again. */
  private async events({ areaId, runId, caseId }: RunScope, type: 'action.done' | 'action.refused', isOwn: (runId: string, requestKey: string) => boolean = () => false) {
    const { store, keys } = this.parts
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, { areaId, caseId }), events: (await listEventsOfFamily(tx, runId, [type])).events }), 'gateway.which-day')
    const all = []
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      if (!('requestKey' in event && isOwn(row.runId, event.requestKey as string))) all.push(event)
    }
    return all
  }
}

const daysIn = (value: Json, of: string | null, timeZone: string): CaseDay[] => caseDaysIn(value, { of, dayOfMoment: (moment) => dayIn(moment, timeZone) })

/** A system knows the day better than a letter, so what people have written counts only where no system says one. */
function daysOf(all: readonly Said[], objectOf: Now['objectOf'], isTheirs: Now['isTheirs'], timeZone: string, now: Date): KnownDay[] {
  const known: KnownDay[] = []
  const written: KnownDay[] = []
  for (const { by, value, texts, read, at } of all) {
    if (by === 'agent' || (read && objectOf(read.tool) === 'documents')) continue
    if (value !== undefined) known.push(...daysIn(value, read ? objectOf(read.tool) : null, timeZone).map((one) => ({ ...one, isTheirs: read !== undefined && isTheirs(read.tool, read.forPerson) })))
    if (by === 'person' || by === 'others' || by === 'answer') written.push(...texts.flatMap((text) => caseDaysOfText(text, dayIn((at ?? now).toISOString(), timeZone))).map((one) => ({ ...one, isTheirs: false })))
  }
  return known.length > 0 ? known : written
}

const strings = (value: Json): Set<string> => {
  const found = new Set<string>()
  const look = (one: Json): void => {
    if (typeof one === 'string' || typeof one === 'number') found.add(String(one).trim())
    else if (typeof one === 'object' && one !== null) Object.values(one).forEach((each) => each !== undefined && look(each))
  }
  look(value)
  return found
}

/** What systems, rules and colleagues have said, and not whoever has written to us. */
const saidByUs = (all: readonly Said[], objectOf: Now['objectOf']): string[] =>
  all.flatMap(({ by, texts, read, isOutside }) => (by === 'rule' || (by === 'answer' && !isOutside) || (by === 'system' && !(read && objectOf(read.tool) === 'documents')) ? texts : []))

/** The numbers of the input that say what somebody gets, in its texts and in its fields of money. */
function numbersOf({ id, title, input: schema, action }: ActionOfAnotherDay['tool'], input: JsonObject, fields: readonly string[] | undefined): Array<{ words: string; keys: string[] }> {
  const isOfModel = (path: string): boolean => fields === undefined || fields.includes(path.split('/')[1]!)
  const texts = textsOfInput({ id, title, description: action.description }, schema, input).texts.filter(({ path, isTemplate }) => !isTemplate && isOfModel(path))
  const money = amountsIn(schema, input).filter(({ field, currency }) => currency !== null && (fields === undefined || fields.includes(field))).map(({ size, value, currency }) => ({ words: `${value} ${currency}`, keys: [`${size} ${currency}`] }))
  return [...texts.flatMap(({ text }) => saidNumbersIn(text)), ...money]
}

interface Outside {
  span: DocumentSpan
  /** How many of the documents. */
  count: number
  /** Null: nobody says of which day the case is, and it does not hold today. */
  of: KnownDay | null
}
function outsideOf(found: ReadonlyArray<readonly DocumentSpan[]>, days: readonly KnownDay[], today: string): Outside | null {
  const all = found.flatMap((spans): Array<Omit<Outside, 'count'>> => {
    if (days.length === 0) {
      const span = spanOutside(spans, today)
      return span ? [{ span, of: null }] : []
    }
    const of = days.find(({ day }) => !holdsOn(spans, day))
    // of several orders one can be older, and each of them is looked at by itself when something is done
    return of ? [{ span: spanOutside(spans, of.day)!, of }] : []
  })
  return all.length === 0 ? null : { ...all[0]!, count: all.length }
}

const THINGS: Record<CaseDay['kind'], string> = { order: 'order', purchase: 'purchase', contract: 'contract', booking: 'booking', trip: 'trip', expense: 'expense', damage: 'damage' }
const spanWords = ({ from, until }: Pick<DocumentSpan, 'from' | 'until'>): string => (from === null ? `only until ${until}` : until === null ? `only from ${from} on` : `only from ${from} to ${until}`)
/** `ask`: how it finds what held then. */
const whatThen = (ask: string): string =>
  `Something else can have held on that day. ${ask} Where you find nothing that held then, say that you do not know, and do not tell anybody a period, a price or a right out of the other text.`
const WITH_WORDS = 'Look for it, such as with the year in your words, or in what the systems say about this case.'

/** No title stands here: an agent takes this for our own words, and anybody can give a file any name. */
function tellBesideDocuments({ span, count, of }: Outside, all: number, today: string, on: string | null, askWith: string | null): string {
  const these = count === 1 ? (all === 1 ? 'This document holds' : 'One of these documents holds') : `${count} of these documents hold on other days. The first of them holds`
  if (of === null) return `${these} ${spanWords(span)}, and ${on === null ? `today is ${today}` : `you have asked for ${on}`}. Do not take a period, a price or a right from it, unless what you work on is of a day on which it holds.`
  return `${these} ${spanWords(span)}, and the ${THINGS[of.kind]} of this case is of ${of.day}. ${whatThen(askWith === null || on === of.day ? WITH_WORDS : `Ask this once more with "${of.day}" as "${askWith}".`)}`
}
const tellBesideRecord = ({ span, count, of }: Outside): string =>
  `The ${THINGS[of!.kind]} is of ${of!.day}, and ${count === 1 ? 'a document that you have read before holds' : 'documents that you have read before hold'} ${spanWords(span)}. ${whatThen(WITH_WORDS)}`

/** What an agent hears before a person is asked. */
export function tellOtherDay({ says, documents, of, day }: OtherDay): string {
  const [first] = documents
  const what = says.length === 0 ? 'What you have decided rests on a document that holds' : `${says.map((word) => `“${word}”`).join(', ')} ${says.length === 1 ? 'stands' : 'stand'} in a document that holds`
  const than = of === null ? `today is ${day}` : `the ${THINGS[of.kind]} of this case is ${of.day === null ? 'of another day' : `of ${of.day}`}`
  return [
    `${what} ${spanWords(first!)}, and ${than}.`,
    'Look for what held on that day, and write that. Where you find nothing, say that a colleague looks at it, without a number.',
    'When the document itself says that it holds for this case too, send it again: then a person decides.',
  ].join('\n')
}
export const detailsOfOtherDay = ({ says }: OtherDay): JsonObject => ({ says })
