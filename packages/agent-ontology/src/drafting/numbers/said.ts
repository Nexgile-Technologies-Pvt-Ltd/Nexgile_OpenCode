/**
 * What code makes of the numbers of a model (DRF-2, docs/cloud/company-map-drafts.md). Nothing in an answer is trusted:
 *
 * - **Names.** Each one has to be a thing, a table or a column of the map, and the number has to work out as every number of the map does (`checkAcross`).
 * - **Limits and states.** A number of days, an amount, or the "X" of a state has to stand in a sentence that the number names, or in the words of its columns. When nobody has written it down, a
 *   person is asked, and the model may only propose what to choose from.
 * - **Money.** Amounts in several currencies are never added up as they stand, and a currency has to be said somewhere.
 * - **Words.** A sentence that holds a name or a number that is nowhere in the data goes, and an order to a program too.
 *
 * What could not be taken goes back to the model once, each with its reason.
 */
import { isNoUnit, isOfColumn, isSameName } from '@nexgile/agent-spec/asked'
import { startOf } from '@nexgile/agent-spec/cut'
import { closest, parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { checkAcross, checkNumber, fieldOfThing, idOfName, isObjectPlace, isWay, namesInText, NUMBER_FUNCTIONS, nameOfId, objectPlace, placeId, ratesFor, Reach, type MapForNumbers, type NameAt } from '@nexgile/agent-spec/meanings'
import { isSeveralRows, keyFields, leadingPart, type BusinessObject, type MapThing, type ObjectField, type PackageNumber } from '@nexgile/agent-spec/schema'
import { sentenceOf } from '../../across/with-model.ts'
import { isCurrency, nameOver, type SaidNumber } from '../../from-queries/index.ts'
import { listOf, usableText } from '../../from-sql/model.ts'
import { nameKey, stemsOf, standsIn } from '../../papers/stems.ts'
import { daysBack, lookingBack } from './back.ts'
import { countsFirstDay, evidenceOf, type Evidence, saidOfRate, saysCurrency, saysDays } from './evidence.ts'
import { happenedIn, saysItsDay } from './happened.ts'
import { signedBy, termsIn, type Term } from './money.ts'
import { leavesOutIn, speaksOf } from './left-out.ts'
import { singular, wordsOf } from '../../from-sql/names.ts'
import { calledIn, isQuantity, namesMoney, saysNothingAddedUp } from './names.ts'
import { isOfLast, longAgoIn, saidBeside, speaksOfNone } from './nothing.ts'
import { countedBy, onlyKey, onlyKeyOfHistory, thingsFrom } from './homes.ts'
import { columnIn, conditionsIn, everyPart, parsed } from './parts.ts'
import type { NumbersGiven } from './question.ts'
import { isSame, measureIn, measureOf, type Measure } from './same.ts'
import { fieldNamed, homeIn, inShownNames, isClosed, isPartOf, shownNames, type At, type Home, type ShownNames } from './shown.ts'
import { withStates } from './states.ts'
import { lateByToday } from './waiting.ts'

/** A limit for which a person is asked: 30, 60 or 90 days? */
export interface OpenLimit {
  question: string
  choices: number[]
  /** With `{limit}` in its place. */
  formula: string
  where: string | null
}
/** "Cancelled", in a column that has it in no row. */
export interface NoState { value: string; column: string }
export interface ModelNumber {
  /** `orders-on-time`: in the formulas of the others it is called `orders_on_time`. */
  id: string
  /** The number that is counted already and that it means, by its id in the question. Both can be counted in different ways. */
  is: string | null
  title: string
  description: string | null
  also: string[]
  said: SaidNumber
  /** Objects with what it needs of them, and only those that change. */
  objects: BusinessObject[]
  /** The one of `ownThing` over which it goes. Null: the map has its thing, or it goes over a table. */
  thing: MapThing | null
  measure: Measure
  /** The objects through whose rows it goes, the first one first. */
  tables: string[]
  /** Sentences of papers that say how it is counted. */
  sentences: string[]
  /** Other numbers in its formula, by their ids. */
  needs: string[]
  /** Conditions that the company says and that its table cannot take, because it leads nowhere. */
  leftOut: string[]
  /** States that it leaves out and that no row of the source has, each with the title of its column. */
  nowhere: NoState[]
  limit: OpenLimit | null
  /** As the model wrote it, for its second look. */
  written: { over: string; formula: string; where: string; day: string; unit: string; /** The day whose rate changes its amounts, when they are in several currencies. */ rate: string | null }
  raw: Record<string, unknown>
}
export interface NumberProblem { name: string; problem: string }
export interface ReadNumbers {
  /** Each after those that it needs. */
  numbers: ModelNumber[]
  problems: NumberProblem[]
  /** Those that could not be taken, as the model wrote them. */
  again: Record<string, unknown>[]
}
export interface ReadingWith {
  given: NumbersGiven
  /** What the model got to read: names and numbers of its sentences have to stand there. */
  data: string
  /** How each number is counted that it was told, by its id in the question. */
  found: ReadonlyMap<string, { said: SaidNumber; measure: Measure }>
  /** What was taken of its first answer. */
  before?: readonly ModelNumber[]
}

const MOST_NUMBERS = 80
/** Its words, in whatever order they stand. */
const inAnyOrder = (title: string): string => wordsOf(title).map(singular).filter((word) => word !== 'of' && word !== 'the').toSorted().join(' ')
const isOneName = (a: string, b: string): boolean => calledIn(a, null).name === calledIn(b, null).name || inAnyOrder(a) === inAnyOrder(b)
const MOST_PROBLEMS = 2
/** Things to which a table leads and that are tried for a number. */
const MOST_HOMES = 5
const LIMIT = /\{\s*limit\s*\}/g
/** Stands in its place while a text is read. */
const MARK = '987654321'
const CURRENCY = /^[A-Z]{3}$/
const ENGLISH_WORD = /^[a-z][a-z ]{2,}$/
/** The app knows the first three in every language, and the others are read everywhere. */
const MEASURES: ReadonlySet<string> = new Set('days hours minutes seconds weeks months years kwh mwh percent'.split(' '))
const isOfAsia = (text: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) && !/[a-z]/i.test(text)
/** They change how a number is written and not what it counts: a percent, hours in place of days, cents. */
const SCALES: ReadonlySet<number> = new Set([0, 1, 7, 12, 24, 60, 100, 1_000, 3_600, 1_000_000])
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
const wordOf = (value: unknown, most = 600): string => (typeof value === 'string' ? startOf(value.trim(), most) : '')
/** `order_line.product.cost`. What stands in quotes stays. */
const CHAIN = /"(?:[^"\\]|\\.)*"|(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*){2,}/g
/** `is_test == "yes"`, as people of other programs write it. */
const SAID_TRUE = /^(?:yes|true|y|1|ja)$/i
const SAID_FALSE = /^(?:no|false|n|0|nein)$/i

/** Why a number cannot be taken, in words for the model. */
class NotTaken extends Error {}
const stop = (why: string): never => { throw new NotTaken(why) }

type ThingPart = MapThing['in'][string]
interface Named { text: string; expr: Expr; names: NameAt[] }
/** `proven`: what the source writes for a state of which the sentences speak. */
interface States { nowhere: NoState[]; proven: Set<string> }
interface HomeOfOne extends Home { where: string; leftOut: readonly string[]; /** Nobody has spoken of this thing yet. */ isNew?: true }

export function readNumbers(json: Record<string, unknown>, { given, data, found, before = [] }: ReadingWith): ReadNumbers {
  const result: ReadNumbers = { numbers: [], problems: [], again: [] }
  const taken = new Map(before.map((one) => [one.id, one]))
  const names = new Set([...taken.keys(), ...Object.keys(given.map.numbers)])
  const shown = shownNames(given.map)
  let waiting = listOf(json.numbers).slice(0, MOST_NUMBERS).map((said) => inShownNames(said, given.map, shown)).flatMap((said) => {
    const name = wordOf(said.name, 60).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '')
    if (name === '') return []
    // the same number once more is one that was taken already
    if (names.has(idOfName(name))) return []
    names.add(idOfName(name))
    return [{ said, id: idOfName(name) }]
  })
  const all = waiting.map(({ said }) => said)
  const readerWith = (things: readonly ModelNumber[]): Reader => new Reader(withThings(given, things.flatMap(({ thing }) => thing ?? [])), data, found, taken, json.rates, all)
  let reader = readerWith(before)
  const not = (id: string, said: Record<string, unknown>, problem: string) => { result.problems.push({ name: nameOfId(id), problem }); result.again.push(said) }
  // a number of other numbers comes after them, in whatever order they were given
  for (let isMoving = true; isMoving && waiting.length > 0;) {
    const ids = new Set(waiting.map(({ id }) => id))
    const ready = waiting.filter(({ said, id }) => !numbersIn(said).some((one) => one !== id && ids.has(one)))
    isMoving = ready.length > 0
    for (const { said, id } of ready) {
      try {
        const number = reader.read(said, id)
        // counted the same way is the same number, whatever it is called
        const twin = [...taken.values()].find((one) => one.limit === null && number.limit === null && isSame(one.measure, number.measure))
        if (twin) { if (!twin.also.includes(number.title) && twin.title !== number.title) twin.also.push(number.title); continue }
        // the first one stands: a model that says one name twice has no second number, also as "Overdue amount" and "Amount overdue"
        if ([...taken.values()].some((one) => isOneName(one.title, number.title))) continue
        taken.set(id, number)
        result.numbers.push(number)
        // the next one over the same table goes over that thing too
        if (number.thing) reader = readerWith([...taken.values()])
      } catch (error) { if (!(error instanceof NotTaken)) throw error; not(id, said, error.message) }
    }
    waiting = waiting.filter((one) => !ready.includes(one))
  }
  for (const { said, id } of waiting) not(id, said, 'It is made of itself, over other numbers.')
  return result
}
/** As if the map had these things already. */
export const withThings = <Of extends Pick<NumbersGiven, 'map'>>(given: Of, things: readonly MapThing[]): Of =>
  (things.length === 0 ? given : { ...given, map: { ...given.map, things: { ...given.map.things, ...Object.fromEntries(things.map((one) => [one.id, one])) } } })
/** With the limit that a person chose. Null: the map has changed, and nobody can work it out any more. */
export function withLimit(number: ModelNumber, limit: string, map: MapForNumbers): ModelNumber | null {
  if (number.limit === null) return number
  const { formula, where } = number.limit
  const { where: _before, looks_back: _back, ...rest } = number.said
  const asked: SaidNumber = { ...rest, formula: formula.replace(LIMIT, limit), ...(where !== null && { where: where.replace(LIMIT, limit) }) }
  const said = lookingBack(asked)
  const measure = measureIn(said, map)
  return measure && { ...number, said, measure, limit: null }
}
/** The other numbers that its formula names, by their ids. */
const numbersIn = (said: Record<string, unknown>): string[] => (namesInText(wordOf(said.formula).replace(LIMIT, '1'), { over: 'thing', isFormula: true }) ?? []).flatMap(({ name, isNumber }) => (isNumber ? [idOfName(name)] : []))

/** Made of other numbers alone: it has no row and no day of its own. */
const isOfOthers = (formula: string): boolean => { const names = namesInText(formula, { over: 'thing', isFormula: true }) ?? []; return names.length > 0 && names.every(({ isNumber }) => isNumber) }

class Reader {
  private readonly sentences: ReadonlyMap<string, string>
  private readonly names: ShownNames
  private readonly reach: Reach
  /** The column with the day whose rate counts for every amount. Empty: nobody has said it. */
  private readonly rateDay: string
  constructor(private readonly given: NumbersGiven, private readonly data: string, private readonly found: ReadingWith['found'], private readonly taken: ReadonlyMap<string, ModelNumber>, private readonly saidRates: unknown, private readonly all: readonly Record<string, unknown>[]) {
    this.sentences = new Map(given.sentences.map(({ id, text, word }) => [id, `${word}. ${text}`]))
    this.names = shownNames(given.map)
    this.reach = new Reach(given.map)
    this.rateDay = this.shorter(this.rateDayOf(all))
  }

  /** Said once for all amounts. Otherwise, when a sentence about currencies says it of one of them, it holds for the others too: the company has one way to change its money. */
  private rateDayOf(all: readonly Record<string, unknown>[]): string {
    const ofAll = typeof this.saidRates === 'object' && this.saidRates !== null ? wordOf((this.saidRates as Record<string, unknown>).day, 200) : ''
    if (ofAll !== '') return ofAll
    const days = new Set(all.flatMap((one) => { const day = wordOf(one.rate_day, 200); return day !== '' && this.speaksOfMoney(listOfWords(one.sentences, 10)) ? [day.includes('.') ? day : `${wordOf(one.over, 200)}.${day}`] : [] }))
    return days.size === 1 ? [...days][0]! : ''
  }
  private speaksOfMoney(ids: readonly string[]): boolean { return saysCurrency(ids.flatMap((id) => this.sentences.get(id) ?? [])) }

  read(said: Record<string, unknown>, id: string): ModelNumber {
    const ofTitle = { title: wordOf(said.title, 80), day: wordOf(said.day, 200) }
    // a number that is counted already stands as the company counts it
    const asMeant = (text: string): string => (this.found.has(wordOf(said.is, 10)) ? text : lateByToday(text, ofTitle))
    const [formula, where] = [said.formula, said.where].map((one) => asMeant(this.shorter(wordOf(one).replace(LIMIT, MARK)))) as [string, string]
    if (formula === '') stop('"formula" is missing.')
    let why: NotTaken | null = null
    for (const home of this.homesOf(wordOf(said.over, 200), { formula, where, day: this.shorter(wordOf(said.day, 200)) })) {
      try { return (home.isNew ? this.with(home.thing!) : this).readOver(said, id, formula, home) } catch (error) { if (!(error instanceof NotTaken)) throw error; why ??= error }
    }
    throw why ?? new NotTaken(`Nothing that "${wordOf(said.over, 200)}" leads to has everything that it needs.`)
  }

  private with(thing: MapThing): Reader { return new Reader(withThings(this.given, [thing]), this.data, this.found, this.taken, this.saidRates, this.all) }

  /** `order_line.product.cost` is the cost of the product, and `pupil.pupil_no.is_guest` says it of the pupil. */
  private shorter(text: string): string {
    return text.replace(CHAIN, (chain) => {
      if (chain.startsWith('"')) return chain
      const before = chain.split('.')
      const column = before.pop()!
      return `${before.findLast((name) => this.columnsNamed(name, column).length > 0) ?? before.at(-1)!}.${column}`
    })
  }
  /** The columns that `pupil.is_guest` can mean: a thing has those of each of its tables. */
  private columnsNamed(table: string, column: string): At[] {
    const { map } = this.given
    const thing = this.names.thing(table)
    const objects = [...(thing ? Object.values(thing.in).map(({ object }) => map.objects[object]!) : []), ...[this.names.object(table)].flatMap((one) => one ?? [])]
    return objects.flatMap((object) => { const field = this.names.field(object, column) ?? (thing ? fieldOfThing(map, thing, column)?.field ?? null : null); return field !== null && object.fields[field] ? [{ object: object.id, field, schema: object.fields[field] }] : [] })
  }

  private readOver(said: Record<string, unknown>, id: string, formula: string, home: HomeOfOne): ModelNumber {
    const { leftOut } = home
    let inFormula = this.named(formula, home, true)
    const day = this.dayOf(this.shorter(wordOf(said.day, 200)), { title: wordOf(said.title, 80), formula, home })
    const where = this.ofItsRows(home, inFormula.names, day)
    const is = this.found.has(wordOf(said.is, 10)) ? wordOf(said.is, 10) : null
    const title = this.words(said.title, 80) ?? stop('"title" is missing, or it holds a name that is nowhere in the data.')
    const asks = typeof said.asks === 'object' && said.asks !== null ? (said.asks as Record<string, unknown>) : null
    const choices = asks && Array.isArray(asks.choices) ? [...new Set(asks.choices.filter((one): one is number => typeof one === 'number' && Number.isFinite(one) && one > 0 && one <= 1_000_000))].slice(0, 3) : []
    const filled = (text: string): string => text.replaceAll(MARK, String(choices[0] ?? 0))

    const isOpen = `${formula} ${where}`.includes(MARK)
    if (isOpen && choices.length < 2) stop('{limit} needs "asks" with a question and two or three "choices".')
    const at = (name: string): At | null => this.inText(home, name)
    let inWhere = where === '' ? null : this.named(where, home, false)
    saysNothing(inFormula.expr)
    for (const name of summedAlone(inFormula.expr)) {
      const one = at(name)
      const column = one && this.names.column(one.object, one.field)
      if (column && saysNothingAddedUp(column)) stop(`Each row has a "${column}" of its own, and all of them added up say nothing. Take average(${name}), or leave the number out.`)
    }
    const used = [...new Set([...inFormula.names, ...(inWhere?.names ?? [])].flatMap(({ name, isNumber }) => (isNumber ? [] : [name])))].flatMap((name) => at(name) ?? [])
    // each number of a share has a day of its own
    const dayAt = day === '' ? null : this.fieldAt(home, day) ?? (isOfOthers(formula) ? null : stop(`There is no column "${day}" for "day".`))
    if (dayAt && !isDay(dayAt.schema)) stop(`"${day}" holds no day.`)

    const fields = [...used, ...(dayAt ? [dayAt] : [])]
    const sentences = this.sentencesFor(said.sentences, { title, more: [...listOfWords(said.also), nameOfId(id).replaceAll('_', ' ')], fields })
    const states: States = { nowhere: [], proven: new Set() }
    inFormula = this.asInSource(inFormula, { home, sentences, isFormula: true }, states)
    if (inWhere) inWhere = this.asInSource(inWhere, { home, sentences, isFormula: false }, states)
    const proof = evidenceOf([...sentences.map((one) => this.sentences.get(one)!), ...this.wordsAround(home, fields), ...(is === null ? [] : [this.found.get(is)!.said].flatMap((one) => [one.formula, one.where ?? '']))])
    const added = addedIn(inFormula.expr).flatMap((name) => at(name) ?? [])
    const terms = this.termsOf(inFormula.expr, at)
    const asTheyStand = terms.flatMap(({ columns, rates: taken }) => (taken.some((one) => this.isTakenSo(one)) ? [] : columns))
    const mixed = asTheyStand.find((one) => { const holder = this.holderOf(one); return holder !== null && !fixes(inWhere?.expr ?? null, holder.slice(holder.indexOf('.') + 1)) })
    const unclear = asTheyStand.find((one) => isMoney(one.field, one.schema) && this.holderOf(one) === null && !this.given.currencies.has(one.object) && this.mixedAbove(one.object) !== null)
    if (unclear) stop(this.ofParent(unclear, this.mixedAbove(unclear.object)!))
    if (mixed) this.hasNoRates(mixed, terms.find(({ columns }) => columns.includes(mixed))!)
    this.countsCredits(added, used)
    const rates = mixed ? this.ratesOf(home, mixed, { rateDay: this.shorter(wordOf(said.rate_day, 200)), dayAt, sentences }) : null
    for (const one of [inFormula, ...(inWhere ? [inWhere] : [])]) this.proves(one.expr, { home, proof, sentences, proven: states.proven })
    this.hasNone([inFormula.expr, ...(inWhere ? [inWhere.expr] : [])], { at, sentences })
    // one made of other numbers leaves out what those do
    if (!inFormula.names.some(({ isNumber }) => isNumber)) this.leavesOut(home, used, { names: [title, ...listOfWords(said.also)], meaning: wordOf(said.meaning, 400), sentences })
    this.countsWhatItSays(title, inFormula.text, { home, at, days: dayAt ? [dayAt] : used.filter(({ schema }) => isDay(schema)) })

    const ownDay = dayAt && this.nameOf(home, dayAt)
    // "in the last 90 days" is counted up to the day that somebody asks for, and so this day is the one of the number
    const back = isOfOthers(formula) ? null : this.fromFirstDay(lookingBack({ ...(home.thing && { thing: home.thing.id }), formula: filled(inFormula.text), ...(inWhere && { where: filled(inWhere.text) }), ...(ownDay !== null && { day: ownDay }) }), sentences)
    const backFrom = back?.looks_back === undefined ? null : back.day!
    const objects = this.withNeeds(inFormula.expr, { home, used, dayAt: dayAt ?? (backFrom === null ? null : at(backFrom)), rates, asTheyStand })
    const currencies = new Set(added.flatMap(({ schema }) => ('currency' in schema && schema.currency ? [schema.currency] : [])))
    const unit = this.unitOfRows(this.unitOf(said.unit, proof, rates?.into ?? null, currencies), inFormula, { title, home })
    const rows = back?.looks_back !== undefined ? back : { ...(inWhere && { where: filled(inWhere.text) }), ...(ownDay !== null && { day: ownDay }) }
    const now: SaidNumber = {
      ...(home.thing ? { thing: home.thing.id } : { object: home.object.id }), formula: filled(inFormula.text), ...(rows.where !== undefined && { where: rows.where }), ...(unit !== null && { unit }),
      ...(rates && { rates: { object: rates.object.id, ...(rates.day !== null && rates.day !== ownDay && { day: rates.day }) } }), ...(rows.day !== undefined && { day: rows.day }), ...(back?.looks_back !== undefined && { looks_back: back.looks_back }),
    }
    const map: MapForNumbers = { ...this.given.map, objects: { ...this.given.map.objects, ...Object.fromEntries([...this.changedBefore(), ...objects].map((one) => [one.id, one])) }, numbers: this.numbersWith(id, title, now) }
    const { number, problems } = checkAcross(id, map, new Reach(map))
    if (!number) {
      // the check of a number over one table says by itself what is wrong with it
      const all = problems.length > 0 || home.thing ? problems : checkNumber(asNumber(id, title, now) as Parameters<typeof checkNumber>[0], map.objects[home.object.id]!).problems
      stop(all.filter(({ severity }) => severity === 'error').slice(0, MOST_PROBLEMS).map(({ message }) => message).join(' ') || 'It cannot be worked out.')
    }
    const question = isOpen ? this.words(asks!.question, 200, ` ${choices.join(' ')}`) ?? stop('"asks" needs a question in one sentence.') : null
    const description = this.words(said.meaning, 400, ` ${[...literalsIn(inFormula.expr), ...(inWhere ? literalsIn(inWhere.expr) : [])].join(' ')}`)
    const open = (text: string): string => text.replaceAll(MARK, '{limit}')
    // with the rate of each row it comes out in one currency, and the map knows which one
    if (now.unit === undefined && number!.currency !== null && terms.some(({ rates: taken }) => taken.some(({ name }) => isRate(name.schema)))) now.unit = number!.currency
    return {
      id, is, title, description: isOpen ? null : description,
      also: listOfWords(said.also).filter((word) => standsIn(this.data, word) && word.toLowerCase() !== title.toLowerCase()).slice(0, 5),
      said: now, objects, thing: home.isNew ? home.thing : null, measure: measureOf(number!, map.objects), tables: [...new Set([...(home.thing ? [] : [home.object.id]), ...number!.parts.map(({ object }) => object)])], sentences,
      needs: [...new Set(inFormula.names.flatMap(({ name, isNumber }) => (isNumber ? [idOfName(name)] : [])))], leftOut: [...leftOut], nowhere: states.nowhere,
      limit: question === null ? null : { question, choices, formula: open(inFormula.text), where: inWhere && open(inWhere.text) },
      written: { over: wordOf(said.over, 200), formula: wordOf(said.formula), where: wordOf(said.where), day, unit: wordOf(said.unit, 20), rate: rates && (rates.day === null || rates.day === ownDay ? day : rates.named) }, raw: said,
    }
  }

  // ── names ──────────────────────────────────────────────────────────────────

  /**
   * A thing by its name, or a table. Over a table alone a number names only its own columns. One that needs another table goes over the thing to which its table belongs, and else over one to which each
   * of its rows leads: an invoice to its order. When there is none, its rows become a thing of their own. Where they cannot, a mark such as "is a test account" of another table is left out, and the number says so. Any other condition is a part of what is counted, and nothing stands in for it.
   */
  private homesOf(over: string, { formula, where, day }: { formula: string; where: string; day: string }): HomeOfOne[] {
    const { map } = this.given
    const thing = this.names.thing(over)
    if (thing) return [{ thing, object: map.objects[thing.in[leadingPart(thing)]!.object]!, where, leftOut: [] }]
    const object = this.names.object(over)
    if (!object) {
      const near = closest(over, [...Object.keys(map.things), ...Object.keys(map.objects)].map(this.names.table))
      return stop(`There is no thing and no table "${over}" for "over".${near === null ? '' : ` Did you mean "${near}"?`}`)
    }
    const alone: HomeOfOne = { thing: null, object, where, leftOut: [] }
    // the table of orders and the order are the same rows, and what people say about orders later on, such as that those of test accounts do not count, can be said of the thing only. Of a table with
    // several rows for one thing the company counts the thing
    const same = Object.values(map.things).filter((one) => { const part = one.in[leadingPart(one)]!; return part.object === object.id && (isSeveralRows(part) || keyFields(part).join('\n') === object.key.join('\n')) })
    if (same.length === 1) return [{ ...alone, thing: same[0]! }]
    const isOwn = (text: string, isFormula: boolean): boolean => (namesInText(text, { over: 'thing', isFormula }) ?? []).every(({ name, isNumber }) => !isNumber && (!name.includes('.') || this.names.object(name.slice(0, name.indexOf('.')))?.id === object.id))
    // amounts are changed by a table of rates only in a number over a thing
    const isMixed = this.hasTable && this.termsOf(parsed(formula), (name) => this.fieldAt(alone, name)).some(({ columns, rates }) => !rates.some((one) => this.isTakenSo(one)) && columns.some((at) => this.holderOf(at) !== null))
    const isAlone = isOwn(formula, true) && isOwn(day, false) && !isMixed
    const ways = thingsFrom(this.reach, map, object.id)
    // what counts "in the last 90 days" looks back from any day, and only a number over a thing can
    const looksBack = lookingBack({ thing: over, formula, where: where.replaceAll(MARK, '1'), ...(day !== '' && { day }) }).looks_back !== undefined
    // and only over a thing somebody with two numbers is one
    const moved = [...everyPart(parsed(formula))].flatMap((part) => { const at = part.kind === 'call' && part.name === 'count_different' ? this.fieldAt(alone, columnIn(part.args[0]!) ?? '') : null; return at ? this.movedPart(at) ?? [] : [] })[0]
    const far = ({ thing: one, length }: (typeof ways)[number]): number => length + (moved === undefined || Object.values(one.in).includes(moved) ? 0 : 100)
    const ofItself = (): HomeOfOne[] => { const mine = this.given.ownThing?.(object) ?? null; return mine ? [{ thing: mine, object, where, leftOut: [], isNew: true }] : [] }
    if (isAlone && isOwn(where, false)) return [...(looksBack || moved ? ways.toSorted((one, other) => far(one) - far(other)).slice(0, MOST_HOMES).map((way): HomeOfOne => ({ ...alone, thing: way.thing })) : []), ...(looksBack ? ofItself() : []), alone]
    const all = isAlone ? conditionsIn(where) : null
    // the thing that the number names itself comes first: the order of its lines, and not their product
    const named = new Set([formula, where, day].flatMap((text, at) => (namesInText(text, { over: 'thing', isFormula: at === 0 }) ?? []).flatMap(({ name }) => this.names.thing(name.slice(0, Math.max(0, name.indexOf('.'))))?.id ?? [])))
    const rankOf = ({ thing: one, length }: (typeof ways)[number]): number => length + (named.has(one.id) ? 0 : 100)
    return [
      ...ways.toSorted((one, other) => rankOf(one) - rankOf(other)).slice(0, MOST_HOMES).map((way): HomeOfOne => ({ thing: way.thing, object, where, leftOut: [] })),
      ...ofItself(),
      // how much of a plan was reached goes over no row of its own, and a plan leads nowhere: it stands where one of its two numbers stands
      ...(where === '' && isOfOthers(formula) ? [...new Set(numbersIn({ formula }).flatMap((id) => this.taken.get(id)?.said.thing ?? []))].map((id): HomeOfOne => ({ thing: map.things[id]!, object: map.objects[map.things[id]!.in[leadingPart(map.things[id]!)]!.object]!, where, leftOut: [] })) : []),
      ...(all?.every((one) => isOwn(one, false) || this.isMark(one)) ? [{ ...alone, where: all.filter((one) => isOwn(one, false)).join(' and '), leftOut: all.filter((one) => !isOwn(one, false)) }] : []),
    ]
  }

  /** `not pupil.is_guest`: whether a row of another table carries a mark or not. */
  private isMark(condition: string): boolean {
    const expr = parsed(condition)
    const [table, column] = columnIn(expr.kind === 'not' ? expr.of : expr)?.split('.') ?? []
    return table !== undefined && column !== undefined && this.columnsNamed(table, column).some(({ schema }) => schema.type === 'boolean')
  }

  /** The text in the names of the map. */
  private named(text: string, home: Home, isFormula: boolean): Named {
    let now = this.withTrue(isFormula ? this.counted(text, home) : text, home)
    const counted = new Set(isFormula ? [...everyPart(parsed(now))].flatMap((part) => (part.kind === 'call' && part.name === 'count_different' && part.args[0]?.kind === 'reference' ? [part.args[0].from] : [])) : [])
    for (const { name, from, isNumber } of (namesInText(now, { over: 'thing', isFormula }) ?? []).toReversed()) {
      if (isNumber) continue
      const found = this.fieldAt(home, name) ?? stop(this.whyNotThere(home, name))
      const at = counted.has(from) ? this.ownKey(home, found) : found
      now = `${now.slice(0, from)}${this.nameOf(home, at)}${now.slice(from + name.length)}`
    }
    if (!isFormula) this.isAsked(parsed(now), home)
    const read = parseExpression(now, { inRows: true, ofTables: home.thing !== null })
    if (!read.ok) return stop(`${isFormula ? '"formula"' : '"where"'}: ${startOf(read.problem.message, 300)}`)
    return { text: now, expr: read.expr, names: namesInText(now, { over: home.thing ? 'thing' : 'object', isFormula }) ?? [] }
  }
  /** What was on time or late counts by the day on which it happened, whichever day the model named, unless the company says another one. */
  private dayOf(day: string, { title, formula, home }: { title: string; formula: string; home: HomeOfOne }): string {
    const one = happenedIn(formula, home.where)
    const [happened, planned, own] = [one?.happened, one?.planned, day].map((name) => { const at = name ? this.fieldAt(home, name) : null; return at && isDay(at.schema) ? at : null })
    if (!one || !happened || !planned || happened.object !== planned.object) return day
    if (!own) return one.happened
    if ([happened, planned].some(({ object, field }) => own.object === object && own.field === field)) return day
    const { objects, things } = this.given.map
    const around = [objects[own.object]!.title, ...Object.values(things).filter((thing) => isPartOf(thing, objects[own.object]!)).map((thing) => thing.title)]
    return saysItsDay(this.sentences.values(), { title, day: own.schema.title ?? own.field.replaceAll('_', ' '), around }) ? day : one.happened
  }
  /** "At most 90 days old, and the day on which we count is the first of them" is 90 days. The first half alone is 91, and a small model stops there. */
  private fromFirstDay(said: SaidNumber, sentences: readonly string[]): SaidNumber {
    const days = said.looks_back === undefined ? null : daysBack(said.looks_back)
    return days === null || !countsFirstDay(sentences.map((id) => this.sentences.get(id)!), days - 1) ? said : { ...said, looks_back: `${days - 1} days` }
  }
  /** The different customers, over the orders: where nothing else speaks of an order, it would count everybody, also who never ordered anything. */
  private ofItsRows(home: HomeOfOne, names: readonly NameAt[], day: string): string {
    const { thing, object, where } = home
    const [key] = object.key
    if (thing === null || key === undefined || isPartOf(thing, object) || names.some(({ isNumber }) => isNumber)) return where
    const all = [...names.map(({ name }) => this.inText(home, name)), ...[...(namesInText(where, { over: 'thing', isFormula: false }) ?? []), ...(day === '' ? [] : [{ name: day }])].map(({ name }) => this.fieldAt(home, name))].map((one) => one?.object)
    if (all.some((id) => id === undefined || id === object.id || isWay(this.reach.to(id, object.id)))) return where
    const isPlain = where === '' || conditionsIn(where)!.length > 1 || parsed(where).kind !== 'logic'
    return `${where === '' ? '' : `${isPlain ? where : `(${where})`} and `}not is_missing(${this.names.column(object.id, key)})`
  }
  /**
   * The customers with an order, by the number that stands in the order. The same customer has another number in the CRM, and by that one nobody counts those whom only the ERP knows.
   */
  private ownKey({ thing: over, object }: Home, at: At): At {
    const { things, objects, links } = this.given.map
    const keyOf = (part: ThingPart): At => { const [field] = keyFields(part); return { object: part.object, field: field!, schema: objects[part.object]!.fields[field!]! } }
    const moved = over === null ? undefined : this.movedPart(at)
    if (moved && isWay(this.reach.to(object.id, moved.object))) return keyOf(moved)
    const thing = Object.values(things).find((one) => Object.values(one.in).some((part) => part.object === at.object && part.match === undefined && keyFields(part).join('\n') === at.field))
    if (!thing || isPartOf(thing, object)) return at
    const near = Object.values(thing.in).filter((part) => part.match === undefined && keyFields(part).length === 1 && Object.values(links).some(({ from, to }) => from.object === object.id && to.object === part.object))
    return near.length !== 1 || near[0]!.object === at.object ? at : keyOf(near[0]!)
  }
  /** Somebody with an old and a new number is one customer, and the orders have both: the table that says which number counts, where this column of an order leads there. */
  private movedPart({ object, field }: At): ThingPart | undefined {
    const { things, links } = this.given.map
    const leads = Object.values(links).flatMap(({ from, to }) => (from.object === object && to.object !== undefined && to.object !== object && from.fields?.join('\n') === field ? [`${to.object}\n${to.fields!.join('\n')}`] : []))
    return Object.values(things).flatMap((one) => Object.values(one.in)).find((part) => part.moved_to !== undefined && leads.includes(`${part.object}\n${keyFields(part).join('\n')}`))
  }
  /** Over the order of an invoice, `count()` would count orders. */
  private counted(text: string, { thing, object }: Home): string {
    const partner = onlyKeyOfHistory(object)
    if (partner !== null && (thing === null || thing.in[leadingPart(thing)]!.object !== object.id)) return countedBy(text, this.names.column(object.id, partner))!
    if (thing === null || isPartOf(thing, object)) return text
    const key = onlyKey(object)
    return countedBy(text, key && this.names.column(object.id, key)) ?? stop(`Nobody can count the rows of "${this.names.table(object.id)}" over "${nameOfId(thing.id)}".`)
  }
  /** `is_test == "yes"` is `is_test`: a column that is true or false is compared with nothing. And `paid_on != ""` asks whether it is there. */
  private withTrue(text: string, home: Home): string {
    const changes: { from: number; to: number; text: string }[] = []
    for (const part of everyPart(parsed(text))) {
      if (part.kind !== 'compare' || (part.op !== '==' && part.op !== '!=') || part.right.kind !== 'literal') continue
      const name = columnIn(part.left)
      const value = String(part.right.value)
      if (name !== null && part.right.type === 'text' && value.trim() === '') { changes.push({ from: part.from, to: part.to, text: `${part.op === '==' ? '' : 'not '}is_missing(${name})` }); continue }
      if (name === null || this.fieldAt(home, name)?.schema.type !== 'boolean' || !(SAID_TRUE.test(value) || SAID_FALSE.test(value))) continue
      changes.push({ from: part.from, to: part.to, text: SAID_TRUE.test(value) === (part.op === '==') ? name : `not ${name}` })
    }
    return changes.toSorted((one, other) => other.from - one.from).reduce((now, one) => `${now.slice(0, one.from)}${one.text}${now.slice(one.to)}`, text)
  }
  /** `not cancelled` of a column with an "X" in it says nothing. */
  private isAsked(expr: Expr, home: Home): void {
    if (expr.kind === 'logic') { this.isAsked(expr.left, home); this.isAsked(expr.right, home) }
    if (expr.kind === 'not') this.isAsked(expr.of, home)
    const name = columnIn(expr)
    const at = name ? this.inText(home, name) : null
    if (at && at.schema.type !== 'boolean') stop(`"${this.names.column(at.object, at.field)}" is not true or false. Compare it with the value that the words of the column or a sentence give: == "X".`)
  }
  private whyNotThere({ thing, object }: Home, name: string): string {
    const [table, column] = name.includes('.') ? (name.split('.') as [string, string]) : [null, name]
    const holder = table === null ? object : (() => { const other = this.names.thing(table); return other ? this.given.map.objects[other.in[leadingPart(other)]!.object]! : this.names.object(table) })()
    if (!holder) { const near = closest(table!, [...Object.keys(this.given.map.things), ...Object.keys(this.given.map.objects)].map(this.names.table)); return `There is no thing and no table "${table}".${near === null ? '' : ` Did you mean "${near}"?`}` }
    const all = Object.entries(holder.fields).filter(([, field]) => !isClosed(field) && field.personal !== true).map(([field]) => this.names.column(holder.id, field))
    return `"${table ?? (thing ? nameOfId(thing.id) : this.names.table(object.id))}" has no column "${column}". It has ${all.slice(0, 40).join(', ')}.`
  }
  private nameOf({ thing }: Home, { object, field }: Pick<At, 'object' | 'field'>): string { return thing === null ? field : nameOver(this.given.map, thing, object, field) }

  /**
   * A name that stands in the text of the map already. Without a table in front it is a column of the thing there, and in the question one of the table whose rows are counted: an order has the number of
   * its customer too, and both can be called the same.
   */
  private inText({ thing, object }: Home, name: string): At | null {
    return this.fieldAt({ thing, object: thing === null || isPartOf(thing, object) ? object : this.given.map.objects[thing.in[leadingPart(thing)]!.object]! }, name)
  }
  private fieldAt(home: Home, name: string): At | null { return fieldNamed(this.given.map, this.names, home, name) ?? this.onlyThere(home, name) }
  /** `customer_account.test_account` names the column that leads to the account, and no table. When the rows lead to one column only that is called so, it is that one. */
  private onlyThere({ thing, object }: Home, name: string): At | null {
    const [table, column] = name.includes('.') ? (name.split('.') as [string, string]) : [null, name]
    if (thing === null || (table !== null && (this.names.thing(table) ?? this.names.object(table)))) return null
    const { objects, things } = this.given.map
    const there = new Set([...this.reach.from(objectPlace(object.id))].flatMap(([place, way]) => (!isWay(way) ? [] : isObjectPlace(place) ? [placeId(place)] : Object.values(things[placeId(place)]!.in).map((part) => part.object))))
    const found = [...there].flatMap((id): At[] => { const field = this.names.field(objects[id]!, column); return field === null ? [] : [{ object: id, field, schema: objects[id]!.fields[field]! }] })
    return found.length === 1 ? found[0]! : null
  }

  private numbersWith(id: string, title: string, said: SaidNumber): MapForNumbers['numbers'] {
    const made = [...this.taken.values()].map((one) => [one.id, asNumber(one.id, one.title, one.said)] as const)
    return { ...this.given.map.numbers, ...Object.fromEntries(made), [id]: asNumber(id, title, said) }
  }
  private changedBefore(): BusinessObject[] { return [...this.taken.values()].flatMap(({ objects }) => objects) }
  private objectNow(id: string): BusinessObject { return this.changedBefore().findLast((one) => one.id === id) ?? this.given.map.objects[id]! }

  // ── what says so ───────────────────────────────────────────────────────────

  /** Two slips that a small model makes and does not see when it looks again: customers who ordered for new customers, and orders under the name of customers. */
  private countsWhatItSays(title: string, formula: string, { home, at, days }: { home: HomeOfOne; at: (name: string) => At | null; days: readonly At[] }): void {
    const { objects, things } = this.given.map
    const counted = NEW_ONES.test(title) ? at(/^count_different\(\s*([\w.]+)/.exec(formula)?.[1] ?? '') : null
    if (counted && !days.some(({ object }) => isKeyIn(objects[object]!, counted.field))) stop('It counts everybody who has one of these rows, and not only those who are new then. Take the column with the day on which each of them came, or leave the number out.')
    if (formula.trim() !== 'count()') return
    const words = new Set(stemsOf(title))
    const isNamed = (one: string): boolean => { const stems = stemsOf(one); return stems.length > 0 && stems.every((stem) => words.has(stem)) }
    if ([home.object.title, nameOfId(home.object.id), ...(home.thing ? [home.thing.title, nameOfId(home.thing.id)] : [])].some((one) => stemsOf(one).some((stem) => words.has(stem)))) return
    const other = Object.values(things).find((one) => one !== home.thing && isNamed(one.title))
    if (other) stop(`count() counts the rows of "${home.thing ? nameOfId(home.thing.id) : this.names.table(home.object.id)}", and its title speaks of "${other.title}". Count those with count_different(), or go over "${nameOfId(other.id)}".`)
  }
  /** "Without an order for 90 days" is nobody with an order that old: who has a new one too is counted then. Only the day of the last one says it. */
  private hasNone(all: readonly Expr[], { at, sentences }: { at: (name: string) => At | null; sentences: readonly string[] }): void {
    for (const { column, days } of all.flatMap((expr) => longAgoIn(expr))) {
      const own = at(column)
      if (!own || isOfLast(wordsOfColumn(own.field, own.schema))) continue
      const text = sentences.map((id) => this.sentences.get(id)!).find((one) => speaksOfNone(one) && evidenceOf([one]).hasNumber(days, true))
      if (text === undefined) continue
      // "not paid after 30 days" is said by what the bill has beside its day: no day of payment, or a state of which the sentence speaks
      const words = new Set(stemsOf(text))
      const isSaid = all.flatMap((expr) => saidBeside(expr, new Set([column]))).some(({ column: name, isEmpty, text: value }) => {
        const other = at(name)
        return other !== null && (isEmpty || [...wordsOfColumn(other.field, other.schema), value ?? ''].flatMap(stemsOf).some((stem) => words.has(stem)))
      })
      if (!isSaid) stop(`A sentence speaks of what did not happen for ${days} days, and this counts whatever has a day in "${this.names.column(own.object, own.field)}" that is older, also when it happened again since then. Only a column with the day of the last one can say it. When the tables have none, leave the number out: what the sentence says stays in the map.`)
    }
  }
  /** "Without the cancelled ones" in the sentence that says what it is, or in its own meaning, and nothing of it in what is counted. */
  private leavesOut(home: Home, used: readonly At[], { names, meaning, sentences }: { names: readonly string[]; meaning: string; sentences: readonly string[] }): void {
    const called = new Set(names.map(nameKey))
    // a sentence about sales says nothing of the number of orders, which may rest on it too
    const texts = [meaning, ...this.given.sentences.flatMap(({ id, word, text }) => (sentences.includes(id) && called.has(nameKey(word)) ? [text] : []))].filter((text) => text !== '')
    const isNamed = new Set(used.map(({ object, field }) => `${object}.${field}`))
    const around = new Set([home.object.id, ...Object.values(home.thing?.in ?? {}).map(({ object }) => object), ...used.map(({ object }) => object)])
    const said: Array<{ word: string; column: string; isNamed: boolean }> = []
    for (const id of texts.length === 0 ? [] : around) for (const [name, field] of Object.entries(this.given.map.objects[id]?.fields ?? {})) {
      if (isClosed(field)) continue
      for (const word of statesOf(field)) if (texts.some((text) => leavesOutIn(text, word))) said.push({ word, column: this.names.column(id, name), isNamed: isNamed.has(`${id}.${name}`) })
    }
    const [first] = said
    if (first && !said.some((one) => one.isNamed)) stop(`The words that explain it leave out "${first.word}", and neither "formula" nor "where" does. Say it there with "${first.column}", or leave the number out.`)
  }
  /** The sentences that it names and that are about it: a limit cannot rest on a sentence about something else. */
  private sentencesFor(value: unknown, { title, more, fields }: { title: string; more: readonly string[]; fields: readonly At[] }): string[] {
    const words = new Set([title, ...more, ...fields.flatMap(({ field, object, schema }) => [field.replaceAll('_', ' '), schema.title ?? '', this.given.map.objects[object]!.title])].flatMap(stemsOf))
    const named = [...new Set(listOfWords(value, 10))].filter((id) => { const text = this.sentences.get(id); return text !== undefined && stemsOf(text).some((stem) => words.has(stem)) })
    // what the papers say of this very name belongs to it, also when the model did not see it. Of several papers the newest one holds
    const own = this.given.sentences.filter(({ word }) => nameKey(word) === nameKey(title)).toSorted((a, b) => ((a.dated ?? '') < (b.dated ?? '') ? 1 : -1))[0]
    return own && !named.includes(own.id) ? [...named, own.id] : named
  }
  private wordsAround({ thing, object }: Home, fields: readonly At[]): string[] {
    const { objects } = this.given.map
    return [
      (thing as { description?: string } | null)?.description ?? '', ...[...new Set([object.id, ...fields.map((one) => one.object)])].map((id) => objects[id]!.description ?? ''),
      ...fields.flatMap(({ field, schema }) => wordsOfColumn(field, schema)),
    ]
  }

  /**
   * Each state as its source writes it: "canceled" for the "cancelled" of a handbook, and "ملغى" for "الملغاة". One that no row has leaves nothing out, and the number says so. What the map knows as the
   * word for a code is that code.
   */
  private asInSource(read: Named, { home, sentences, isFormula }: { home: Home; sentences: readonly string[]; isFormula: boolean }, states: States): Named {
    const all = [...this.sentences.values()]
    const text = withStates(read, ({ column, value, isLeftOut, isPart }) => {
      const at = this.inText(home, column)
      if (!at || isClosed(at.schema)) return undefined
      const { value_words: words, enum: fixed } = at.schema as { enum?: unknown[]; value_words?: { word: string; values: unknown[] }[] }
      // what a view counts, and what the table itself allows, is written as it stands there
      if (this.isCounted(value) || [...(fixed ?? []), ...(words ?? []).flatMap(({ values }) => values)].map(String).includes(value)) return undefined
      const codes = words?.find(({ word }) => nameKey(word) === nameKey(value))?.values.map(String)
      if (codes) return codes
      const texts = [...new Set([...sentences.map((id) => this.sentences.get(id)!), ...all.filter((one) => speaksOf(one, value))])]
      const seen = this.given.stateOf?.({ object: at.object, field: at.field, value, isLeftOut, ...(isPart && { isPart }), texts })
      const title = at.schema.title ?? at.field.replaceAll('_', ' ')
      if (isLeftOut && seen?.length === 0 && !states.nowhere.some((one) => one.value === value && one.column === title)) states.nowhere.push({ value, column: title })
      // what no sentence says stays as the model wrote it, and is refused in its words: those of the source are not for it
      for (const one of seen ?? []) states.proven.add(one)
      return seen
    })
    if (text === read.text) return read
    const again = parseExpression(text, { inRows: true, ofTables: home.thing !== null })
    return again.ok ? { text, expr: again.expr, names: namesInText(text, { over: home.thing ? 'thing' : 'object', isFormula }) ?? [] } : read
  }

  /** Each limit and each state in it has to be said by somebody. A sentence that names a state is one of its own, also when the model forgot to say so. */
  private proves(expr: Expr, { home, proof, sentences, proven }: { home: Home; proof: Evidence; sentences: string[]; proven: ReadonlySet<string> }): void {
    for (const one of literalsOf(expr)) {
      const value = Math.abs(Number(one.value))
      switch (one.is) {
        case 'scale': if (!SCALES.has(value) && !proof.hasNumber(value)) stop(`Nothing says "${one.value}".`); break
        // "what 90 of a hundred", "90 %" and "9 of 10" say 0.9
        case 'place': if (value !== 0.5 && ![value, 100 * value, 10 * value].some((said) => proof.hasNumber(Number(said.toFixed(4))))) stop(`Nothing says "${one.value}". When a sentence says it, name that sentence in "sentences". Otherwise take median(…), or leave the number out.`); break
        case 'number':
          // paid back "within 5 days" is not paid back on the same day
          if (one.ofDays && value <= 1 && !proof.hasNumber(value, true) && saysDays(sentences.map((id) => this.sentences.get(id)!))) stop(`A sentence that it names says how many days, and "${one.value}" is not what it says. Take the number of the sentence. When this number does not rest on that sentence, leave it out of "sentences".`)
          if (value !== 0 && value !== 1 && one.value !== MARK && !proof.hasNumber(value, one.ofDays)) stop(`Nothing says "${one.value}". When a sentence says it, name that sentence in "sentences". When nobody has written it down, write {limit} in its place and give "asks".`)
          break
        case 'day': if (!proof.hasText(one.value)) stop(`Nothing says the day "${one.value}".`); break
        case 'text': {
          const at = one.column === null ? null : this.inText(home, one.column)
          if (proof.hasText(one.value) || this.isCounted(one.value) || proven.has(one.value) || (at && evidenceOf(wordsOfColumn(at.field, at.schema)).hasText(one.value))) break
          if (one.value === MARK) stop('{limit} stands only in the place of a number, and without quotes.')
          // a word of one or two letters is in every text, and one of two signs is a whole word in Korean
          const said = [...this.sentences].find(([, text]) => speaksOf(text, one.value))
          if (said) { if (!sentences.includes(said[0])) sentences.push(said[0]) }
          else stop(`Nothing says that "${one.value}" is a value of ${at === null ? 'a column' : `"${this.names.column(at.object, at.field)}"`}. Name the sentence that says it in "sentences" and write it as that sentence does, in its own language and not translated, or leave the number out.`)
        }
      }
    }
  }

  /** A view that leaves out "cancelled" knows this state, also for other numbers than its own. */
  private isCounted(value: string): boolean { const quoted = JSON.stringify(value); return [...this.found.values()].some(({ said: { formula, where = '' } }) => formula.includes(quoted) || where.includes(quoted)) }

  private words(value: unknown, max: number, more = ''): string | null {
    const said = sentenceOf(value, { max, data: `${this.data} 100 1000 ${more}` })
    return 'text' in said ? said.text : null
  }
  private unitOf(value: unknown, proof: Evidence, into: string | null, currencies: ReadonlySet<string>): string | null {
    const unit = this.words(value, 20)
    if (into !== null) return unit === null || CURRENCY.test(unit) ? into : unit
    if (unit === null || !CURRENCY.test(unit)) return unit
    return proof.hasCurrency(unit) || currencies.has(unit) ? unit : null
  }
  /**
   * A model that finds no currency for the turnover of orders writes "orders", and then the card says "2,486,077 orders". And where a company writes Chinese, Japanese or Korean it writes "customers" all
   * the same, so what is counted is called there as the company calls it.
   */
  private unitOfRows(unit: string | null, { expr, text, names }: { expr: Expr; text: string; names: ReadonlyArray<{ isNumber: boolean }> }, { title, home }: { title: string; home: Home }): string | null {
    if (unit === null || isNoUnit(unit)) return null
    const rows = home.thing?.title ?? home.object.title
    const isAddedUp = isOfColumn(expr) && !names.some(({ isNumber }) => isNumber)
    if (isAddedUp && [rows, home.object.title].some((name) => name !== undefined && isSameName(unit, name))) return null
    if (!ENGLISH_WORD.test(unit) || MEASURES.has(unit) || !isOfAsia(title) || rows === undefined || !isOfAsia(rows)) return unit
    return /^count\(\s*\)$/.test(text.trim()) ? startOf(rows, 20) : null
  }

  // ── what it needs of the tables ────────────────────────────────────────────

  /** The order of a line, when orders are in several currencies and the line does not say in which one it is. */
  private mixedAbove(id: string): string | null { return Object.values(this.given.map.links).find(({ from, to }) => from.object === id && to.object !== id && to.object !== undefined && this.given.currencies.has(to.object))?.to.object ?? null }
  /** The column that names the currency of an amount: one beside it, or that of the order of a line, where the words of the column say "in the currency of the order". Null: it has none, or nobody says it. */
  private holderOf({ object, field, schema }: At): string | null {
    // whole cents are money too, where their name says so. Any other whole number counts something
    if (!(schema.type === 'string' && schema.format === 'decimal') && !(schema.type === 'integer' && isMoney(field, schema))) return null
    const own = this.given.currencies.get(object)
    if (own !== undefined) return own === field ? null : own
    const parent = isMoney(field, schema) && SAYS_WHOSE.test(wordsOfColumn(field, schema).join(' ')) ? this.mixedAbove(object) : null
    return parent === null ? null : `${nameOfId(Object.values(this.given.map.things).find((one) => one.in[leadingPart(one)]!.object === parent)?.id ?? parent)}.${this.given.currencies.get(parent)!}`
  }
  private termsOf(formula: Expr, at: (name: string) => At | null): Term<At>[] { return termsIn(formula, { nameIn: (part) => { const name = columnIn(part); return name === null ? null : at(name) }, columnOf: ({ field }) => field, isRate: ({ schema }) => isRate(schema) }) }
  /** How the numbers are counted that a place of the company has already. */
  private get today(): { id: string; terms: Term<At>[] }[] {
    return (this.ofToday ??= [...this.found].flatMap(([id, { said }]) => { const home = homeIn(said, this.given.map); return home ? [{ id, terms: this.termsOf(parsed(said.formula), (name) => fieldNamed(this.given.map, this.names, home, name)) }] : [] }))
  }
  private ofToday: { id: string; terms: Term<At>[] }[] | null = null
  /** Whether an amount is taken times a rate or by it, its name does not say, and the wrong one looks right. So it has to be done as a place of the company does it. Where the map says it, its check refuses the wrong one. */
  private isTakenSo({ name, op }: Term<At>['rates'][number]): boolean { return isRate(name.schema) || this.today.some(({ terms }) => terms.some(({ rates }) => rates.some((one) => one.op === op && isSameAt(one.name, name)))) }
  /** "n1 takes it times kurs", where a place has a rate for the amounts of this table or of the one to which its rows belong. */
  private takenToday({ object }: At): string | null {
    for (const { id, terms } of this.today) for (const { name, op } of terms.flatMap(({ rates }) => rates)) {
      if (name.object === object || name.object === this.mixedAbove(object)) return `${id} takes such an amount ${op === '*' ? 'times' : 'by'} "${this.names.column(name.object, name.field)}" of "${this.names.table(name.object)}" before it adds it up. Do the same, or leave the number out.`
    }
    return null
  }
  /** Whether a table says what a currency is worth. */
  private get hasTable(): boolean { return (typeof this.saidRates === 'object' && this.saidRates !== null) || Object.values(this.given.map.objects).some(({ rates }) => rates !== undefined) }
  /** An amount that no table of rates changes: whole cents, or one whose rate stands beside it. */
  private hasNoRates(amount: At, { rates }: Term<At>): void {
    const { object, field } = amount
    const inRow = this.hasTable ? undefined : ratesFor(this.holderOf(amount)!, this.objectNow(object).fields).find(({ to }) => to.currency !== null)
    if (inRow) stop(`${this.inSeveral(amount)} "${this.names.column(object, inRow.rate)}" has the exchange rate of each row: take ${this.names.column(object, field)} ${inRow.op} ${this.names.column(object, inRow.rate)}, which is in ${inRow.to.currency}.`)
    const [own] = rates
    const today = this.takenToday(amount)
    if (amount.schema.type !== 'integer' && (this.hasTable || (own === undefined && today === null))) return
    stop(`${this.inSeveral(amount)} ${today ?? (own ? `Nothing says whether an amount is taken times "${this.names.column(own.name.object, own.name.field)}" or by it. Leave the number out.` : 'No table of rates can change whole numbers. Leave the number out.')}`)
  }
  private inSeveral(amount: At): string {
    const holder = this.holderOf(amount)!
    return `"${this.names.column(amount.object, amount.field)}" is in several currencies, as "${holder.includes('.') ? holder : this.names.column(amount.object, holder)}" says, and they cannot be added up as they stand.`
  }
  /** A view takes the amounts of credit notes off. A sum that says nothing of them adds them to the turnover. The tax of a credit note and its lines are those of a credit note too. */
  private countsCredits(added: readonly At[], used: readonly At[]): void {
    const links = Object.values(this.given.map.links)
    const isNamed = ({ field, schema }: At): boolean => isAmount(schema) && [field, schema.title ?? ''].some(namesMoney)
    for (const amount of added.filter(isNamed)) {
      const ofDay = this.today.map(({ id, terms }) => ({ id, own: signedBy(terms, (one) => isSameAt(one, amount), isSameAt), isPlain: terms.some(({ columns }) => columns.some((one) => isSameAt(one, amount))),
        near: signedBy(terms, (one) => isNamed(one) && (one.object === amount.object || links.some(({ from, to }) => from.object === amount.object && to.object === one.object)), isSameAt) }))
      // one place adds it up as it stands: then both are right somewhere
      if (ofDay.some(({ own, isPlain }) => isPlain && own.length === 0)) continue
      for (const { id, near: [by, ...more] } of ofDay) {
        if (by && ![by, ...more].some((one) => used.some((other) => isSameAt(one, other)))) {
          stop(`${id} adds such amounts up for some rows and takes them off for others, by "${this.names.column(by.object, by.field)}" of "${this.names.table(by.object)}". Do the same for "${this.names.column(amount.object, amount.field)}" with a condition in each sum, or say in "where" which of them count, or leave the number out.`)
        }
      }
    }
  }
  private ofParent(amount: At, parent: string): string {
    const { object, field } = amount
    const today = this.takenToday(amount)
    if (today !== null) return `"${this.names.column(object, field)}" of "${this.names.table(object)}" belongs to one of "${this.names.table(parent)}", and those are in several currencies. ${today}`
    return `"${this.names.column(object, field)}" of "${this.names.table(object)}" belongs to one of "${this.names.table(parent)}", and those are in several currencies. Nothing beside it says in which one it is, so nobody can add it up. Take an amount of "${this.names.table(parent)}" in its place, or leave the number out.`
  }

  /** The table that says what a currency is worth, as the model named it once for all numbers, or as the map has it. */
  private ratesOf(home: Home, amount: At, { rateDay, dayAt, sentences }: { rateDay: string; dayAt: At | null; sentences: readonly string[] }): { object: BusinessObject; currency: string; since: string; rate: string; into: string; day: string | null; /** That day, as the model calls it. */ named: string } {
    const mixed = this.inSeveral(amount)
    const own = rateDay === '' ? null : this.fieldAt(home, rateDay)
    if (rateDay !== '' && (!own || !isDay(own.schema))) stop(`"${rateDay}" in "rate_day" is no column with a day.`)
    const said = typeof this.saidRates === 'object' && this.saidRates !== null ? (this.saidRates as Record<string, unknown>) : null
    // said for all amounts, and nothing for a number whose rows do not lead there. Another day of its own counts when one of its sentences speaks of currencies, and is a guess otherwise
    const ofAll = this.rateDay === '' ? null : this.fieldAt(home, this.rateDay)
    const isForAll = ofAll !== null && isDay(ofAll.schema) && !(own && this.speaksOfMoney(sentences))
    const [at, named] = isForAll ? [ofAll, this.rateDay] : [own, rateDay]
    const day = at && this.nameOf(home, at)
    if (day === null && !dayAt) stop(`${mixed} A rate holds for some days: say in "rate_day" which column has the day of an amount.`)
    this.isDaySaid((at && isDay(at.schema) ? at : dayAt)!)
    const known = Object.values(this.given.map.objects).filter(({ rates }) => rates !== undefined)
    const object = (said ? this.names.object(wordOf(said.table, 200)) : known.length === 1 ? known[0]! : null) ?? stop(`${mixed} Name the table of rates in "rates", or leave the number out.`)
    if (object.rates) return { object, ...object.rates, day, named }
    const table = this.names.table(object.id)
    if (said!.is_worth !== true) stop(`${mixed} The rates of "${table}" say it the other way round, and nobody can change amounts with them.`)
    const column = (part: 'currency' | 'since' | 'rate', fits: (one: ObjectField) => boolean, holds: string): string => {
      const name = wordOf(said![part], 200)
      const own = this.names.field(object, name.slice(name.indexOf('.') + 1))
      return own !== null && fits(object.fields[own]!) ? own : stop(`"${table}" has no column "${name}" with ${holds}.`)
    }
    const [currency, since, rate] = [column('currency', ({ type }) => type === 'string', 'a currency'), column('since', isDay, 'a day'), column('rate', isAmount, 'a rate')]
    const into = wordOf(said!.into, 3).toUpperCase()
    if (!CURRENCY.test(into) || !evidenceOf([object.description ?? '', ...Object.entries(object.fields).flatMap(([name, one]) => wordsOfColumn(name, one)), ...this.sentences.values()]).hasCurrency(into)) stop(`Nothing says that the rates of "${table}" are in "${into}".`)
    return { object, currency, since, rate, into, day, named }
  }

  /** "With the rate of the month in which the order was placed": the day of a bill is another one, and every amount in dollars would be a little wrong without anybody seeing it. */
  private isDaySaid(at: At): void {
    const withDay = Object.values(this.given.map.objects).filter((one) => Object.values(one.fields).some((field) => isDay(field)))
    const spokenOf = (text: string): BusinessObject[] => {
      const whole = withDay.filter((one) => standsIn(text, one.title))
      if (whole.length > 0) return whole
      // a "Sales order" is called an order there, when nothing else ends in this word
      const words = new Set(stemsOf(text))
      const ends = withDay.filter((one) => { const last = stemsOf(one.title).at(-1); return last !== undefined && words.has(last) })
      return ends.length === 1 ? ends : []
    }
    for (const [id, text] of this.sentences) {
      const rest = saidOfRate(text)
      const named = rest === null ? [] : spokenOf(rest)
      if (named.length > 0 && !named.some((one) => one.id === at.object)) stop(`"${id}" says whose day gives the rate: a day of "${named[0]!.title}", the table "${this.names.table(named[0]!.id)}", and not "${this.names.column(at.object, at.field)}" of "${this.names.table(at.object)}". Say that column in "day" of "rates", once for all numbers.`)
    }
  }
  private withNeeds(formula: Expr, { home, used, dayAt, rates, asTheyStand }: { home: Home; used: readonly At[]; dayAt: At | null; rates: ReturnType<Reader['ratesOf']> | null; asTheyStand: readonly At[] }): BusinessObject[] {
    const objects = new Map<string, BusinessObject>()
    const change = ({ object: id, field }: Pick<At, 'object' | 'field'>, by: (one: ObjectField) => ObjectField): void => {
      const object = objects.get(id) ?? this.objectNow(id)
      const before = object.fields[field]!
      if (isClosed(before)) stop(`Nobody may be asked about "${field}" of "${nameOfId(id)}".`)
      const after = by(before)
      if (after !== before) objects.set(id, { ...object, fields: { ...object.fields, [field]: after } })
    }
    const may = (right: 'show' | 'group' | 'add_up') => (one: ObjectField): ObjectField => {
      const rights = one.agents_may
      return rights === 'never' || rights?.includes(right) ? one : ({ ...one, agents_may: [...(rights ?? (right === 'show' ? [] : ['show' as const])), right] } as ObjectField)
    }
    for (const one of used) change(one, may('show'))
    // for an average each value only has to be seen: that of a price says nothing of a sum
    for (const name of addedIn(formula, SUM_ALONE)) { const at = this.inText(home, name); if (at && isAmount(at.schema) && !isRate(at.schema)) change(at, may('add_up')) }
    if (dayAt) change(dayAt, may('group'))
    if (!rates) return [...objects.values()]
    for (const at of asTheyStand) {
      // pieces of an order have no currency, although its row has one
      const holder = this.holderOf(at)
      if (holder === null) continue
      change(at, (one) => (one.type !== 'string' || one.currency_field !== undefined || one.currency !== undefined ? one : ({ ...one, currency_field: holder } as ObjectField)))
    }
    const { object, currency, since, rate, into } = rates
    const now = objects.get(object.id) ?? this.objectNow(object.id)
    if (!now.rates) objects.set(object.id, { ...now, rates: { currency, since, rate, into } })
    return [...objects.values()]
  }
}

// ── small things ─────────────────────────────────────────────────────────────

const asNumber = (id: string, title: string, said: SaidNumber): PackageNumber => ({ id, title, state: 'draft', ...said }) as unknown as PackageNumber
const isRate = (field: ObjectField): boolean => field.type === 'string' && field.rate !== undefined
const isDay = (field: ObjectField): boolean => field.type === 'string' && (field.format === 'date' || field.format === 'date-time')
/** An amount of money of which nothing says in which currency it is. */
const isMoney = (name: string, field: ObjectField): boolean => (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal' && field.currency === undefined && (field as { currency_field?: string }).currency_field === undefined))
  && ![name, field.title ?? ''].some(isQuantity) && [name, field.title ?? ''].some(namesMoney) && !saysCurrency([name.replaceAll('_', ' '), field.title ?? '', field.description ?? ''])
/** "New customers", "Neue Kunden": who came in that time. */
const NEW_ONES = /^(?:new|neue[nrsm]?|first-time)\s/i
const isKeyIn = ({ key }: BusinessObject, field: string): boolean => key.length === 1 && key[0] === field
/** "In the currency of the order": of which table it is, its words need not say, because its rows lead to one table with several currencies. */
const SAYS_WHOSE = /currency|währung|waehrung|devise|moneda|moeda|valuta|waluta/i
const isAmount = (field: ObjectField): boolean => field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')
const listOfWords = (value: unknown, most = 60): string[] => (Array.isArray(value) ? value.flatMap((one) => usableText(one, most, 'one') ?? []) : [])

function wordsOfColumn(name: string, field: ObjectField): string[] {
  const { also, examples, value_words: said } = field as { also?: string[]; examples?: unknown[]; value_words?: { word: string; values: unknown[] }[] }
  return [
    name.replaceAll('_', ' '), field.column?.replaceAll('_', ' ') ?? '', field.title ?? '', field.description ?? '', ...(also ?? []), ...('enum' in field && field.enum ? field.enum.map(String) : []), ...(examples ?? []).map(String),
    ...(said ?? []).flatMap(({ word, values }) => [word, ...values.map(String)]), ...('currency' in field && field.currency ? [field.currency] : []),
  ]
}

/** What a column with few values can hold, and the words that people have for it. */
function statesOf(field: ObjectField): string[] {
  const { examples, value_words: said } = field as { examples?: unknown[]; value_words?: { word: string }[] }
  return [...new Set([...('enum' in field && field.enum ? field.enum : []), ...(examples ?? []), ...(said ?? []).map(({ word }) => word)].filter((one): one is string => typeof one === 'string' && one.length <= 40))]
}

/** Columns whose values are added up, for a sum or for an average. */
function addedIn(formula: Expr, by: ReadonlySet<string> = ADDING): string[] {
  return [...new Set([...everyPart(formula)].flatMap((part) => (part.kind === 'call' && by.has(part.name) && part.args[0] ? [...everyPart(part.args[0])].flatMap((one) => columnIn(one) ?? []) : [])))]
}
/** Columns that are added up as they stand, without anything that they are multiplied with. */
const summedAlone = (formula: Expr): string[] => [...everyPart(formula)].flatMap((part) => (part.kind === 'call' && part.name === 'sum' && part.args[0] ? columnIn(part.args[0]) ?? [] : []))
const isSameAt = (one: At, other: At): boolean => one.object === other.object && one.field === other.field
/** Whether only one currency is left. */
const fixes = (where: Expr | null, currency: string): boolean =>
  where !== null && [...everyPart(where)].some((part) => part.kind === 'compare' && part.op === '==' && [part.left, part.right].some((one) => { const name = columnIn(one); const own = name?.slice(name.lastIndexOf('.') + 1); return own !== undefined && (own === currency || isCurrency(own)) }))
const ADDING: ReadonlySet<string> = new Set(['sum', 'average', 'median', 'percentile'])
const SUM_ALONE: ReadonlySet<string> = new Set(['sum'])
const COUNTING: ReadonlySet<string> = new Set([...NUMBER_FUNCTIONS])
/** A name for a part that is the same wherever it stands. */
const alike = (expr: Expr): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))
/** A share of itself, and hours out of whole days: both give a value, and it looks like a number of the company. */
function saysNothing(formula: Expr): void {
  const parts = [...everyPart(formula)]
  const counting = parts.filter((part) => part.kind === 'call' && COUNTING.has(part.name)).map(alike)
  if (counting.length > 1 && new Set(counting).size === 1 && parts.some((part) => part.kind === 'math' && part.op === '/'))
    stop('Above and below the line stands the same, so it is the same in every month. "where" holds for both: what only one of them counts stands inside of it, as in count(condition), and for amounts both are numbers of your list, which a third one names.')
  if (parts.some((part) => part.kind === 'math' && part.op === '*' && [part.left, part.right].some((one) => one.kind === 'call' && one.name === 'days_between') && [part.left, part.right].some((one) => one.kind === 'literal' && one.type !== 'boolean' && [24, 1_440].includes(Number(one.value)))))
    stop('days_between knows only whole days. Hours between two times are minutes_between(start, end) / 60.')
}
type Literal = { is: 'scale' | 'place'; value: string } | { is: 'day'; value: string } | { is: 'number'; value: string; ofDays: boolean } | { is: 'text'; value: string; column: string | null }
const isNumber = (expr: Expr): expr is Extract<Expr, { kind: 'literal'; type: 'whole' | 'decimal' }> => expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal')
/** Everything in a formula that is no name: somebody has to have said it. */
function* literalsOf(expr: Expr, column: string | null = null, isCompared = false, ofDays = false): Generator<Literal> {
  switch (expr.kind) {
    case 'literal':
      if (expr.type === 'text') yield { is: 'text', value: expr.value, column }
      else if (expr.type === 'date' || expr.type === 'time') yield { is: 'day', value: expr.value }
      else if (expr.type !== 'boolean') yield isCompared ? { is: 'number', value: expr.value, ofDays } : { is: 'scale', value: expr.value }
      return
    case 'compare': {
      const name = columnIn(expr.left) ?? columnIn(expr.right)
      const days = [expr.left, expr.right].some((side) => [...everyPart(side)].some((part) => part.kind === 'call' && part.name === 'days_between'))
      for (const side of [expr.left, expr.right]) yield* literalsOf(side, name, isNumber(side), days)
      return
    }
    case 'call': {
      const first = expr.args[0] ? columnIn(expr.args[0]) : null
      const isOfColumn = ['one_of', 'starts_with', 'contains'].includes(expr.name)
      for (const [at, one] of expr.args.entries()) {
        if (at === 1 && expr.name === 'percentile' && one.kind === 'literal') yield { is: 'place', value: String(one.value) }
        else yield* literalsOf(one, isOfColumn ? first : null, isOfColumn && isNumber(one))
      }
      return
    }
    case 'not':
    case 'minus': return yield* literalsOf(expr.of, column, isCompared, ofDays)
    case 'math':
    case 'logic': yield* literalsOf(expr.left); yield* literalsOf(expr.right); return
    default:
  }
}
const literalsIn = (expr: Expr): string[] => [...literalsOf(expr)].map(({ value }) => value)
