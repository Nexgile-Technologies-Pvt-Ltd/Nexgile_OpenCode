/**
 * What a small model overlooks in the map that it was given, and a program that reads the same lines sees (#2430): that the map has the words which it says nobody explained, and that it chose among
 * other things than the question does, and that it asks back in another language than the person wrote in.
 */
import { WHOM, wordsOf } from '@nexgile/agent-spec/asked'
import { isArabicFormOf } from '@nexgile/agent-spec/writing'
import { languageOf } from '@nexgile/shared/databases/asked-in'
import type { KeptNote } from '../../data-connections/notes.ts'
import type { TableNames } from '../across/told.ts'
import { withoutLooks } from './its-time.ts'

/** "claim" and "claims", "client" and "clients": one of them is the other with at most two letters more, or a form of it in Arabic. */
export const isSame = (one: string, other: string): boolean => isArabicFormOf(one, other) || (Math.min(one.length, other.length) >= 4 && Math.abs(one.length - other.length) <= 2 && (one.startsWith(other) || other.startsWith(one)))
/** All words of `name` are among these, and it has more than one of them or is all that was said: "claims" alone explains nothing of "customers with an open claim". */
const isNamed = (name: readonly string[], words: readonly string[]): boolean => name.length > 0 && (name.length > 1 || words.length === 1) && name.every((own) => words.some((word) => isSame(own, word)))

/** What in the map has the words of which the model says that nobody explained them, as the map writes it. Null: nothing. `told`: the lines of the map that the model was given, so nothing that this person may not ask. */
export function namedInMap(told: string, words: string): { name: string; title: string } | null {
  const said = wordsOf(words)
  for (const line of told.split('\n')) {
    const [, name, title] = /^- ([\p{L}\p{N}_]+)(?: \([^)]*\))?: ([^.]{1,200})\./u.exec(line) ?? []
    if (name !== undefined && [name.replaceAll('_', ' '), title!].some((one) => isNamed(wordsOf(one), said))) return { name, title: title! }
  }
  return null
}

/** A span of time, as a unit. */
const IN_DAYS = /^(?:hours?|days?|weeks?|months?|years?|stunden?|tagen?|wochen?|monaten?|jahren?|heures?|jours?|semaines?|mois|ans?|horas?|d[ií]as?|semanas?|mes(?:es)?|años?|ore|giorni|settimane|mesi|anni)$/iu
/** Days and money are never the same number, whatever it is called: "how many days on average from the order" is no "average order" in euros. Null: things, a share, or nobody said it. */
const kindOf = (unit: string | null): 'time' | 'money' | null => (unit === null ? null : IN_DAYS.test(unit.trim()) ? 'time' : /^(?:[A-Z]{3}|[€$£¥]|euros?|dollars?)$/u.test(unit.trim()) ? 'money' : null)

const TABLES = /\b(?:from|join)\s+"?([\p{L}\p{N}_]+)/giu
const reads = (query: string, table: string | undefined): boolean => table !== undefined && [...query.matchAll(TABLES)].some(([, name]) => name!.toLowerCase() === table)
/** Whom a number counts, as its line says it for a query, and the table of the rows by which it knows them. */
function whomIn(line: string): { condition: string; rows: string } | null {
  const at = line.indexOf(WHOM)
  const condition = at < 0 ? undefined : /^ (.+?\))\.(?:\s|$)/u.exec(line.slice(at + WHOM.length))?.[1]
  const rows = condition && /\bfrom\s+"?([\p{L}\p{N}_]+)/iu.exec(condition)?.[1]?.toLowerCase()
  return condition && rows ? { condition, rows } : null
}

const A_NUMBER = /^- ([\p{L}\p{N}_]+)(?: \(in ([^)]*)\))?: ([^.]{1,200})\.(?:.*? Also called ([^.]{1,400})\.)?/u
/** The numbers of the company in what the model was told, one in each line. */
function numbersOf(told: string): Array<{ line: string; name: string; counted: string | null; title: string; also: string[] }> {
  let isNumber = false
  return told.split('\n').flatMap((line) => {
    if (!line.startsWith('- ')) { isNumber = line.startsWith('Numbers of the company'); return [] }
    const [, name, counted, title, also] = (isNumber && A_NUMBER.exec(line)) || []
    return name === undefined || title === undefined ? [] : [{ line, name, counted: counted ?? null, title, also: also?.split(', ') ?? [] }]
  })
}

/**
 * "What is our fee per contract?" counted by an average that the model wrote itself, where the company has a number "Fee per contract" that somebody approved: its conditions are missing, and the card does
 * not name it. Only a name of several words, as for what is explained. The longest one counts: "open claims of this year" before "open claims". `told`: the lines of the map that the model was given,
 * `unit`: what it says that it counts. Null: no number is called so, its condition stands in the query already as its line says it, or it counts other things than the question does, such as claims where customers with open claims are asked for.
 */
export function numberInMap(told: string, tables: readonly TableNames[], question: string, unit: string | null, query = ''): { title: string; line: string; name: string } | null {
  const said = wordsOf(question)
  let found: { title: string; line: string; name: string; length: number } | null = null
  for (const { line, name, counted, title, also } of numbersOf(told)) {
    if (reads(query, whomIn(line)?.rows)) continue
    const length = Math.max(0, ...[name.replaceAll('_', ' '), title, ...also].map(wordsOf).filter((own) => own.length > 1 && isNamed(own, said)).map((own) => own.length))
    if (length > (found?.length ?? 1) && (unit === null || counted === null || kindOf(unit) === kindOf(counted)) && countsOthers(tables, unit, counted) === null) found = { title, line: line.slice(2), name, length }
  }
  return found && { title: found.title, line: found.line, name: found.name }
}

/** Whether a question calls a number of the map by one of its names, also by one of a single word, such as "overdue". `things`: the names of the tables that do not count as its name. */
export function callsNumber(told: string, number: string, question: string, things: readonly TableNames[] = []): boolean {
  const said = wordsOf(question)
  const line = told.split('\n').find((one) => one.startsWith(`- ${number} (`) || one.startsWith(`- ${number}:`)) ?? ''
  const [, title = '', also = ''] = /^- [\p{L}\p{N}_]+(?: \([^)]*\))?: ([^.]{1,200})\.(?:.*? Also called ([^.]{1,400})\.)?/u.exec(line) ?? []
  return [number.replaceAll('_', ' '), title, ...also.split(', ')].map(wordsOf).some((own) => own.length > 0 && !(own.length === 1 && isThing(things, own[0]!)) && own.every((one) => said.some((word) => isSame(one, word))))
}

const isThing = (tables: readonly TableNames[], word: string): boolean => tables.some(({ words }) => words.some((one) => { const all = wordsOf(one); return all.length === 1 && isSame(all[0]!, word) }))

/** The number of the company that a question calls by one of its names, such as "For which regions is the turnover above a million?". Null: none of them. */
export function numberAsked(told: string, question: string): string | null {
  let isNumber = false
  for (const line of told.split('\n')) {
    if (!line.startsWith('- ')) { isNumber = line.startsWith('Numbers of the company'); continue }
    const name = isNumber ? /^- ([\p{L}\p{N}_]+)/u.exec(line)?.[1] : undefined
    if (name !== undefined && callsNumber(line, name, question)) return name
  }
  return null
}

/**
 * "The same by product group" after a question for the margin came as the turnover of each group (#2481): the margin cannot be split so, and the model took the number that can. `used`: the numbers of the
 * company that the query has. Null: the question names no number, or the query has one of those that it names, or one that is made of it ("Share of the target that we reached"). What is the name of a
 * table too says what is counted, and not which number is meant.
 */
export function otherNumber(told: string, tables: readonly TableNames[], question: string, query: string, used: readonly string[]): { name: string; title: string } | null {
  if (used.length === 0) return null
  const [said, written] = [wordsOf(question), wordsOf(query.replaceAll('_', ' '))]
  const all = numbersOf(told).map(({ name, title, also }) => ({ name, title, names: [name.replaceAll('_', ' '), title, ...also].map(wordsOf) }))
  const taken = all.filter(({ name }) => used.includes(name)).flatMap(({ names }) => names.flat())
  const isTable = (own: readonly string[]): boolean => own.length === 1 && tables.some(({ words }) => words.some((word) => { const [only, ...others] = wordsOf(word); return only !== undefined && others.length === 0 && isSame(only, own[0]!) }))
  const meant = all.filter(({ names }) => names.some((own) => own.length > 0 && !isTable(own) && own.every((word) => said.some((one) => isSame(one, word)))))
  if (meant.some(({ name, names }) => used.includes(name) || names.some((own) => own.some((word) => taken.some((one) => isSame(one, word)) || written.some((one) => isSame(one, word)))))) return null
  const [first] = meant
  return first ? { name: first.name, title: first.title } : null
}

/** The numbers of the company in a query, each with the line of the map that says what it counts. */
export const numbersIn = (told: string, query: string): Array<{ name: string; title: string; line: string }> =>
  numbersOf(told).filter(({ name }) => new RegExp(String.raw`(?<![\w.])${name}(?![\w(])`).test(query)).map(({ name, title, line }) => ({ name, title, line }))
/** Whether two queries count the same: one number of the company stands in both, or both begin with the rows of one table. */
export function countsTheSame(told: string, [one, other]: readonly [string, string]): boolean {
  const others = numbersIn(told, other).map(({ name }) => name)
  const from = (query: string): string | undefined => /\bfrom\s+"?([\p{L}_][\p{L}\p{M}\p{N}_]*)/iu.exec(query)?.[1]?.toLowerCase()
  return numbersIn(told, one).some(({ name }) => others.includes(name)) || (from(one) !== undefined && from(one) === from(other))
}

/** The table of the map that a question names: a small model said of "How many open claims do we have from customers in Germany?" that it is about nothing that stands in the sources. Null: it names none. */
export function askedAbout(tables: readonly TableNames[], question: string): string | null {
  const said = wordsOf(question)
  return tables.find(({ words }) => words.some((own) => { const all = wordsOf(own); return all.length > 0 && all.every((one) => said.some((word) => isSame(one, word))) }))?.name ?? null
}

/**
 * "Open opportunities of quiet customers" asked as customers without an order, where the map says that a quiet customer is one whom nobody has called. Only a name of several words: one alone, such as
 * "customer", stands in nearly every question. `numbers`: those of the company that the query uses. Null: no such word is in the question, or the query says it, or it is a table or a number of the map, whose name says what counts.
 */
export function explainedInMap({ notes, names, text }: { notes: { items: ReadonlyArray<Pick<KeptNote, 'term' | 'note' | 'entry' | 'stopped' | 'isDisputed'>> }; names: readonly TableNames[]; text: string }, question: string, query: string, numbers: readonly string[] = []): { term: string; note: string } | null {
  // a number of the company whose own line has the word counts what it means
  const lines = text.split('\n').filter((line) => numbers.some((number) => line.startsWith(`- ${number} `) || line.startsWith(`- ${number}:`)))
  const [said, written] = [wordsOf(question), wordsOf([query.replaceAll('_', ' '), ...lines].join(' '))]
  for (const { term, note, entry, stopped, isDisputed } of notes.items) {
    if (term === null || !entry?.startsWith('word/') || stopped !== undefined || isDisputed) continue
    const own = wordsOf(term)
    if (own.length < 2 || !isNamed(own, said) || isNamed(own, written)) continue
    if (names.some(({ words }) => words.some((word) => wordsOf(word).join(' ') === own.join(' '))) || namedInMap(text, term) !== null) continue
    return { term, note }
  }
  return null
}

/**
 * "How many of our active customers gave us less than three stars?" counted for all who gave stars, where "Active customers" is a number of the company and its line says whom it counts. Null: the query
 * uses that number, or looks at the rows by which it knows them, or the question names no such number.
 */
export function leftOut(text: string, question: string, query: string): { title: string; name: string; condition: string } | null {
  const said = wordsOf(question)
  for (const line of text.split('\n')) {
    const whom = whomIn(line)
    if (whom === null) continue
    const [, name, title] = /^- ([\p{L}\p{N}_]+)(?: \([^)]*\))?: ([^.]{1,200})\./u.exec(line) ?? []
    if (!title || reads(query, whom.rows) || wordsOf(title).length < 2 || !isNamed(wordsOf(title), said) || new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(name!)}(?![\\p{L}\\p{N}_])`, 'iu').test(query)) continue
    return { title, name: name!, condition: whom.condition }
  }
  return null
}

/** A condition however its tables are called there: `counted.state != 'X'` and `o.state<>'X'` are the same one. */
const plain = (sql: string): string => sql.toLowerCase().replaceAll('<>', '!=').replace(/[\p{L}\p{N}_]+\./gu, '').replace(/["\s]+/gu, '')
/**
 * "How many of our active customers gave us less than three stars?" looks for an order of the last 90 days, because the map says like this who is active. That order has nothing to do with the stars, and a
 * query that is told to look for it at the claim with the stars counts 6 in place of 32 (#2558). `looked`: the names of the table with what is looked for. The query writes what the line says, or the question names them.
 */
export function saysWhoCounts(text: string, question: string, query: string, looked: readonly string[]): boolean {
  const [said, asked] = [wordsOf(question), plain(query)]
  return text.split('\n').some((line) => {
    const whom = whomIn(line)
    if (whom === null || !looked.some((name) => name.toLowerCase() === whom.rows)) return false
    const title = wordsOf(/^- [\p{L}\p{N}_]+(?: \([^)]*\))?: ([^.]{1,200})\./u.exec(line)?.[1] ?? '')
    // the first one only holds the two together
    const own = (/\swhere\s(.+)\)$/iu.exec(whom.condition)?.[1] ?? '').split(/\sand\s/iu).slice(1)
    return (title.length > 1 && isNamed(title, said)) || (own.length > 0 && own.every((one) => asked.includes(plain(one))))
  })
}

/** "customers with an open claim", "Kunden, die …": whom the question chooses. */
const CHOSEN = /([\p{L}\p{N}]+),?\s+(?:with|without|who|that|which|whose|having|mit|ohne|die|deren|avec|sans|qui|dont|con|sin|senza|que|che)\s/giu

/**
 * "What did customers with an open claim buy?" asked as the orders with an open claim: the other orders of the same customers are missing, and the number looks right. Null: the query looks at whom the
 * question chooses, also by one of the tables that a thing brings together, or it has one table alone, and then a number of the company says who counts.
 */
export function notChosen(tables: readonly TableNames[], question: string, query: string): { name: string; words: string } | null {
  const used = new Set([...query.matchAll(TABLES)].map(([, name]) => name!.toLowerCase()))
  if (used.size < 2) return null
  const isUsed = ({ name }: Pick<TableNames, 'name'>): boolean => used.has(name.toLowerCase())
  const isLookedAt = (table: TableNames): boolean => isUsed(table) || table.parts.some((name) => isUsed({ name })) || tables.some((thing) => isUsed(thing) && thing.parts.includes(table.name))
  for (const [, word] of question.matchAll(CHOSEN)) {
    const said = wordsOf(word!)
    const meant = said.length !== 1 ? [] : tables.filter(({ words }) => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && isSame(only, said[0]!) }))
    if (meant.length > 0 && !meant.some(isLookedAt)) return { name: meant[0]!.name, words: word! }
  }
  return null
}

/**
 * "How many customers ordered for the first time in 2026 and sent a claim in the same year?" counted without one look at the claims: half of the question is missing, and the number looks right.
 * `read`: the tables that the query and its numbers read. Null: the query has all that the question names, or says its word itself. What a table that is read leads to is not missing: each claim has its
 * customer, and whoever asks for which reasons customers complain wants the claims.
 */
export function notLookedAt(tables: readonly TableNames[], question: string, query: string, read: readonly string[]): { name: string; words: string } | null {
  const names = new Set(read)
  const isRead = ({ name, parts }: TableNames): boolean => names.has(name) || parts.some((part) => names.has(part)) || tables.some((thing) => names.has(thing.name) && thing.parts.includes(name))
  const led = new Set(tables.filter(isRead).flatMap(({ leadsTo }) => leadsTo ?? []))
  const written = wordsOf(query.replaceAll('_', ' '))
  for (const word of wordsOf(question)) {
    if (written.some((one) => isSame(one, word))) continue
    const meant = tables.filter(({ words }) => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && isSame(only, word) }))
    if (meant.length > 0 && !meant.some((table) => isRead(table) || led.has(table.name))) return { name: meant[0]!.name, words: word }
  }
  return null
}

/** "From the order to …", "zwischen der Bestellung und …": what stands right behind the word, and behind "the". */
const BEGINS_WITH = /(?<!\p{L})(?:from|since|after|between|von|vom|ab|seit|nach|zwischen|du|des?|depuis|après|entre|desde|tras|del|dalla|dal|dopo|fra|tra)\s+(?:(?:the|an?|our|their|your|de[rmn]|die|das|eine[rmns]?|la|le|les|el|los|las|il|lo)\s+|l['’])?(\p{L}+)/giu
/**
 * "How many days passed from the order to the arrival of the parcel?" answered with the days between the sending and the arrival: the company has a number of days, and it begins on another day. What the
 * question begins with is a table that the query never reads. `unit`: what is counted. Null: no span of time, or its table is read.
 */
export function beginsElsewhere(tables: readonly TableNames[], question: string, unit: string | null, read: readonly string[]): { name: string; words: string } | null {
  if (!IN_DAYS.test(unit?.trim() ?? '')) return null
  const names = new Set(read.flatMap((name) => [...wholeOf(tables, name), ...(tables.find((one) => one.name === name)?.parts ?? [])]))
  for (const [, word] of question.matchAll(BEGINS_WITH)) {
    const meant = tables.filter(({ words }) => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && isSame(only, word!.toLowerCase()) }))
    if (meant.length > 0 && !meant.some(({ name, parts }) => names.has(name) || parts.some((part) => names.has(part)))) return { name: meant[0]!.name, words: word! }
  }
  return null
}

/** The thing and the tables that it brings together are one. */
const wholeOf = (tables: readonly TableNames[], name: string): string[] => [name, ...tables.filter((thing) => thing.parts.includes(name)).map((thing) => thing.name)]
/** What the links lead to from here, and what that is a part of. */
const ledFrom = (tables: readonly TableNames[], { name, parts, leadsTo = [] }: TableNames): Set<string> =>
  new Set([...leadsTo, ...tables.filter((one) => parts.includes(one.name)).flatMap((one) => one.leadsTo ?? [])].flatMap((one) => wholeOf(tables, one)).filter((one) => one !== name))

const ONE_INSIDE = /(?<!\bnot\s)\bexists\s*\(\s*select\b[^()]*?\bfrom\s+"?([\p{L}\p{N}_]+)/giu
const ALL_FROM = /\b(?:from|join)\s+"?([\p{L}\p{N}_]+)/giu
/**
 * "The orders of customers that have left", with the customers inside of EXISTS: then all customers that have left are looked for in the source of the orders, and most of them never had one. Each order
 * has one customer, so JOIN counts the same, and only the orders whose customer is not found are missing. Null: the rows belong to none of what stands there, or can have several.
 */
export function belongsToOne(tables: readonly TableNames[], query: string): { counted: string; one: string } | null {
  const at = new Map(tables.map((table) => [table.name.toLowerCase(), table]))
  const inside = [...query.matchAll(ONE_INSIDE)].flatMap(([, name]) => at.get(name!.toLowerCase()) ?? [])
  const counted = [...query.matchAll(ALL_FROM)].flatMap(([, name]) => at.get(name!.toLowerCase()) ?? []).filter((table) => !inside.includes(table))
  for (const one of inside) for (const own of counted) if (wholeOf(tables, one.name).some((name) => ledFrom(tables, own).has(name))) return { counted: own.name, one: one.name }
  return null
}

const INSIDE = /\b(?:exists|in)\s*\(\s*select\b[^()]*?\bfrom\s+"?([\p{L}\p{N}_]+)/giu
/**
 * "Which share of the orders came out of an opportunity?" counted as the orders of every customer that has an opportunity: each of the two belongs to a customer, and no link of the map says which order
 * came out of which opportunity. Null: a link leads from the one to the other, or the question names whom both belong to, and then that is what it asks. `by`: what both lead to on the
 * way there, such as the one order of a parcel and of a claim, and the query does not use it. `read` as above.
 */
export function onlyThrough(tables: readonly TableNames[], question: string, query: string, read: readonly string[]): { counted: string; looked: string; through: string; by: string | null } | null {
  const [said, names, inside] = [wordsOf(question), new Set(read), new Set([...query.matchAll(INSIDE)].map(([, name]) => name!.toLowerCase()))]
  if (inside.size === 0) return null
  const isSaid = ({ words }: TableNames): boolean => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && said.some((word) => isSame(only, word)) })
  const named = tables.filter(isSaid)
  // "orders" beside EXISTS counts them, also where one more EXISTS asks that there is one in this year
  const beside = wordsOf(withoutLooks(query).replaceAll('_', ' '))
  const isBeside = ({ words }: TableNames): boolean => words.some((own) => { const [only, ...others] = wordsOf(own); return only !== undefined && others.length === 0 && beside.some((word) => isSame(only, word)) })
  for (const looked of named.filter(({ name }) => inside.has(name.toLowerCase()))) for (const counted of named.filter((one) => one !== looked && names.has(one.name) && (!inside.has(one.name.toLowerCase()) || isBeside(one)))) {
    const [from, to, wholes, others] = [ledFrom(tables, counted), ledFrom(tables, looked), wholeOf(tables, counted.name), wholeOf(tables, looked.name)]
    if (wholes.some((name) => others.includes(name) || to.has(name)) || others.some((name) => from.has(name))) continue
    const both = tables.filter(({ name }) => from.has(name) && to.has(name))
    // a parcel and a claim of the same order belong together by the order, and not only by its customer
    const nearer = both.filter((one) => { const on = ledFrom(tables, one); return both.some(({ name }) => on.has(name) && !wholeOf(tables, one.name).includes(name) && !one.parts.includes(name)) })
    if (nearer.some(({ name }) => names.has(name))) continue
    if (both.length > 0 && !both.some(isSaid)) return { counted: counted.name, looked: looked.name, through: (both.find((one) => one.parts.length > 0 && !nearer.includes(one)) ?? both.find((one) => !nearer.includes(one)) ?? both[0]!).name, by: nearer[0]?.name ?? null }
  }
  return null
}

/**
 * "How many customers have an open claim?" answered with how many claims are open: the model says itself that its number is of customers, and the number of the company that it took counts claims. One
 * customer can have several. `said`: what the model wrote as the unit, `counted`: the unit that the map has for the number. Null: both are the same, or one of them is no table of the map.
 */
export function countsOthers(tables: readonly TableNames[], said: string | null, counted: string | null): { said: string; wanted: string; counted: string } | null {
  if (said === null || counted === null) return null
  const called = (unit: string): TableNames[] => { const own = wordsOf(unit); return own.length !== 1 ? [] : tables.filter(({ words }) => words.some((one) => { const all = wordsOf(one); return all.length === 1 && isSame(all[0]!, own[0]!) })) }
  const [wanted, got] = [called(said), called(counted)]
  // the thing and the tables that it brings together are one
  const isOne = (one: TableNames, other: TableNames): boolean => one.name === other.name || one.parts.includes(other.name) || other.parts.includes(one.name)
  if (wanted.length === 0 || got.length === 0 || wanted.some((one) => got.some((other) => isOne(one, other)))) return null
  return { said, wanted: (wanted.find(({ parts }) => parts.length > 0) ?? wanted[0]!).name, counted }
}

const ROWS = /^\s*select\s+count\(\s*(?:\*|1)\s*\)(?:\s+(?:as\s+)?(?!from\b)"?[\p{L}\p{M}\p{N}_]+"?)?\s+from\s+(?:"?[\p{L}\p{N}_]+"?\.)?"?([\p{L}\p{N}_]+)"?/iu
/**
 * "How many customers have a running service contract?" counted as the rows of the contracts: the model wrote the query by itself and called them customers, so nothing held one against the other, and 498
 * contracts stood there as 498 customers (#2481). `unit`: what the answer says that it counts. Null: these are its rows, or the query counts something else than rows.
 */
export function countsRows(tables: readonly TableNames[], unit: string | null, query: string): { said: string; wanted: string; counted: string } | null {
  const outside = withoutLooks(query)
  const name = ROWS.exec(outside)?.[1]?.toLowerCase()
  const table = name === undefined || /\bgroup\s+by\b/i.test(outside) ? undefined : tables.find((one) => one.name.toLowerCase() === name)
  if (table === undefined) return null
  // whoever reads it knows the title "Contracts", and not the name `contract`
  const found = table.words.flatMap((own) => countsOthers(tables, unit, own) ?? [])[0]
  return found === undefined ? null : { ...found, counted: table.words[1] ?? table.name }
}

/** What stands right behind it is what is counted: "how many active contracts do we have?". */
const HOW_MANY = /(?<![\p{L}\p{M}])(?:how many|(?:the )?number of|wie ?viele?n?|(?:die )?anzahl(?: der| von)?|combien d(?:e |es |['’])|(?:le )?nombre d(?:e |es |['’])|cu[áa]nt[oa]s|(?:el )?número de|quant[ei]|(?:il )?numero d(?:i |ei |egli |elle )|quant[oa]s|(?:o )?número d(?:e|os|as)|hoeveel|(?:het )?aantal)\s*((?:[\p{L}\p{M}\p{N}-]+\s*){1,4})/iu
/** A small model took "Active customers" for "How many active contracts do we have?": 986 in place of 1,175, and nothing was said (#2481). `unit`: what the number counts. Null: it counts what is asked for, or one of the two is no table of the map. */
export function countsOtherThan(tables: readonly TableNames[], question: string, unit: string | null): { said: string; wanted: string; counted: string } | null {
  const words = HOW_MANY.exec(question.normalize('NFC'))?.[1]?.trim().split(/\s+/) ?? []
  const isTable = (word: string): boolean => { const own = wordsOf(word); return own.length === 1 && isThing(tables, own[0]!) }
  const at = words.findIndex(isTable)
  // of "customer contracts" the second one is counted, and nothing of the kind stands in "customers ordered": what people count has its plural there
  const next = words[at + 1]
  const said = at < 0 ? undefined : next !== undefined && /s$/iu.test(next) && isTable(next) ? next : words[at]!
  // "how many orders per customer" and "how many customers with an order" name more than one thing, and only what stands first is counted
  return said === undefined ? null : countsOthers(tables, said, unit)
}

const LANGUAGES = new Intl.DisplayNames('en', { type: 'language' })
/** The words of a map can be German, and then an English question was asked back in German. The language of the person, in English. Null: both are the same, or one of them is too short to say. */
export function otherLanguage(said: string, question: string): string | null {
  const [own, theirs] = [languageOf(said), languageOf(question)]
  return own === null || theirs === null || own === theirs ? null : LANGUAGES.of(theirs)!
}
