/**
 * "How many repairs did the workshop open?" counted every job, because nobody had written down that a job can be an inspection too, and "What did we charge for transport?" added francs to euros
 * (#2519). Which columns a query did not look at, the map says. What stands there, only the sources say. They are asked like by any other question, with the rights of whoever asks.
 */
import { type Askable, type AllOfTheirs, allOfTheirs, asItStandsIn, type CentsLimit, centsLimits, type CheckedQuestion, checkQuestion, codesChosen, explainsCodes, type FlagColumn, flagsUnsaid, inPlaceOfNames, type InPlaceOf, isDay, isFormOf, isOnlyOfToday, type KindColumn, lateForOpen, kindsBehind, kindsCounted, kindsElsewhere, kindsIn, linesOfWhom, type LedElsewhere, ledElsewhere, nearerGroup, numberOfRows, type OtherDay, otherDayIn, type RoundAbout, roundAbout, speaksOfCents, surelyOut, type TwoDays, twoDaysIn, withoutOwnNames, valueSaid, type WordChosen, wordsApart, wordsChosen, wordsLeft, wordsOf } from '@nexgile/agent-spec/asked'
import { allOfTheirRows, closedInPlace, codeChosen, goesByDay, goesByTwoDays, ofItsKind, withoutValues, wordLeftOut } from '@nexgile/shared/databases/answer-notes'
import { judgedIn, languageOf } from '@nexgile/shared/databases/asked-in'
import { GivenNumbers, plainDigits } from '@nexgile/shared/databases/given-numbers'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { type AcrossAnswer, hiddenIn } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import { type CountingEntry, countingEntries } from '../counting.ts'
import { timeLeftOut } from './its-time.ts'
import { leftOut, saysWhoCounts } from './named-in-map.ts'
import { noneLeftOut } from './none-of-it.ts'
import { type NotYetBegun, notYetBegun } from './not-yet-begun.ts'
import { notWritten, restAsked } from './not-written.ts'
import { partLeftOut, secondLeftOut } from './only-some.ts'
import type { AskingMap } from './with-map.ts'
import { dividesByWhat, type PerDay, speaksOfWorkingDays, takesEveryDay, takesMondayToFriday } from './working-days.ts'

/** So many columns are looked at for one answer, and no more: each is a question to a source. */
const MOST_COLUMNS = 3
/** Of the tables that a query does not use at all. The source is asked about each of them once for everybody who asks the same. */
const MOST_ELSEWHERE = 6
/** Of a column with more different texts the most frequent ones are enough. */
const MOST_VALUES = 40
/** So many values a model is told, when none of them is a word of the question. */
const MOST_TOLD = 12
/** Words in which people ask, and that say nothing about what they ask for. A question in another language is told once more than it needs to be. */
const ASKING = new Set((
  'what which when where whom whose many much more most less than were does have been with from into during until since before after each every their there these those this that our your last next first second third fourth current currently '
  + 'today right year years quarter month months week weeks days daily total number average highest lowest largest smallest biggest three four five seven eight '
  + 'wie viel viele wieviel wieviele gibt gab was wann welche welcher welches welchen wir haben hatten hatte sind waren wurden wurde unser unsere unserer unseren mit nach von vom bis seit zwischen pro jede jeder jedem alle aller heute aktuell derzeit '
  + 'gerade letzten letzte letzter jahr jahre quartal monat monate woche tage gesamt anzahl durchschnitt hoechsten hochsten meisten groessten grossten dazu davon '
  + 'january february march april june july august september october november december januar februar marz maerz mai juni juli oktober dezember'
  // "Through which channel did the most complaints come?" is asked for no kind of customer, and came split by one because of "come" (#2481)
  + ' about above across again against alone along already also always among another anybody anyone around because become behind being below beside besides between beyond both came come comes coming could doing done down either else enough even ever everybody everyone '
  // what somebody did with the amount says nothing of its kind
  + 'earn earned earning earnings bring brought generate generated verdient verdiente verdienten verdienen erzielt erzielte erzielten erzielen gebracht brachte brachten bringt bringen machte machten gemacht '
  + 'further gave gets getting give given gives goes going gone having here higher however itself just keep kept lower made make makes making might must near need never nobody none nothing often once only onto other others overall per perhaps please rather really same seen '
  + 'several should show shown some somebody something still such take taken takes tell than them then they thing things through throughout together took toward towards under upon very want wanted went whether while whole will within without would your '
  + 'aber allein also auch beide beiden dabei dadurch dann dass denn dessen diese diesem diesen dieser dieses doch dort durch eine einem einen einer eines einmal etwas ganz ganze ganzen gegen gegeben genau habe hier hinter ihre ihrem ihren ihrer immer insgesamt jetzt jemand '
  + 'kamen kann kein keine keinen koennen konnen kommen kommt liegen liegt machen macht manche mehr meiste mindestens muessen mussen nicht nichts niemand noch oder ohne schon sehr sein seine selbst sich sogar solche sollen sonst sowie stehen steht ueber uber ueberhaupt uberhaupt '
  + 'unter waehrend wahrend warum weil weniger wenigsten wenn werden wieder wird wohl wollen worden zusammen '
  // what was done with all of them: "Wie viele kWh haben wir abgerechnet?" heard of the kinds of the customers
  + 'billed charged counted abgerechnet verrechnet berechnet fakturiert ausgestellt geschrieben gestellt gehabt bekommen erhalten gemacht verbraucht entstanden eingegangen gekommen gezahlt verkauft'
).split(' '))

export interface StandsThere {
  /** Nothing in the query is of some day, and nothing in its numbers: it counts what is there now. */
  isOfToday: boolean
  /** What the amounts are in that are added up as they stand, for a model. */
  currencies: string[]
  /** Kinds that the question names and the query does not. `says` is for whoever reads the answer. */
  named: Array<{ says: string; tell: string }>
  /** Kinds of which none is a word of the question: it may mean one of them in another language. */
  open: string[]
  /** Kinds that are codes, and nobody has explained them: "companies" can be the customers of the kind "B". */
  codes: string[]
  /** The codes by which the query chooses, and nobody has explained them. Each is for whoever reads the answer, and the model hears the same. */
  guessed: string[]
  /** "L-20" and "14 days" that the question says, and neither the query nor a number of the company in it. Whoever asked heard it once, and the card says it when it stays so. */
  unsaid: string | null
  /** "Nothing" or "never", where the query takes those who have something (`none-of-it.ts`). It is in `unsaid` too. */
  none: string | null
  /** What runs until today counts, and nobody looks at whether it has begun: contracts of next year among those that run. */
  begun: NotYetBegun | null
  /** The same of a part of the rows, such as "forklifts only", where the query takes all of them. `at`: where a source has a value that is called so. */
  part: { said: string; isSure: boolean; isBeside?: true; at?: string } | null
  /** Everything of somebody counts, such as each invoice of a customer with a lift, and the question does not name them. `says` is for whoever reads the answer. */
  theirs: (AllOfTheirs & { says: string }) | null
  /** By way of which table something is looked for, though the map has a link without it. */
  round: RoundAbout | null
  /** Another day of the same rows than the one by which the query goes, and the question names it: "finished in December", of jobs that were planned for December. Or the query goes by two days at once. */
  day: string | null
  /** The same for the card, when the query stays with its day. */
  daySaid: string | null
  /** The question speaks of working days, and every day of the week counts alike. */
  isOfEveryDay: boolean
  /** It does take the days from Monday to Friday. Which of them were holidays nobody has said. */
  isMondayToFriday: boolean
  /** The question asks for how much there is per day, and the query divides by its rows, or only by the days that have one. */
  perDay: PerDay | null
  /** A list by something else than what the question names, because the names of that are closed: teams in place of technicians. */
  inPlace: { tell: string; /** For whoever reads the answer. */ says: string } | null
  /** The query counts the rows of a table by hand, and the company has a number that says who is one of them. */
  own: ReturnType<typeof numberOfRows>
  /** The query takes a column from one system, and the company from another one. */
  led: LedElsewhere | null
  /** "Best" and "large" in the question, of which neither the query, nor what the map says of its tables and numbers, nor a word of the company says what it means. */
  judged: string | null
  /** Limits of the question that the query holds against an amount in cents as they are: 10,000 euros, and it counts from 100 on. */
  inCents: CentsLimit[]
  /** The same limits where somebody has turned them into cents, as they are in the currency itself. */
  turned: string[]
  /** Columns with yes or no by which the query chooses, and of which the question says no word. */
  flags: FlagColumn[]
  /** Words by which the query takes only some rows of a number of the company, or leaves some out, and the question says none of them. */
  words: WordChosen[]
  /** The number of what is late, where the question asks for all that is not paid. */
  late: string | null
  /** Those that it leaves out, for whoever reads the answer. Beside a number of the company only where the question is in English: in another language it can have said so. */
  wordsOut: string[]
}
/** A query that counts or adds up something itself, and not only as a number of the company does it. */
export const addsUp = (query: string, numbers: readonly string[]): boolean => ADDS_UP.test(query.replace(OF_ONE, (whole, name: string) => (numbers.includes(name) ? name : whole)))
const ADDS_UP = /\b(?:count|sum|avg|min|max|median)\s*\(/i
/** `sum(turnover)` is the turnover of the company too. */
const OF_ONE = /\bsum\s*\(\s*"?(\w+)"?\s*\)/gi
/** What was seen of a column. The same is not asked again when a model counts once more. */
export type SeenThere = Map<string, readonly string[] | null>

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const text = (value: string): string => `'${value.replaceAll("'", "''")}'`
/** "AN" and "10" stand for something, and "repair" says it. */
const areWords = (values: readonly string[]): boolean => values.length > 1 && values.every((value) => /\p{L}{3}/u.test(value))
/** "B" and "P". A number, a day or a name of somebody is none. */
const areCodes = (values: readonly string[]): boolean => values.length > 1 && values.every((value) => /^[\p{Lu}\p{N}_-]{1,4}$/u.test(value)) && values.some((value) => /\p{L}/u.test(value))

/** Whether a text has these words, also in another form. */
export const hasWords = (text: string, words: string): boolean => {
  const all = wordsOf(text)
  const own = wordsOf(words)
  return own.length > 0 && own.every((one) => all.some((other) => other === one || isFormOf(other, one)))
}
/** "The three best product groups of each region with their turnover": the question names the amount that the query takes, so it says itself by what. "Our best customers" names no amount. */
const saysByWhat = (asking: string, title: string, { unit, also }: CountingEntry['content']): boolean => typeof unit === 'string' && [title, ...((also as string[] | undefined) ?? [])].some((name) => {
  const long = wordsOf(name).filter((word) => word.length > 3)
  return hasWords(asking, long.length > 0 ? long.join(' ') : name)
})
/** What the words of the company say that the question has: "Grands comptes" is no word of the column "Key account", and somebody can have written down that it means it. */
const meantBy = (asking: string, words: readonly CountingEntry[]): string[] =>
  words.filter(({ title, content }) => [title, ...((content.also as string[] | undefined) ?? [])].some((name) => hasWords(asking, name))).map(({ content }) => JSON.stringify(content))

/** Where the question gives both, such as "from 100 to 10,000 euros", nobody knows which of them it is. */
function limitsIn(asking: string, all: readonly CentsLimit[]): Pick<StandsThere, 'inCents' | 'turned'> {
  const given = new GivenNumbers().text(plainDigits(asking))
  const isAsItIs = speaksOfCents(asking)
  return {
    inCents: isAsItIs ? [] : all.filter(({ cents }) => given.gave(cents) && !given.gave(cents / 100)),
    turned: all.filter(({ cents }) => given.gave(cents / 100)).map(({ cents }) => (cents / 100).toFixed(2)),
  }
}
/** "How many partners are there in the billing?" says where they stand, and not which of them: nobody is asked what kind is meant because of it. */
const namesSource = (asking: string, word: string, tables: readonly { connection: string }[]): boolean =>
  new RegExp(String.raw`(?<!\p{L})(?:in|from|im|aus|laut|according to|dans|selon|en|según|nel|nella|secondo|no|na|segundo)\s+(?:(?:the|our|der|dem|unserer|unserem|la|le|notre|el|nuestro|nuestra)\s+)?${RegExp.escape(word)}`, 'iu').test(asking)
  && tables.some(({ connection }) => wordsOf(connection).some((name) => isFormOf(name, word)))
/** A customer is called like this in a question, whatever the map calls them. */
const CUSTOMER = /(?<!\p{L})(?:customers?|clients?|buyers?|debtors?|accounts?|compan(?:y|ies)|who|whose|kund(?:e|en|in|innen)|firm(?:a|en)|debitor(?:en)?|clientes?|empresas?|clienti|aziend[ae]|entreprises?|quem)(?!\p{L})|顧客|得意先|取引先|客户|客戶|고객|거래처|ग्राहक|عميل|عملاء|زبائن/iu
/** "By customer" splits what is counted, and chooses none of them. "Paid by customers with a lift" does. */
const SPLIT_BY = /(?<!\p{L})(?:(?:je|pro|nach)\s+\p{L}+|(?:per|by|par|por)\s+\p{L}*[^\P{L}sx])(?!\p{L})/giu
/** Right behind somebody it says which of them are meant: "customers with a lift", "Kunden, die einen Lift hatten". In "customers by turnover with lifts" it can as well be the turnover. */
const WITH = /^(?:\p{L}{1,2}(?!\p{L}))?[\s,]*(?:with|who|whom|whose|that|which|having|mit|die|der|deren|denen|welche|con|que|cuyos?|quienes|avec|qui|dont|ayant|com|cuj[oa]s?|che|cui)(?!\p{L})/iu
/** "Kunden aus Österreich, die einen Lift hatten" and "customers in the north who had one": where they are stands between, and "who" speaks of them all the same (#2558). What is split (` · `) and a comma end it. */
const WHO_LATER = /^(?:\p{L}{1,2}(?!\p{L}))?(?:\s+[\p{L}\p{M}\p{N}.'’-]+){1,5}?(?:,\s*(?:die|deren|denen|welche)|,?\s+(?:who|whom|whose|qui|dont|que|quienes|cuy[oa]s?|cuj[oa]s?|che|cui))(?!\p{L})/iu
/** Whether a question chooses some of these by what is theirs. Japanese, Chinese, Korean, Hindi and Arabic have that in front of them, and there it is enough that they are named. */
const choosesThem = (asking: string, them: RegExp): boolean => [...asking.matchAll(new RegExp(them, 'giu'))].some(({ 0: found, index }) => !/[\p{Script=Latin}]/u.test(found) || [WITH, WHO_LATER].some((behind) => behind.test(asking.slice(index + found.length))))
/** Whose rows count because something else of theirs is there. Null also where the question speaks of them: then that is what it asks, and where what is looked for only says who counts at all. */
function theirsIn(asked: string, query: string, question: CheckedQuestion, askable: Askable): StandsThere['theirs'] {
  const found = allOfTheirs(query, question, askable)
  if (found === null) return null
  // the map writes who counts with the thing that the table is a part of
  const looked = askable.tables.flatMap(({ name, thing }) => (name === found.looked || thing?.parts.some(({ table }) => table.name === found.looked) ? [name] : []))
  if (saysWhoCounts(linesOfWhom(askable), asked, query, looked)) return null
  const of = askable.tables.find(({ name }) => name === found.of)
  // something stands in its place: in "customers by revenue with lifts" the lifts are not right behind the customers
  const asking = asked.replace(SPLIT_BY, ' · ')
  const names = [found.of.replaceAll('_', ' '), ...(of === undefined ? [] : [of.title, ...(of.also ?? [])])]
  const own = new RegExp(`(?<!\\p{L})(?:${names.map((name) => RegExp.escape(name)).join('|')})`, 'iu')
  if (choosesThem(asking, own) || (names.some((name) => CUSTOMER.test(name)) && choosesThem(asking, CUSTOMER))) return null
  const title = (name: string): string => askable.tables.find((one) => one.name === name)?.title ?? name
  return { ...found, says: allOfTheirRows(title(found.counted), title(found.of), title(found.looked)) }
}
/** What the map knows is looked at in any case, and asks nobody. */
const mostOf = (kinds: readonly KindColumn[]): KindColumn[] => { let asked = 0; return kinds.filter(({ known }) => known !== null || ++asked <= MOST_ELSEWHERE) }

/** How often words stand in a question, and those beside each other are one. */
const phrases = (asked: readonly string[], words: readonly string[]): number => asked.filter((word, at) => words.includes(word) && !words.includes(asked[at - 1] ?? '')).length
/** A query that was asked already, read once more for what it says. No source gets it, so it may be one whose lines are only counted: one for each customer, by the number of it. */
export const READ_AGAIN = { limit: 1, overLines: 1, isCounted: true } as const
/** `asking`: what the person wrote. `ask` puts one small question. */
export async function whatStandsThere(env: DataEnv, { orgId, userId, readers, mapAt }: AskingMap, { query, asking, goesOnFrom = '', unit, numbers, notes, seen }: { query: string; asking: string; /** The questions from which it goes on, when they counted the same. */ goesOnFrom?: string | undefined; /** What the answer says that it counts. */ unit: string | null; /** The ids of the numbers of the company that it uses. */ numbers: readonly string[]; /** What the answer says already. That some amounts are added up as they stand is in it only when they are in several currencies. */ notes: readonly string[]; seen: SeenThere }, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<StandsThere> {
  const found = await env.db.withOrg(orgId, async (tx) => {
    const standing = await memberNow(tx, userId)
    if (!standing) return null
    const { askable, counting } = await openMap(tx, { userId, standing, isPerson: false }, env.now(), mapAt)
    const today = new Date(env.now()).toISOString().slice(0, 10)
    const ofNumbers = counting.filter(({ kind, id }) => kind === 'number' && numbers.includes(id)).map(({ content }) => JSON.stringify(content))
    const checked = checkQuestion(query, askable, { today, ...READ_AGAIN })
    if (!checked.ok) return null
    const limits = limitsIn(asking, centsLimits(checked.question, askable))
    const isOfToday = isOnlyOfToday(query, checked.question, askable)
    const none = noneLeftOut(asking, query, checked.question, askable)
    const unsaid = (notWritten(asking, query, [...ofNumbers, ...limits.turned], today) ?? restAsked(asking, query, ofNumbers))?.said ?? none ?? (isOfToday ? null : timeLeftOut(asking, query, today)) ?? leftOut(linesOfWhom(askable), asking, query)?.title ?? null
    const partly = unsaid === null ? partLeftOut(asking, query, checked.question, askable, unit) : null
    // "per working day" is no part of the rows
    const second = unsaid === null && partly === null ? secondLeftOut(asking, query, checked.question, askable, unit) : null
    const part: StandsThere['part'] = second !== null ? { said: second, isSure: false, isBeside: true } : partly !== null && speaksOfWorkingDays(partly.said) ? null : partly
    const leftOf = (text: string, words = asking): string[] => wordsLeft(words, text, checked.question, askable).filter((word) => !namesSource(words, word, askable.tables))
    const left = leftOf(query)
    const apart = wordsApart(asking, query, checked.question, askable)
    const [judges, yes] = [judgedIn(asking), flagsUnsaid(asking, query, checked.question, askable)]
    // a number of the company says itself which rows count. "Umsatz im Norden" says 'North' in its own language: only what is left out is strange there
    const isEnglish = languageOf(asking) === 'en'
    // who counts by hand may well leave something out, and only the card says what: pieces that were used, without the jobs that were cancelled (#2557)
    const isByHand = numbers.length === 0 || addsUp(query, numbers)
    const found = wordsChosen(asking, query, checked.question, askable)
    const chosen = isByHand ? surelyOut(found.filter(({ isOut }) => isOut), checked.question, askable) : found.filter(({ isOut }) => isOut || isEnglish)
    const meant = judges === null && yes.length === 0 && chosen.length === 0 ? [] : meantBy(asking, (await countingEntries(tx, { userId, standing, isPerson: false }, { now: env.now(), kinds: ['word'], ...(mapAt !== undefined && { at: mapAt }) })).entries)
    const flags = yes.filter(({ column, title }) => !meant.some((text) => hasWords(text, column.replaceAll('_', ' ')) || hasWords(text, title)))
    const words = chosen.flatMap((one) => { const values = one.values.filter((value) => !meant.some((text) => hasWords(text, value))); return values.length === 0 ? [] : [{ ...one, values }] })
    const ids = new Set([...checked.question.tables, ...(checked.question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ id }) => id))
    const told = judges === null ? [] : [query, ...counting.filter(({ kind, id }) => (kind === 'number' ? numbers.includes(id) : (kind === 'object' || kind === 'thing') && ids.has(id))).map(({ content }) => JSON.stringify(content)), ...meant]
    const judged = judges === null || told.some((text) => hasWords(text, judges)) || counting.some(({ kind, id, title, content }) => kind === 'number' && numbers.includes(id) && saysByWhat(asking, title, content)) ? null : judges
    const open = left.filter((word) => word.length > 3 && !ASKING.has(word))
    // "only mobile cranes" stands in the query as 'Mobilkran': what is left of the question was found, in the language of the source
    const isFound = phrases(wordsOf(asking), open) <= wordsChosen(asking, query, checked.question, askable).filter(({ isOut }) => !isOut).flatMap(({ values }) => values).length
    const late = lateForOpen(asking, counting.flatMap(({ kind, id, title, content }) => (kind === 'number' && numbers.includes(id) ? [{ title, also: (content as { also?: string[] }).also ?? [] }] : [])))
    const all = { none, begun: notYetBegun(query, askable, today, ofNumbers), limits, isOfToday, guessed: codesChosen(asking, query, checked.question, askable), counted: kindsCounted(asking, query, checked.question, askable), isFound, behind: open.length === 0 || isFound ? [] : kindsBehind(open, query, checked.question, askable), unsaid, part, isByHand, isOfEveryDay: takesEveryDay(asking, query, checked.question.used.periods, today, ofNumbers), isMondayToFriday: takesMondayToFriday(asking, query, checked.question.used.periods, today), perDay: dividesByWhat(asking, query, (column) => askable.tables.some(({ fields }) => isDay(fields[column]))), elsewhere: part === null ? [] : mostOf(kindsElsewhere(query, checked.question, askable)), theirs: theirsIn(asking, query, checked.question, askable), round: roundAbout(checked.question, askable), own: numbers.length > 0 ? null : numberOfRows(query, askable), led: ledElsewhere(query, checked.question, askable), judged, flags, words, late, inPlace: inPlaceOfNames(asking, checked.question, askable), day: otherDayIn(leftOf(withoutOwnNames(query)), query, checked.question, askable, { before: leftOf(withoutOwnNames(query), goesOnFrom), asking }), twoDays: twoDaysIn(query, checked.question, askable, asking), amounts: asItStandsIn(query, checked.question, askable).filter(({ note }) => notes.includes(note)), left, apart, kinds: left.length + apart.length === 0 ? [] : kindsIn(query, checked.question, askable) }
    const looksAt = [...all.amounts.flatMap(({ saidIn }) => saidIn ?? []), ...all.kinds, ...all.counted.kinds, ...all.behind, ...all.elsewhere]
    const hidden = new Set<string>()
    for (const table of askable.tables.filter(({ name }) => looksAt.some((one) => one.table === name))) for (const column of await hiddenIn(env, tx, table, { userId, manages: false, readers })) hidden.add(JSON.stringify([table.name, column]))
    return { ...all, hidden }
  }, { name: 'map_ask.what_stands_there' })
  const all: StandsThere = { isOfToday: found?.isOfToday ?? false, isOfEveryDay: found?.isOfEveryDay ?? false, isMondayToFriday: found?.isMondayToFriday ?? false, perDay: found?.perDay ?? null, inCents: found?.limits.inCents ?? [], turned: found?.limits.turned ?? [], currencies: [], named: [], open: [], codes: [], guessed: found?.guessed.map(({ title, of, values }) => codeChosen(title, of, values)) ?? [], unsaid: found?.unsaid ?? null, none: found?.none ?? null, begun: found?.begun ?? null, part: found?.part ?? null, theirs: found?.theirs ?? null, round: found?.round ?? null, own: found?.own ?? null, led: found?.led ?? null, judged: found?.judged ?? null, flags: found?.flags ?? [], words: found === null || found.isByHand ? [] : found.words, late: found?.late ?? null, wordsOut: found === null || (!found.isByHand && languageOf(asking) !== 'en') ? [] : found.words.filter(({ isOut }) => isOut).map(({ title, of, values }) => (found.isByHand ? withoutValues : wordLeftOut)(title, of, values)), day: found?.day ? tellDay(found.day) : found?.twoDays ? tellTwoDays(found.twoDays) : null, daySaid: found?.day ? goesByDay(found.day.by, found.day.word) : found?.twoDays ? goesByTwoDays(found.twoDays.chosen, found.twoDays.line) : null, inPlace: found?.inPlace ? { tell: tellInPlace(found.inPlace), says: closedInPlace(found.inPlace.closed, found.inPlace.by) } : null }
  if (found === null) return all

  const valuesOf = async ({ table, column }: { table: string; column: string }): Promise<readonly string[] | null> => {
    const key = JSON.stringify([table, column])
    // nobody has asked for it, so it is no refusal of theirs either
    if (found.hidden.has(key)) return null
    if (!seen.has(key)) {
      const { answer } = await ask(`SELECT ${quoted(column)} AS value, count(*) AS n FROM ${quoted(table)} GROUP BY ${quoted(column)} ORDER BY n DESC LIMIT ${MOST_VALUES}`)
      seen.set(key, answer?.rows.map(([value]) => value?.trim() ?? '').filter((value) => value !== '') ?? null)
    }
    return seen.get(key)!
  }
  // a source that has a value of this name says for certain that it is a part, in whatever language the map is written
  if (all.part !== null) {
    const { said, isBeside } = all.part
    const there = (await Promise.all(found.elsewhere.map(async (kind) => ({ kind, value: valueSaid(said, wordsOf(said), kind.known ?? (await valuesOf(kind))?.map((value) => ({ value, word: value })) ?? []) })))).find(({ value }) => value !== null)
    if (there) all.part = { said, isSure: true, ...(isBeside && { isBeside }), at: `${there.kind.column} of ${there.kind.table} has the value ${text(there.value!.value)}` }
    else if (isBeside) all.part = null
  }
  /** The query chooses by this word elsewhere, and the rows that are counted say it themselves. */
  const isCounted = ({ table, column }: KindColumn): boolean => found.counted.kinds.some((one) => one.table === table && one.column === column)
  const near = [...found.kinds, ...found.counted.kinds.filter((one) => !found.kinds.some(({ table, column }) => table === one.table && column === one.column))]
  const toAsk = [...near.filter(({ known }) => known === null), ...found.behind].slice(0, MOST_COLUMNS)
  const [ofAmounts, ofKinds] = await Promise.all([
    Promise.all(found.amounts.map(async (one) => ({ ...one, values: one.saidIn && await valuesOf(one.saidIn) }))),
    Promise.all([...near.filter(({ known }) => known !== null), ...toAsk].map(async (kind) => ({ kind, values: kind.known ?? (await valuesOf(kind))?.map((value) => ({ value, word: value })) ?? [] }))),
  ])
  for (const { saidIn, values } of ofAmounts) {
    if (values !== null) all.currencies.push(`${saidIn!.column} of ${saidIn!.table} has ${values.slice(0, MOST_TOLD).map(text).join(', ')}.`)
  }
  for (const { kind, values } of ofKinds) {
    const said = valueSaid(asking, [...found.left, ...found.apart, ...(isCounted(kind) ? found.counted.words : [])], values)
    if (said !== null) all.named.push({ says: ofItsKind(kind.title, kind.of, said.word), tell: tellOf(kind, values.filter(({ word }) => word === said.word).map(({ value }) => value)) })
    // what the map says of the values, a model has read there
    else if (kind.known === null && !found.isFound && values.length <= MOST_TOLD && found.left.some((word) => word.length > 3 && !ASKING.has(word))) {
      const each = values.map(({ value }) => value)
      const has = `${kind.column} of ${kind.table} has the values ${each.map(text).join(', ')}.`
      if (areWords(each)) all.open.push(has)
      else if (areCodes(each) && !explainsCodes(kind.description, each)) all.codes.push(has)
    }
  }
  return all
}
const tellOf = ({ table, column }: KindColumn, values: readonly string[]): string => `${column} of ${table} has the value ${[...new Set(values)].map(text).join(' and ')}, and query does not look there: it takes all the others too.`
const tellDay = ({ by, table, column, word, isOfBefore }: OtherDay): string => `The question ${isOfBefore ? 'goes on from one that ' : ''}says "${word}", and query goes by "${by}". ${column} of ${table} is another day of the same rows. When the question asks by that day, choose the time with it in WHERE, such as during(that_day, '2026-12'), also in check_query. When not, count again as it is.`
const tellTwoDays = ({ number, chosen, line, column, word }: TwoDays): string => `during without a column goes by "${chosen}", the day of ${number}, and query gives a line for each "${line}": two days of the same rows. ${word === null
  ? `Write date_trunc('month') without a column too, and both go by the day of ${number}. When the question means the other day, name it in both.`
  : `The question says "${word}", so choose the time by that day as well: during(${column}, '2026-12'), also in check_query.`} When it means two days, count again as it is.`
const tellInPlace = ({ by, of, closed, isNames }: InPlaceOf): string => {
  const why = `${inWords(closed.map((one) => `"${one}"`))} ${closed.length === 1 ? 'is' : 'are'} closed for every question.`
  return isNames ? `The question names "${of}", and query groups by "${by}", which several of them have in common. ${why}` : `The question asks by ${inWords(closed.map((one) => `"${one}"`))}, and query groups by "${by}" of "${of}" in place of it. ${why}`
}
const inWords = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`)

/** A query of a model beside the map as this person may ask it. Nobody asks a source for it. */
const checkedFor = (env: DataEnv, { orgId, userId, mapAt }: AskingMap, query: string, name: string) => env.db.withOrg(orgId, async (tx) => {
  const standing = await memberNow(tx, userId)
  if (!standing) return null
  const { askable } = await openMap(tx, { userId, standing, isPerson: false }, env.now(), mapAt)
  return { askable, checked: checkQuestion(query, askable, { today: new Date(env.now()).toISOString().slice(0, 10), ...READ_AGAIN }) }
}, { name })
/** What the model hears of a question that needs too many lines, when a nearer table has the same groups. */
export async function fewerLines(env: DataEnv, asking: AskingMap, query: string): Promise<string | null> {
  const found = await checkedFor(env, asking, query, 'map_ask.fewer_lines')
  const nearer = found?.checked.ok ? nearerGroup(found.checked.question, found.askable) : null
  return nearer && `${nearer.column} lies further away than another column for the same: JOIN ${nearer.by} ON ${nearer.on}, group by a name of ${nearer.by} in place of ${nearer.column}, and leave ${nearer.without} out. That needs far fewer lines. Do so when it means the same for this question.`
}
/** What else is wrong in a query that is not asked yet: the model puts all of it right at once, and not one thing in each round. */
export async function alsoWrong(env: DataEnv, asking: AskingMap, query: string): Promise<string | null> {
  const found = await checkedFor(env, asking, query, 'map_ask.also_wrong')
  return found === null || found.checked.ok ? null : found.checked.problems.map(({ message }) => message).join(' ')
}
