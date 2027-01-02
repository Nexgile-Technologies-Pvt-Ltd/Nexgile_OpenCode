/**
 * From a database to drafts, in steps that can stop and go on: describe the tables, find keys, ask the names and the values for links, and
 * then, when there is a model, ask it for what is left.
 *
 * Everything that was read stands in `DraftProgress`, which is plain JSON. When the connection breaks, the same call with that progress
 * asks only for what is missing.
 */
import type { Validity } from '@nexgile/agent-spec/schema'
import type { Actor, BusinessMap } from '../entry/entry.ts'
import { keyOf } from '../entry/entry.ts'
import { mergeDrafts, withStanding, type Find, type MergeReport } from '../entry/merge.ts'
import { textDigest } from '../entry/canonical.ts'
import { isMasked, placeOf, tableIndex, tableKey, type ColumnDescription, type DatabaseReader, type KeyAnswer, type Matches, type NotRead, type SearchAnswer, type TableDescription, type TableName } from './describe.ts'
import { isShortCode, looksPersonal, mayGiveExamples, saysWho } from './personal.ts'
import { decideLinks, keyLinks, keyPartGuesses, keyQuestions, countedGuess, versionGuesses, isDifferentInEach, secondNumberQuestions, sameNumberGuesses, textTableGuesses, guessesFromSearch, togetherGuesses, linkName, linkQuestions, rootGuesses, valueQuestions, type Answered, type DecidedLinks, type LinkGuess, type OpenQuestion, type TableLink } from './links.ts'
import { NOTHING_THROWN, PROMPT_VERSION, QUESTIONS_PROMPT_VERSION, checkAnswer, jsonIn, modelParts, type DraftModel, type ModelPart, type NumberGuess, type ThrownAway } from './model.ts'
import { numberFind } from './numbers.ts'
import { Names } from './names.ts'
import { findRates, withRates, type RatesOfTable } from './rates.ts'
import { withInside, type TreeShape } from './trees.ts'
import { asDays, findDays, withDays, type DaysOfTable } from './written-days.ts'
import { declaredKey, isNamedLikeCopy, linkFind, linkedColumns, noObjectAmong, objectDraft, unreadWithTies, type FoundKey, type NoObject, type TableMeaning } from './objects.ts'

/** What was read so far. Keep it to go on after a break. It holds example values when the area allows them, and nothing of a row otherwise. */
export interface DraftProgress {
  version: 1
  tables: TableDescription[]
  notRead: NotRead[]
  /** By the key of a table: the columns that hold days as digits. Nothing in what was kept before anybody looked for them. */
  days?: Record<string, DaysOfTable>
  /** By the key of a table: the columns that hold the exchange rate of each row. */
  rates?: Record<string, RatesOfTable>
  /** By the name of a link from a table to itself: whether its rows lie in each other. */
  trees?: Record<string, TreeShape | null>
  /** By the name of a question. Null: the database could not say it. */
  keys: Record<string, KeyAnswer | null>
  matches: Record<string, Matches | null>
  searches: Record<string, SearchAnswer | null>
  /** By the digest of a question. Null: twice no answer that could be read. */
  answers: Record<string, { text: string; model: string } | null>
  usage: { input: number; output: number; questions: number }
}

export const emptyProgress = (): DraftProgress => ({ version: 1, tables: [], notRead: [], keys: {}, matches: {}, searches: {}, answers: {}, usage: { input: 0, output: 0, questions: 0 } })

export interface DraftOptions {
  reader: DatabaseReader
  /** What the person chose. */
  tables: readonly TableName[]
  /** Left out: only keys, names and matching values. */
  model?: DraftModel
  /** People will ask questions about these tables: the model is asked for their words, a sentence for each column, and numbers. */
  questions?: boolean
  /** The setting of the area. Without it, no value of a row is read. */
  exampleValues?: boolean
  /** Different values of a column, at most 100. A column with more of them is no list of choices, and gives none. */
  maxExamples?: number
  progress?: DraftProgress
  /** Called after each part, so that a break costs only one of them. */
  save?(progress: DraftProgress): void | Promise<void>
  /** For a line on a page: "describing, 200 of 3,000". */
  report?(step: DraftStep, done: number, of: number): void
  /** So many objects are possible. With more of them, nothing is counted or compared, and `TooManyObjects` is thrown. */
  most?: number
  /** Tables that are described at once. What was read is saved after each part. */
  describeAtOnce?: number
  /** Questions to the database side by side. */
  atOnce?: number
  /** Columns without a name that says something, whose values are looked for in all tables. */
  maxSearched?: number
  signal?: AbortSignal
}

export type DraftStep = 'describe' | 'examples' | 'days' | 'keys' | 'matches' | 'search' | 'model'

export interface DatabaseDrafts {
  tables: TableDescription[]
  links: TableLink[]
  keys: Map<string, FoundKey | null>
  meanings: Map<string, TableMeaning>
  /** What the model proposes to work out from these tables. */
  numbers: NumberGuess[]
  questions: OpenQuestion[]
  /** Tables that got no draft, and why. */
  leftOut: { name: TableName; table: string; why: NoObject | NotRead['why']; message?: string }[]
  /** Links that the database declares to a table that nobody chose. */
  outside: { place: string; to: string }[]
  /** Guesses that the values spoke against. */
  dropped: DecidedLinks['dropped']
  notCompared: number
  thrown: ThrownAway
  /** Questions to the model without an answer that could be read. */
  unanswered: number
  usage: DraftProgress['usage']
  model: { model: string; prompt: string } | null
}

export class TooManyObjects extends Error {
  override name = 'TooManyObjects'
  constructor(readonly objects: number) {
    super(`${objects} tables would become objects`)
  }
}

const DESCRIBED_AT_ONCE = 50
export const MOST_EXAMPLES = 100

export async function draftFromDatabase(options: DraftOptions): Promise<DatabaseDrafts> {
  const { reader, signal } = options
  const progress: DraftProgress = options.progress ?? emptyProgress()
  const save = async () => { signal?.throwIfAborted(); await options.save?.(progress) }
  const report = options.report ?? (() => {})
  const atOnce = Math.max(1, options.atOnce ?? 4)

  // 1. The description, in parts
  const wanted = new Map(options.tables.map((table) => [tableKey(table), table]))
  const had = new Set([...progress.tables, ...progress.notRead.map((one) => one.table)].map(tableKey))
  const missing = [...wanted.values()].filter((table) => !had.has(tableKey(table)))
  const partSize = options.describeAtOnce ?? DESCRIBED_AT_ONCE
  for (let at = 0; at < missing.length; at += partSize) {
    report('describe', wanted.size - missing.length + at, wanted.size)
    const part = await reader.describe(missing.slice(at, at + partSize))
    if (options.exampleValues) await addExamples(reader, part.tables, { limit: Math.min(options.maxExamples ?? 30, MOST_EXAMPLES), atOnce, onlyCodes: options.questions === true }, report)
    progress.tables.push(...part.tables)
    progress.notRead.push(...part.notRead)
    await save()
  }
  const chosen = progress.tables.filter((table) => wanted.has(tableKey(table))).sort((a, b) => order(placeOf(a), placeOf(b)))
  const leftOut: DatabaseDrafts['leftOut'] = progress.notRead.filter((one) => wanted.has(tableKey(one.table))).map((one) => ({ name: one.table, table: placeOf(one.table), why: one.why, message: one.message }))
  const leaveOut = (table: TableDescription, why: NoObject) => void leftOut.push({ name: { schema: table.schema, name: table.name }, table: placeOf(table), why })
  const whyNot = noObjectAmong(chosen)
  const usable = chosen.filter((table) => {
    const why = whyNot(table)
    if (why) leaveOut(table, why)
    return why === null
  })
  const withValues = usable.filter((table) => table.readable)
  /** They become drafts of what the catalogue says. Nothing is counted in them, and no guess ends at them. */
  const unread = unreadWithTies(usable.filter((table) => !table.readable), withValues)
  for (const table of usable) if (!table.readable && !unread.includes(table)) leaveOut(table, 'unreadable')
  leftOut.sort((a, b) => order(a.table, b.table))
  if (options.most !== undefined && withValues.length + unread.length > options.most) throw new TooManyObjects(withValues.length + unread.length)

  // 2. Days that are kept as digits, and which way round an exchange rate is. Nothing in the catalogue says it, and the rest goes by what a column holds
  const [days, rates] = [(progress.days ??= {}), (progress.rates ??= {})]
  await eachOnce(withValues.filter((table) => !Object.hasOwn(days, tableKey(table)) || !Object.hasOwn(rates, tableKey(table))), atOnce, async (table) => { days[tableKey(table)] ??= await findDays(reader, table); rates[tableKey(table)] = await findRates(reader, table) }, async (done) => { report('days', done, withValues.length); await save() })
  const readable = withValues.map((table) => withRates(withDays(table, days[tableKey(table)]), rates[tableKey(table)]))

  // 3. A key for each table, by counting when the table declares none
  const names = new Names(readable)
  const keys: DatabaseDrafts['keys'] = new Map()
  const keyless = readable.filter((table) => { const key = declaredKey(table); keys.set(tableKey(table), key ? { columns: key, by: 'key' } : null); return !key })
  const keyAsked = keyless.flatMap((table) => keyQuestions(table, names).map((question) => ({ question, name: JSON.stringify([tableKey(table), question.columns]) })))
  await eachOnce(keyAsked.filter((one) => !(one.name in progress.keys)), atOnce, async (one) => { progress.keys[one.name] = await reader.isKey(one.question) }, async (done) => { report('keys', done, keyAsked.length); await save() })
  for (const table of keyless) {
    const questions = keyQuestions(table, names)
    const found = questions.find((question) => { const answer = progress.keys[JSON.stringify([tableKey(table), question.columns])]; return answer && answer.rows > 0 && answer.different === answer.rows && answer.empty === 0 })
    if (found) keys.set(tableKey(table), { columns: found.columns, by: 'match', rows: progress.keys[JSON.stringify([tableKey(table), found.columns])]!.rows })
  }
  for (const table of unread) { const key = declaredKey(table); keys.set(tableKey(table), key ? { columns: key, by: 'key' } : null) }
  // A key that was found by counting can be the other end of a link, like one that is declared
  const keyed = readable.map((table) => { const key = keys.get(tableKey(table)); return key?.by === 'match' ? { ...table, primaryKey: key.columns } : table })
  const seconds = secondNumberQuestions(keyed, names).map((question) => ({ question, name: JSON.stringify([tableKey(question), question.columns]) }))
  await eachOnce(seconds.filter((one) => !(one.name in progress.keys)), atOnce, async (one) => { progress.keys[one.name] = await reader.isKey(one.question) }, async () => { await save() })
  const unique = Map.groupBy(seconds.filter(({ name }) => isDifferentInEach(progress.keys[name] ?? null)), ({ question }) => tableKey(question))
  const described = keyed.map((table) => { const more = unique.get(tableKey(table)); return more ? { ...table, uniqueKeys: [...table.uniqueKeys, ...more.map(({ question }) => question.columns)] } : table })
  // from here on a day is a day, whatever the type of its column is: it leads to nothing, as the number that it stands in would
  const tables = described.map(asDays)

  // 4. Links: declared, then by names and values
  const declared = keyLinks([...tables, ...unread])
  const unseen = new Set(unread.map(tableKey))
  const asked = linkQuestions(tables, declared.links)
  const compare = async (guesses: readonly LinkGuess[]): Promise<Answered[]> => {
    const open = guesses.filter((guess) => !(linkName(guess) in progress.matches))
    await eachOnce(open, atOnce, async (guess) => { progress.matches[linkName(guess)] = await reader.matches({ from: guess.from, to: guess.to, ...(guess.when ? { when: guess.when } : {}) }) }, async (done) => { report('matches', guesses.length - open.length + done, guesses.length); await save() })
    return guesses.map((guess) => ({ guess, matches: progress.matches[linkName(guess)] ?? null }))
  }
  const answered = await compare(asked.guesses)
  let decided = decideLinks(tables, declared.links, answered)
  const byValue = valueQuestions(tables, [...declared.links, ...decided.links], [...asked.questions, ...decided.questions], options.maxSearched)
  const searches = byValue.searches.map((search) => ({ search, name: JSON.stringify([tableKey(search.question.from), search.question.from.column, tableKey(search.question.to[0]!), search.question.to.length]) }))
  await eachOnce(searches.filter((one) => !(one.name in progress.searches)), atOnce, async (one) => { progress.searches[one.name] = await reader.search(one.search.question) }, async (done) => { report('search', done, searches.length); await save() })
  const byKey = tableIndex(tables)
  const found = searches.flatMap(({ search, name }) => { const answer = progress.searches[name]; return answer ? guessesFromSearch(byKey, search, answer) : [] })
  if (found.length > 0) {
    const more = decideLinks(tables, [...declared.links, ...decided.links], await compare(found))
    decided = { links: [...decided.links, ...more.links], questions: [...decided.questions, ...more.questions], dropped: [...decided.dropped, ...more.dropped] }
  }

  for (let round = 0; round < 3; round++) {
    const further = rootGuesses(decided.links, declared.links.filter((link) => !unseen.has(tableKey(link.to))))
    const better = decideLinks(tables, declared.links, await compare(further.map((one) => one.guess))).links
    const gone = new Set(further.filter(({ guess }) => better.some((link) => linkName(link) === linkName(guess))).map((one) => one.instead))
    if (gone.size === 0) break
    decided = { ...decided, links: [...decided.links.filter((link) => !gone.has(link)), ...better] }
  }

  // What only the links themselves show: two tables that belong to the same things, and the number of a thing under a name that is no key
  const known = () => [...declared.links, ...decided.links]
  const countAndCompare = async (guesses: readonly LinkGuess[], toCount: ReturnType<typeof keyPartGuesses>) => {
    const parts = toCount.map((one) => ({ ...one, name: JSON.stringify([tableKey(one.question), one.question.columns]) }))
    const open = new Map(parts.filter((one) => !(one.name in progress.keys)).map((one) => [one.name, one.question]))
    await eachOnce([...open], atOnce, async ([name, question]) => { progress.keys[name] = await reader.isKey(question) }, async () => { await save() })
    const counted = parts.flatMap((one) => { const found = countedGuess(one.guess, progress.keys[one.name]!); return found ? [found] : [] })
    const byLinks = decideLinks(tables, known(), await compare([...guesses, ...counted.map((one) => one.guess)]))
    const doubts = counted.flatMap(({ guess, question }) => (question && byLinks.links.some((link) => linkName(link) === linkName(guess)) ? [question] : []))
    decided = { links: [...decided.links, ...byLinks.links], questions: [...decided.questions, ...byLinks.questions, ...doubts], dropped: [...decided.dropped, ...byLinks.dropped] }
  }
  await countAndCompare(togetherGuesses(tables, known()), keyPartGuesses(tables, known()))
  await countAndCompare([...textTableGuesses(tables, known()), ...versionGuesses(tables, known())], sameNumberGuesses(tables, known()))

  // Whoever is written into "counted_by" is found in the table of the people, so that column is about them as well
  for (const { from, to } of [...declared.links, ...decided.links]) {
    const [here, there] = [byKey.get(tableKey(from)), byKey.get(tableKey(to))]
    for (const [at, name] of from.columns.entries()) {
      const [column, target] = [here?.columns.find((one) => one.name === name), there?.columns.find((one) => one.name === to.columns[at])]
      if (!column || !target || !looksPersonal(there!, target)) continue
      column.aboutPerson = true
      delete column.examples
    }
  }

  // 5. The model, for what is left
  const meanings: DatabaseDrafts['meanings'] = new Map()
  const numbers: NumberGuess[] = []
  const prompt = options.questions ? QUESTIONS_PROMPT_VERSION : PROMPT_VERSION
  const thrown: ThrownAway = { ...NOTHING_THROWN, examples: [] }
  let unanswered = 0
  let model: DatabaseDrafts['model'] = null
  if (options.model) {
    const known = [...declared.links, ...decided.links]
    const parts = modelParts(tables, known, { questions: options.questions === true })
    const guesses: LinkGuess[] = []
    for (const [index, part] of parts.entries()) {
      report('model', index, parts.length)
      const answer = await askOnce(options.model, part, prompt, progress)
      await save()
      const json = answer ? jsonIn(answer.text) : null
      if (!answer || !json) { unanswered++; continue }
      const checked = checkAnswer(json, part.tables, tables, known, answer.model, prompt)
      for (const [table, meaning] of checked.meanings) meanings.set(table, meaning)
      guesses.push(...checked.guesses)
      if (options.questions) numbers.push(...checked.numbers)
      thrown.invented += checked.thrown.invented
      thrown.impossible += checked.thrown.impossible
      thrown.unusable += checked.thrown.unusable
      thrown.examples.push(...checked.thrown.examples.slice(0, 20 - thrown.examples.length))
      model = { model: answer.model, prompt }
    }
    // What a model proposes stands behind names and values, so a column that has its link keeps it
    const taken = new Set(known.map((link) => JSON.stringify([tableKey(link.from), link.from.columns])))
    const more = guesses.filter((guess) => !taken.has(JSON.stringify([tableKey(guess.from), guess.from.columns])))
    const fromModel = decideLinks(tables, known, await compare(more))
    decided = {
      links: [...decided.links, ...fromModel.links],
      // The model answered what the names could not say
      questions: [...decided.questions, ...asked.questions].filter((question) => !fromModel.links.some((link) => `${placeOf(link.from)}.${link.from.columns.join(', ')}` === question.place)).concat(fromModel.questions),
      dropped: [...decided.dropped, ...fromModel.dropped],
    }
  } else decided = { ...decided, questions: [...decided.questions, ...asked.questions] }

  const links = await withInside(reader, tables, [...declared.links, ...decided.links], (progress.trees ??= {}), linkName, save)

  for (const table of tables) if (table.someRowsOnly) decided.questions.push({ code: 'some_rows_only', table: { schema: table.schema, name: table.name }, place: placeOf(table), text: `"${placeOf(table)}" has rules for its rows, and the database shows this account only those that they let through. What was found here is about those. Does an agent need the others?` })
  for (const table of tables) decided.questions.push(...maskQuestions(table))
  for (const table of tables) if (isNamedLikeCopy(table)) decided.questions.push({ code: 'maybe_copy', table: { schema: table.schema, name: table.name }, place: placeOf(table), text: `"${placeOf(table)}" is named like a copy, and no table was found that it is a copy of. Is it still in use?` })
  for (const table of unread) decided.questions.push({ code: 'unreadable', table: { schema: table.schema, name: table.name }, place: placeOf(table), text: `Nobody has looked at a row of "${placeOf(table)}", because the account may not read it. This draft says only what the database says about the table. Is it needed for this process? Then somebody has to give the account the right to read it.` })
  for (const one of leftOut) if (one.why === 'no_right' || one.why === 'unreadable') decided.questions.push({ code: 'unreadable', table: one.name, place: one.table, text: `The account may not read "${one.table}". Is it needed for this process? Then somebody has to give the account the right to read it.` })
  return { tables: [...described, ...unread].sort((a, b) => order(placeOf(a), placeOf(b))), links, keys, meanings, numbers, questions: decided.questions, leftOut, outside: declared.outside, dropped: decided.dropped, notCompared: byValue.notCompared, thrown, unanswered, usage: progress.usage, model }
}

/** Columns in whose place the database shows something else. Nobody who reads the draft could see it: a hidden amount is a plain 0. */
function maskQuestions(table: TableDescription): OpenQuestion[] {
  const named = (is: (column: ColumnDescription) => boolean) => new Intl.ListFormat('en').format(table.columns.filter(is).map(({ name }) => `"${name}"`))
  const [sure, maybe] = [named(isMasked), named(({ masked }) => masked === 'maybe')]
  const question = (text: string): OpenQuestion => ({ code: 'masked', table: { schema: table.schema, name: table.name }, place: placeOf(table), text })
  return [
    ...(sure === '' ? [] : [question(`The database does not show this account what stands in ${sure} of "${placeOf(table)}": it gives something else in its place, such as 0 or "xxxx" (a mask). Does an agent need it? Then somebody has to give the account the right to see it.`)]),
    ...(maybe === '' ? [] : [question(`The database has a mask for ${maybe} of "${placeOf(table)}", and does not say whether this account gets the real value. Look at a few rows with this account: is it the real one?`)]),
  ]
}

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Does each item once, some side by side, and saves after every 50. The first error stops the others, after what was done was saved. */
async function eachOnce<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>, saved: (done: number) => Promise<void>): Promise<void> {
  const step = 50
  for (let at = 0; at < items.length; at += step) {
    const part = items.slice(at, at + step)
    let next = 0
    const results = await Promise.allSettled(Array.from({ length: Math.min(atOnce, part.length) }, async () => { while (next < part.length) await work(part[next++]!) }))
    await saved(Math.min(at + step, items.length))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }
}

/**
 * Reads a few values of each column that looks like a list of choices. For questions in plain language they stand in the draft, and everybody who
 * reads the project sees them, so only short codes are kept there.
 */
async function addExamples(reader: DatabaseReader, tables: TableDescription[], { limit, atOnce, onlyCodes }: { limit: number; atOnce: number; onlyCodes: boolean }, report: NonNullable<DraftOptions['report']>): Promise<void> {
  const columns: { table: TableDescription; column: ColumnDescription }[] = tables.filter((table) => table.readable).flatMap((table) => table.columns.filter((column) => column.choices === undefined && mayGiveExamples(table, column)).map((column) => ({ table, column })))
  if (columns.length > 0) report('examples', 0, columns.length)
  await eachOnce(columns, atOnce, async ({ table, column }) => {
    const values = await reader.examples(table, column.name, limit)
    if (!values || values.length === 0) return
    if (values.some(saysWho)) column.aboutPerson = true
    else if (!onlyCodes || values.every(isShortCode)) column.examples = values.slice(0, limit)
  }, async (done) => { report('examples', done, columns.length) })
}

/** Asks a question that has no answer yet, and once more when the answer cannot be read. */
async function askOnce(model: DraftModel, part: ModelPart, prompt: string, progress: DraftProgress): Promise<{ text: string; model: string } | null> {
  const name = await textDigest(JSON.stringify([prompt, part.request]))
  if (name in progress.answers) return progress.answers[name]!
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await model.ask(part.request)
    progress.usage.questions++
    progress.usage.input += answer.usage.input
    progress.usage.output += answer.usage.output
    if (jsonIn(answer.text)) return (progress.answers[name] = { text: answer.text, model: answer.model })
  }
  return (progress.answers[name] = null)
}

export interface PlacedDrafts {
  map: BusinessMap
  objects: MergeReport
  links: MergeReport
  /** With `ask`: the numbers that the model proposed. */
  numbers: MergeReport
  /** Questions about tables that are no entry. Every other one stands as `open` at its object or link. */
  questions: OpenQuestion[]
  /** Links that could not be written, because a person took the object or the field out of the map. */
  withoutEnd: string[]
  /** Titles of numbers that the model proposed and that nobody could work out over these tables. */
  notNumbers: string[]
}

/** What a person already said for all drafts, such as who is responsible. */
export interface SaidForAll {
  owner?: string
  valid?: Validity
  /** The connection through which agents shall answer questions out of these tables (`questions` of an object). */
  ask?: string
  /** By which clock a day begins in them. */
  time_zone?: string
}

/**
 * Puts the drafts into a map: first the objects, then the links with the ids that the objects have there. What a person wrote stays
 * (`mergeDrafts`).
 */
export async function placeDrafts(map: BusinessMap, reader: Pick<DatabaseReader, 'name'>, drafts: DatabaseDrafts, by: Extract<Actor, { kind: 'program' }>, at: string, { ask, time_zone, ...said }: SaidForAll = {}): Promise<PlacedDrafts> {
  const withSaid = (find: Find): Find => ({ ...find, content: withStanding({ ...find.content, ...said }, time_zone === undefined ? {} : { time_zone }) })
  const names = new Names(drafts.tables)
  const made = drafts.tables.map((table) => {
    const name = tableKey(table)
    const meaning = drafts.meanings.get(name)
    return objectDraft(reader, names, table, { key: drafts.keys.get(name) ?? null, linked: linkedColumns(drafts.links, table), questions: drafts.questions.filter((question) => tableKey(question.table) === name), at, ...(meaning ? { meaning } : {}), ...(ask === undefined ? {} : { ask }) })
  })
  const objects = await mergeDrafts(map, made.map(withSaid), by, at)
  const inMap = new Map(objects.map.entries.map((entry) => [keyOf(entry), entry.content]))
  const contentOf = new Map(drafts.tables.map((table, index) => [tableKey(table), inMap.get(objects.report.placed[index] ?? '')]))
  const withoutEnd: string[] = []
  const finds = drafts.links.flatMap((link) => {
    const [from, to] = [contentOf.get(tableKey(link.from)), contentOf.get(tableKey(link.to))]
    const find = from && to ? linkFind(reader, link, from, to, at, link.how === 'model' && drafts.model ? drafts.model : undefined) : null
    if (!find) withoutEnd.push(`${placeOf(link.from)}.${link.from.columns.join(', ')} → ${placeOf(link.to)}`)
    return find ? [withSaid(find)] : []
  })
  const links = await mergeDrafts(objects.map, finds, by, at)
  const notNumbers: string[] = []
  const guessed = ask === undefined ? [] : drafts.numbers.flatMap((guess) => {
    const object = contentOf.get(tableKey(guess.table))
    const find = object ? numberFind(reader, guess, object, at) : null
    if (!find) notNumbers.push(guess.title)
    return find ? [withSaid(find)] : []
  })
  const numbers = await mergeDrafts(links.map, guessed, by, at)
  return { map: numbers.map, objects: objects.report, links: links.report, numbers: numbers.report, questions: drafts.questions.filter((question) => !contentOf.has(tableKey(question.table))), withoutEnd, notNumbers }
}
