/**
 * WIS-4: the databases of the organisation in the chats of a Cowork workspace (docs/cloud/data-connections.md).
 *
 * The tools `database_list`, `database_describe`, `database_estimate` and `database_ask` go to the host (`SessionManager.setDatabasesHost`; the cloud
 * runner), and it asks the platform for the person the turn works for (`turn-persons.ts`). A turn that works for nobody known, or for several people, asks
 * nothing: a question is always asked in the name of one person, with what they may see. The workspace never has a password of a database.
 *
 * All rows of an answer are kept in the chat's data folder, as a file that a `datatable` block shows, and the first ones stand in the answer.
 *
 * WIS-5 (docs/cloud/data-questions.md): `database_notes` and `database_propose_note` are about the notes that people keep on tables and words, and
 * `database_answer` makes the card of an answer out of what was asked before. It takes the ids of the questions and never a number, because the number, the
 * change and the comparison of two ways of counting come from the rows (`@nexgile/shared/databases` answer.ts).
 * A Stop of the person stops the question at the database too.
 *
 * ACR-3 (docs/cloud/questions-over-several-sources.md): `company_map_search`, `company_map_read` and `data_ask` ask with the names of the company map. Their rows are kept in the same way, so
 * `database_answer` makes the same card of them. The chat never gets what was sent to a source.
 *
 * USE-1 (docs/cloud/data-questions.md): the card says what of the map counted, and whether the number is an approved one. That comes from what the platform answered, and never from what an agent
 * says. Where the map has an approved number for the question and the agent did not take it, there is no card at first, and then one that says so.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isSpecsAgentSession } from '@nexgile/shared/agent'
import {
  acrossText, type AgentAcrossAnswer, type AgentDatabase, type AgentDatabaseAnswer, type AgentDatabaseColumns, type AgentDatabaseEstimate, type AgentDatabaseNote, type AgentDatabaseNotes, type AgentDatabaseTable, type AgentMap, ANSWER_BLOCK, ANSWER_LIMITS, type AnswerCard, type AnswerLook,
  type AnswerSource, answerText, bytesOf, type CountedEntry, columnsText, databasesText, estimateText, makeAnswer, mapText, NO_DATABASE, NO_MAP, nothingSaid, notesText, oneLine, restsOf, shortId, sourcesOf, tableFileOf, tablesText, usdOf,
} from '@nexgile/shared/databases'
import { isTextWrittenDown, isWrittenDown } from '@nexgile/shared/databases/model-words'
import { isCompanyMapOffered } from '@nexgile/shared/databases/offered'
import { getSessionDataPath } from '@nexgile/shared/sessions'
import { signed, whoWrote } from '../own-answers'
import { cardCame, type GivenQuestion, hashOf, notGivenIn, rowsCame } from './data-words'
import type { ManagedSession } from './managed-session'
import { type AskPerson, isBeside, lastSaid, type MapWordsHost, settleWords } from './map-words'
import { sessionLog } from './runtime'
import { comesFrom, gitPersonOf, turnPersonOf } from './turn-persons'

export type DatabasesLook = { personId: string } & ({ what: 'list' } | { what: 'describe'; connection: string; table?: string; query?: string } | { what: 'notes'; connection: string; question: string })
export interface DatabasesSeen {
  databases: readonly AgentDatabase[]
  tables: { schemas: ReadonlyArray<{ name: string; tables: number }>; items: readonly AgentDatabaseTable[]; isMore: boolean } | null
  named: readonly AgentDatabaseColumns[] | null
  /** What people say about the tables and the words. Null: the platform does not say it. */
  notes?: AgentDatabaseNotes | null
}
export interface DatabaseNoteProposal {
  personId: string
  sessionId: string
  connection: string
  about: { table: string } | { term: string }
  note: string
}
export type DatabaseNoteProposed = 'proposed' | 'there' | 'no_right' | 'no_connection' | 'no_table' | 'several_tables' | 'full' | 'refused' | 'off' | 'unreachable'
export interface DatabaseQuestion {
  personId: string
  sessionId: string
  /** The chat for which this session works, when it is not the chat itself. */
  chatId?: string
  /** Where the work comes from when that is outside of the app, such as `door:slack`: its answer can go back there. `start:service`: a program began it for this person (ACR-9). */
  from?: readonly string[]
  /** The same for a question that is sent once more. */
  id: string
  connection: string
  title?: string
  statement: string
  isEstimate: boolean
}
/**
 * `lost`: the line broke while it ran, so it was stopped and there are no rows. `unreachable`: nobody was there to ask. `no_connection`: there is none of this
 * name for this person.
 */
export type DatabaseAsked = { answer: AgentDatabaseAnswer } | { estimate: AgentDatabaseEstimate } | 'no_connection' | 'no_right' | 'off' | 'unreachable' | 'lost' | 'failed' | 'stopped'
/** What of the company map fits some words, or tables of it by their names (ACR-3). */
export type CompanyMapLook = { personId: string } & ({ what: 'search'; words: string } | { what: 'read'; names: readonly string[] })
/** One question with the names of the company map, over as many sources as it needs. */
export type AcrossQuestion = Omit<DatabaseQuestion, 'connection' | 'statement' | 'isEstimate'> & { question: string }
export type AcrossAsked = { answer: AgentAcrossAnswer } | Exclude<Extract<DatabaseAsked, string>, 'no_connection'>
export interface DatabasesHost extends MapWordsHost {
  /** Looks whether this person may ask one, so that the tools are there from the first turn on. Quick, from memory when it was asked a moment ago, and never throws. */
  look(personId: string): Promise<void>
  see(question: DatabasesLook): Promise<DatabasesSeen | 'off' | 'unreachable'>
  /** Waits as long as the question takes, and stops it when `signal` ends. Never throws. */
  ask(question: DatabaseQuestion, signal: AbortSignal): Promise<DatabaseAsked>
  /** Proposes a note for a person to take over. Never throws. */
  propose(note: DatabaseNoteProposal): Promise<DatabaseNoteProposed>
  /** What the company map says, for a model. Never throws. */
  map(look: CompanyMapLook): Promise<AgentMap | 'off' | 'unreachable'>
  /** As `ask`, over several sources. Never throws. */
  askAcross(question: AcrossQuestion, signal: AbortSignal): Promise<AcrossAsked>
}

const running = new Map<string, Set<AbortController>>()
/** What a chat asks at the moment is stopped, at the database too. */
export function stopDatabaseQuestions(sessionId: string): void {
  for (const question of running.get(sessionId) ?? []) question.abort()
}

/** Asks before the agent of a turn is made ready, so that its tools have `database_*` from the first turn on. Never throws. */
export async function lookForDatabases(host: DatabasesHost | null, managed: ManagedSession): Promise<void> {
  if (!host || isSpecsAgentSession(managed.id)) return
  const person = turnPersonOf(managed)
  if (person.kind === 'person') await host.look(person.id).catch(() => undefined)
}

/** One line, without signs that turn the direction of a text round: they would let a text say something else than it does. */
const said = (value: unknown, max: number): string | undefined => text(typeof value === 'string' ? value.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ') : null, max)
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : undefined)
const OFF = 'The databases are switched off for now. Tell the person that you cannot ask one.'
const AWAY = 'The platform that asks the databases does not answer just now. Try again in a minute, or tell the person.'
const NOBODY = 'A database is only asked in the name of one person, and this turn works for nobody known or for several people at once. Ask one of them to write the question in a message of their own.'
const notThere = (name: string): string => `There is no database "${name.replace(/\s+/g, ' ').slice(0, 60)}" that this person may ask. database_list has those that there are.`

/** Who can read what comes out of it, for the platform: it gives nobody the rows that somebody else may see (ACR-5). */
function whereItGoes(managed: ManagedSession, of: (sessionId: string) => ManagedSession | undefined): Pick<DatabaseQuestion, 'chatId' | 'from'> {
  let chat = managed
  for (let depth = 0; depth < 20 && chat.parentSessionId; depth++) {
    const above = of(chat.parentSessionId)
    if (!above || above === chat) break
    chat = above
  }
  const who = gitPersonOf(managed)
  // ACR-9: a program began this turn, in the name of a person who does not wait for it. At each source it comes after the people
  const begun = who.kind === 'nobody' && who.start ? [`start:${who.start}`] : []
  const from = [...begun, ...new Set([...comesFrom(managed), ...comesFrom(chat)])].filter((one) => /^(?:door|start):/.test(one)).slice(0, 20)
  return { ...(chat === managed ? {} : { chatId: chat.id }), ...(from.length > 0 ? { from } : {}) }
}

/** The answer of a tool. What it cannot give it says in words. `ask`: asks the person in the chat. */
export async function answerDatabases(host: DatabasesHost | null, managed: ManagedSession, tool: string, args: Record<string, unknown>, of: (sessionId: string) => ManagedSession | undefined = () => undefined, ask?: AskPerson): Promise<string> {
  if (!host) return NO_DATABASE
  const person = turnPersonOf(managed)
  if (person.kind !== 'person') return NOBODY
  if (tool === 'database_list') {
    const seen = await host.see({ what: 'list', personId: person.id })
    return seen === 'off' ? OFF : seen === 'unreachable' ? AWAY : databasesText(seen.databases)
  }
  if (tool === 'company_map_search' || tool === 'company_map_read' || tool === 'data_ask') return withTheMap(host, managed, person.id, tool, args, of, ask)
  const connection = text(args.database, 60)
  // the numbers of a card can come out of several
  if (tool === 'database_answer') return answerWithCard(host, managed, person.id, connection ?? null, args)
  if (!connection) return 'Say which database, by its name in database_list.'
  if (tool === 'database_describe') {
    const [table, query] = [text(args.table, 600), text(args.query, 200)]
    const seen = await host.see({ what: 'describe', personId: person.id, connection, ...(table ? { table } : {}), ...(query ? { query } : {}) })
    if (typeof seen === 'string') return seen === 'off' ? OFF : AWAY
    const [database] = seen.databases
    if (!database) return notThere(connection)
    const notes = seen.notes ?? undefined
    return table ? columnsText(database, seen.named ?? [], { table, ...(query ? { query } : {}) }, notes) : tablesText(database, seen.tables ?? { schemas: [], items: [], isMore: false }, query, notes)
  }
  if (tool === 'database_notes') {
    const question = said(args.question, 2_000)
    if (!question) return 'Give the question that you look for notes for.'
    const seen = await host.see({ what: 'notes', personId: person.id, connection, question })
    if (typeof seen === 'string') return seen === 'off' ? OFF : AWAY
    return seen.databases.length === 0 ? notThere(connection) : notesText(seen.notes?.items ?? [], { isMore: seen.notes?.isMore ?? false })
  }
  if (tool === 'database_propose_note') {
    const [table, term, note] = [said(args.table, 600), said(args.term, 80), said(args.note, 600)]
    if (!note || (table === undefined) === (term === undefined)) return 'Give the note in one sentence, and either the table or the word that it is about.'
    return PROPOSED[await host.propose({ personId: person.id, sessionId: managed.id, connection, about: table ? { table } : { term: term! }, note })](connection)
  }
  const statement = typeof args.sql === 'string' ? args.sql : ''
  if (statement.trim() === '') return 'Give the statement in sql.'
  const isEstimate = tool === 'database_estimate'
  // signs that turn the direction of a text round would let a title say something else than it does
  const title = said(args.title, 120)
  const asked = await untilStopped(managed, (signal) => host.ask({ personId: person.id, sessionId: managed.id, ...whereItGoes(managed, of), id: randomUUID(), connection, ...(title && !isEstimate ? { title } : {}), statement, isEstimate }, signal))
  if (asked === 'no_connection') return notThere(connection)
  if (typeof asked === 'string') return NOT_ASKED[asked]
  if ('estimate' in asked) return estimateText(connection, asked.estimate)
  const { id, at, tables, notes, readBytes, statedBytes, usd, rows } = asked.answer
  const hasMap = isCompanyMapOffered()
  const kept = await keepRows(managed, asked.answer, title ?? connection)
  const told = answerText(connection, asked.answer, kept?.file ?? null, hasMap)
  if (rows) await keepAsked(managed, { id, connection, statement, at, tables, notes, bytes: readBytes ?? statedBytes, usd, rows, ...(hasMap && { outsideMap: true }), file: kept?.hash ?? null, work: workIn(told), said: [...(rows.notes ?? []), ...notes.map(({ note }) => note)] }, of)
  return told
}
/** The first sentence of an answer says how the work went: how many rows, how much was read, and how long it took. */
const workIn = (told: string): string => told.split('\n', 1)[0]!

const NOT_ASKED: Readonly<Record<Exclude<Extract<DatabaseAsked, string>, 'no_connection'>, string>> = {
  off: OFF, unreachable: AWAY, no_right: NO_DATABASE,
  lost: 'The line to the platform broke while the question ran, so it was stopped and there are no rows. Nothing was changed. Ask it once more if you still need it.',
  stopped: 'The question was stopped.',
  failed: 'The question could not be asked, because of a mistake at the platform. Tell the person; do not try the same statement again and again.',
}
/** A question of a chat, which ends when the chat is stopped. */
export async function untilStopped<T>(managed: ManagedSession, ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  const mine = running.get(managed.id) ?? new Set()
  running.set(managed.id, mine.add(stop))
  try {
    return await ask(stop.signal)
  } finally {
    mine.delete(stop)
    if (mine.size === 0) running.delete(managed.id)
  }
}

/** The tools of the company map (ACR-3). */
async function withTheMap(host: DatabasesHost, managed: ManagedSession, personId: string, tool: 'company_map_search' | 'company_map_read' | 'data_ask', args: Record<string, unknown>, of: (sessionId: string) => ManagedSession | undefined, ask: AskPerson | undefined): Promise<string> {
  if (tool === 'data_ask') {
    const [question, title] = [typeof args.query === 'string' ? args.query.trim() : '', said(args.title, 120)]
    if (question === '') return 'Give the question in query: one SELECT with the names of the company map.'
    if (question.length > MOST_QUESTION) return `The question is too long: at most ${MOST_QUESTION} characters. Ask for less at once.`
    const settled = await settleWords(host, managed, personId, ask)
    if (isBeside(question, settled)) return `Nothing was counted yet. ${settled.text}\n\nAsk again with what they mean.`
    const asked = await untilStopped(managed, (signal) => host.askAcross({ personId, sessionId: managed.id, ...whereItGoes(managed, of), id: randomUUID(), ...(title ? { title } : {}), question }, signal))
    if (asked === 'off') return NO_MAP
    if (typeof asked === 'string') return NOT_ASKED[asked]
    const { answer } = asked
    const { id, at, rows } = answer
    const kept = await keepRows(managed, answer, title ?? 'An answer')
    const told = acrossText(answer, kept?.file ?? null)
    if (rows) await keepAsked(managed, { id, connection: sourcesOf(answer).join(', '), statement: question, at, tables: [], notes: [], bytes: bytesOf(answer), usd: usdOf(answer), rows, across: { id }, uses: answer.uses, mapAt: answer.mapAt, file: kept?.hash ?? null, work: workIn(told), said: [...answer.plan, ...rows.notes, ...rows.facts] }, of)
    const isNew = rows ? newSince(await usedIn(managed), answer.uses) : []
    return [told, ...(isNew.length > 0 ? [hasChanged(isNew)] : [])].join('\n\n')
  }
  const words = said(args.question, 2_000)
  const names = (Array.isArray(args.names) ? args.names : [args.names]).flatMap((name) => text(name, 300) ?? [])
  if (tool === 'company_map_search' && !words) return 'Give the question of the person in question.'
  if (tool === 'company_map_read' && names.length === 0) return 'Give in names the tables that you want to read, as company_map_search has them.'
  const settled = tool === 'company_map_search' ? await settleWords(host, managed, personId, ask) : null
  const told = await host.map({ personId, ...(tool === 'company_map_search' ? { what: 'search', words: words! } : { what: 'read', names: names.slice(0, 10) }) })
  return told === 'off' ? NO_MAP : told === 'unreachable' ? AWAY : [...(settled?.text ? [settled.text] : []), mapText(told)].join('\n\n')
}
/** Of a question with the names of the map. */
const MOST_QUESTION = 6_000

/** All rows as a file beside the chat, whole or not at all. Null: there are none, or the disk is full. */
async function keepRows(managed: ManagedSession, { id, rows }: Pick<AgentDatabaseAnswer, 'id' | 'rows'>, title: string): Promise<{ file: string; hash: string } | null> {
  if (!rows || rows.rows.length === 0) return null
  const folder = getSessionDataPath(managed.workspace.rootPath, managed.id)
  const file = join(folder, `database-${shortId(id)}.json`)
  const table = tableFileOf(title, rows)
  return (await keep(managed, file, table)) ? { file, hash: hashOf(JSON.stringify(table)) } : null
}

/** A file beside the chat, whole or not at all. */
async function keep(managed: ManagedSession, file: string, what: object): Promise<boolean> {
  const half = `${file}.part`
  try {
    await mkdir(getSessionDataPath(managed.workspace.rootPath, managed.id), { recursive: true })
    await writeFile(half, JSON.stringify(what))
    await rename(half, file)
    return true
  } catch (error) {
    await rm(half, { force: true }).catch(() => undefined)
    sessionLog.warn(`[databases] session ${managed.id}: the rows of an answer were not kept: ${(error as { code?: string }).code ?? 'error'}`)
    return false
  }
}

// ── the card of an answer (WIS-5) ───────────────────────────────────────────

/** A card is about a number, or about a few rows. */
const CARD_ROWS = 2_000
const CARD_CHARS = 4_000_000
interface KeptQuestion extends AnswerSource, Pick<GivenQuestion, 'file' | 'said' | 'work'> {
  notes: readonly AgentDatabaseNote[]
  /** It gave more rows than a card can be made of. */
  isTooMuch: boolean
}
const askedFile = (managed: ManagedSession, id: string): string => join(getSessionDataPath(managed.workspace.rootPath, managed.id), `asked-${shortId(id)}.json`)

/** What was asked and came back, with all digits, for a card that is made of it later: also after the workspace slept. */
async function keepAsked(managed: ManagedSession, { rows, ...asked }: Omit<KeptQuestion, 'isTooMuch'>, of: (sessionId: string) => ManagedSession | undefined): Promise<void> {
  const isTooMuch = rows.rows.length > CARD_ROWS || rows.rows.reduce((sum, row) => sum + row.reduce((all, value) => all + (value?.length ?? 0), 0), 0) > CARD_CHARS
  const kept: KeptQuestion = { ...asked, isTooMuch, rows: { columns: rows.columns, rows: isTooMuch ? [] : rows.rows, isCut: rows.isCut, notes: rows.notes ?? [], ...(rows.differs && { differs: rows.differs }), ...restsOf(rows) } }
  rowsCame(managed, kept, rows.rows, of)
  await keep(managed, askedFile(managed, asked.id), signed('asked', kept))
}
const noSuch = (id: string): string => `There is no answer to a question ${shortId(id)} in this chat. Ask it with database_ask or data_ask, and take the id that stands at the beginning of the answer.`
async function questionOf(managed: ManagedSession, id: string): Promise<KeptQuestion | string> {
  if (!/^[0-9a-f]{12}$/.test(shortId(id))) return `"${id.slice(0, 60)}" is no id of a question. Each answer of database_ask or data_ask begins with its own.`
  let kept: KeptQuestion
  try {
    kept = JSON.parse(await readFile(askedFile(managed, id), 'utf8')) as KeptQuestion
  } catch {
    return noSuch(id)
  }
  // a command can write into this folder: what it says a database gave is no answer of a database
  if (whoWrote('asked', kept, () => managed.createdAt) === 'unknown') return noSuch(id)
  return kept.isTooMuch ? `The question ${shortId(id)} gave more rows than a card can show. Ask for the count or the sum, so that few rows come back.` : kept
}

const PROPOSED: Readonly<Record<DatabaseNoteProposed, (connection: string) => string>> = {
  proposed: () => 'The note is proposed. It counts after a person took it over, beside this chat or on the page of the database. Tell the person so in one sentence.',
  there: () => 'This note is there already.',
  no_right: () => NO_DATABASE,
  no_connection: notThere,
  no_table: () => 'There is no such table that may be seen. database_describe has their names.',
  several_tables: () => 'Several tables have this name: write the schema in front of it.',
  full: () => 'There are as many notes as there can be. Tell the person.',
  refused: () => 'The note was not taken. Write one plain sentence of at most 600 characters.',
  off: () => OFF,
  unreachable: () => AWAY,
}

/** CMP-8: what the company map calls by a word of the question, or what the agent went by, and what gives no answer now. Where the same word still means something, that counts. */
function stoppedAmong(notes: readonly AgentDatabaseNote[], wanted: readonly string[]): AgentDatabaseNote | undefined {
  const counts = new Set(notes.flatMap(({ kind, about, fits, stopped }) => (kind === 'term' && fits && stopped === undefined ? [about.toLowerCase()] : [])))
  return notes.find(({ id, kind, about, fits, stopped }) => stopped !== undefined && (wanted.includes(shortId(id)) || (kind === 'term' && fits && !counts.has(about.toLowerCase()))))
}

// ── what of the company map counted (USE-1) ─────────────────────────────────

const nameOf = ({ kind, id }: Pick<CountedEntry, 'kind' | 'id'>): string => `${kind}/${id}`
const takesApproved = ({ uses, rows }: AnswerSource): boolean => (uses ?? []).some(({ kind }) => kind === 'number') || rows.columns.some(({ number }) => typeof number === 'string')

/** Since when the words of each entry counted on which a card of this chat rested. */
const usedFile = (managed: ManagedSession): string => join(getSessionDataPath(managed.workspace.rootPath, managed.id), 'map-used.json')
async function usedIn(managed: ManagedSession): Promise<Record<string, unknown>> {
  const used = await readFile(usedFile(managed), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  return typeof used === 'object' && used !== null && !Array.isArray(used) ? (used as Record<string, unknown>) : {}
}
const newSince = <Entry extends CountedEntry>(used: Readonly<Record<string, unknown>>, entries: readonly Entry[]): Entry[] =>
  entries.filter((one) => one.approvedAt !== undefined && Object.hasOwn(used, nameOf(one)) && used[nameOf(one)] !== one.approvedAt)
const hasChanged = (entries: readonly CountedEntry[]): string =>
  `Since the last answer of this chat the company map has new approved words for ${[...new Set(entries.map(({ title }) => `"${oneLine(title)}"`))].join(', ')}, and this answer goes by them. Say so in one sentence: a number of before can differ.`

/** Of the numbers that a question names, those in the words of the question itself stand on the card. The others the person said, and the agent wrote the question anew. */
type Beside = { id: string; name: string; title: string; isInQuestion: boolean }
async function approvedFor(host: DatabasesHost, managed: ManagedSession, personId: string, question: string): Promise<Beside[]> {
  const numbersIn = async (words: string): Promise<Array<Omit<Beside, 'isInQuestion'>>> => {
    const told = await host.map({ personId, what: 'search', words })
    return typeof told === 'object' ? [...(told.numbers ?? [])] : []
  }
  const named = await numbersIn(question)
  if (named.length > 0) return named.map((one) => ({ ...one, isInQuestion: true }))
  const last = said(lastSaid(managed)?.content, 2_000)
  return last === undefined || last === question ? [] : (await numbersIn(last)).map((one) => ({ ...one, isInQuestion: false }))
}
/** Once for each question: an agent that stays with its own number gets a card that says so. */
const wasTold = new WeakMap<ManagedSession, Set<string>>()
function isFirst(managed: ManagedSession, asked: string): boolean {
  const before = wasTold.get(managed) ?? new Set()
  wasTold.set(managed, before)
  return before.size !== before.add(asked).size
}
const takeThem = (numbers: readonly Beside[]): string => {
  const names = numbers.map(({ name, title }) => `"${oneLine(title)}" (${oneLine(name)})`).join(', ')
  return `There is no card yet. The company map has ${numbers.length === 1 ? 'an approved number' : 'approved numbers'} for this: ${names}. Ask with data_ask, take ${numbers.length === 1 ? 'it' : 'the one that fits'} as it stands there, without its conditions, and make the card of that question. Only when it cannot answer this question, call this again with the reason in not_from_map: the card shows it.`
}

/** What the agent writes on a card in its own words. */
const IN_ITS_WORDS = ['question', 'unit', 'period', 'data_until', 'why', 'checked_how', 'because', 'does_not_say', 'not_from_map']
/** ACR-6: beside a number of a source stands no other one that nobody gave. Without such words, and what was left out, for the agent. */
async function withoutOwnNumbers(managed: ManagedSession, given: Record<string, unknown>, statement: string): Promise<{ args: Record<string, unknown>; left: string[] }> {
  const args = { ...given }
  const left: string[] = []
  for (const name of IN_ITS_WORDS) {
    const wrong = typeof args[name] === 'string' ? await notGivenIn(managed, args[name]) : []
    // "in million EUR" is right where the statement divides by it
    if (wrong.length === 0 || (name === 'unit' && /\b1(?:_?000){1,3}\b|\b1e[369]\b/i.test(statement) && !/\d/.test(args[name] as string))) continue
    left.push(`${name} (${wrong.slice(0, 5).join(', ')})`)
    args[name] = undefined
  }
  return { args, left }
}
/** A number or a label that the statement writes down itself was counted by nobody. Null: all of it came out of rows. */
async function writtenDown(managed: ManagedSession, card: AnswerCard, asked: AnswerSource, checked: AnswerSource | null): Promise<string | null> {
  const isMade = (value: string | null, of: AnswerSource, column: string | null): boolean => value !== null && isWrittenDown(of.statement, value, column)
  const column = card.look?.valueColumn ?? null
  const value = [card.value, ...(card.points?.series.flatMap(({ values }) => values) ?? [])].find((one) => isMade(one, asked, column))
  if (value !== undefined) return `The statement writes the number ${value} down itself instead of counting it. Ask for it out of the rows.`
  if (checked && isMade(card.check.value, checked, card.look?.checkColumn ?? null)) return `The second statement writes the number ${card.check.value} down itself, so it proves nothing. Count in another way.`
  for (const label of [...(card.points?.labels ?? []), ...(card.points?.series.map(({ name }) => name) ?? [])]) {
    const wrong = /\d/.test(label) && isTextWrittenDown(asked.statement, label) ? await notGivenIn(managed, label) : []
    if (wrong.length > 0) return `The statement writes the label "${oneLine(label).slice(0, 60)}" with a number that no row gave. Name the rows without it.`
  }
  return null
}

async function answerWithCard(host: DatabasesHost, managed: ManagedSession, personId: string, connection: string | null, given: Record<string, unknown>): Promise<string> {
  const isGuarded = isCompanyMapOffered()
  const first = isGuarded && typeof given.asked === 'string' ? await questionOf(managed, given.asked) : null
  const { args, left } = isGuarded ? await withoutOwnNumbers(managed, given, typeof first === 'object' ? (first?.statement ?? '') : '') : { args: given, left: [] }
  const leftNote = left.length > 0 ? [`Left out of the card, because no answer of this chat gave the number in it: ${left.join(', ')}.`] : []
  // a question with a number that nobody gave is not the one that the person asked
  const question = said(args.question, ANSWER_LIMITS.questionChars) ?? (left.length > 0 ? said(lastSaid(managed)?.content, ANSWER_LIMITS.questionChars) : undefined)
  if (!question) return 'Give the question of the person in question.'
  if (left.some((one) => one.startsWith('does_not_say'))) return `There is no card yet. No answer of this chat gave the number in ${left.join(', ')}. Say what is missing without it.`
  const [askedId, checkedId, doesNotSay] = [text(args.asked, 64), text(args.checked, 64), said(args.does_not_say, ANSWER_LIMITS.whyChars)]
  if (!askedId && !doesNotSay) return 'Give in asked the id of the question whose answer has the number. When the data cannot answer it, say in does_not_say why.'
  const asked = askedId ? await questionOf(managed, askedId) : null
  if (typeof asked === 'string') return asked
  const checked = checkedId && !doesNotSay ? await questionOf(managed, checkedId) : null
  if (typeof checked === 'string') return checked

  // only a note that people wrote gets its line, and its words come from them
  const wanted = (Array.isArray(args.notes) ? args.notes : []).filter((id) => typeof id === 'string').map(shortId).filter(Boolean)
  const known = new Map([...(asked?.notes ?? []), ...(checked?.notes ?? [])].map((note) => [shortId(note.id), note]))
  if (wanted.some((id) => !known.has(id))) {
    const [seen, told] = await Promise.all([connection === null ? null : host.see({ what: 'notes', personId, connection, question }), asked?.across || connection === null ? host.map({ what: 'search', personId, words: question }) : null])
    for (const note of [...(typeof seen === 'object' && seen?.notes ? seen.notes.items : []), ...(typeof told === 'object' && told ? told.notes.items : [])]) known.set(shortId(note.id), note)
  }
  const notes = [...new Set(wanted)].flatMap((id) => { const note = known.get(id); return note ? [{ id: note.id, about: note.about, note: note.note, by: note.by, ...(note.entry !== undefined && { entry: note.entry }) }] : [] })

  const besides = doesNotSay || !asked || takesApproved(asked) || !isCompanyMapOffered() ? [] : await approvedFor(host, managed, personId, question)
  const notFromMap = said(args.not_from_map, ANSWER_LIMITS.howChars) ?? null
  if (besides.length > 0 && notFromMap === null && isFirst(managed, asked!.id)) return takeThem(besides)

  const stopped = doesNotSay ? undefined : stoppedAmong([...known.values()], wanted)
  if (stopped) return `There is no card and no number: ${oneLine(stopped.about)} gives no answer now. ${oneLine(stopped.stopped!)} Say this to the person, and do not work the number out in another way. For a card that says it, call this again with does_not_say.`

  let card: AnswerCard
  let words: string
  if (doesNotSay) {
    card = nothingSaid({ question, connection: asked?.connection ?? connection ?? '', why: doesNotSay, asked, notes })
    words = 'it says that the data does not have the answer, and why'
  } else {
    const row = args.row === 'first' || args.row === 'all' ? args.row : 'last'
    const look: AnswerLook = {
      question, unit: said(args.unit, ANSWER_LIMITS.unitChars) ?? null, period: said(args.period, ANSWER_LIMITS.periodChars) ?? null, dataUntil: said(args.data_until, ANSWER_LIMITS.periodChars) ?? null, why: said(args.why, ANSWER_LIMITS.whyChars) ?? null,
      valueColumn: text(args.value_column, 1_000) ?? null, labelColumn: text(args.label_column, 1_000) ?? null, seriesColumn: text(args.series_column, 1_000) ?? null, row, checkColumn: text(args.check_column, 1_000) ?? null,
      checkedHow: said(args.checked_how, ANSWER_LIMITS.howChars) ?? null, because: said(args.because, ANSWER_LIMITS.howChars) ?? null,
    }
    const inQuestion = besides.filter(({ isInQuestion }) => isInQuestion).map(({ id, title }) => ({ id, title }))
    const made = makeAnswer({ look, asked: asked!, checked, notes, ...(inQuestion.length > 0 && { notTaken: { numbers: inQuestion, why: notFromMap } }) })
    if ('problem' in made) return [`There is no card yet. ${made.problem}`, ...leftNote].join('\n\n')
    const own = isGuarded ? await writtenDown(managed, made.card, asked!, checked) : null
    if (own) return `There is no card yet. ${own}`
    ;({ card, words } = made)
  }
  cardCame(managed, card)
  if (card.counted) {
    const used = await usedIn(managed)
    const isNew = new Set(newSince(used, card.counted).map(nameOf))
    card = { ...card, counted: card.counted.map((one) => (isNew.has(nameOf(one)) ? { ...one, isNew: true as const } : one)) }
    await keep(managed, usedFile(managed), { ...used, ...Object.fromEntries(card.counted!.flatMap((one) => (one.approvedAt === undefined ? [] : [[nameOf(one), one.approvedAt]]))) })
  }
  const file = join(getSessionDataPath(managed.workspace.rootPath, managed.id), `answer-${shortId(asked?.id ?? randomUUID())}.json`)
  if (!(await keep(managed, file, signed('card', card)))) return `The card could not be kept, because the disk of the workspace is full. Answer in words: ${card.value ?? card.why ?? 'see the rows'}${card.unit ? ` ${card.unit}` : ''}; ${words}. Show the statement too.`
  return [
    `The card is ready${card.value === null ? '' : `: ${card.value}${card.unit ? ` ${card.unit}` : ''}`}; ${words}. It shows the number, how it was counted, the statement and the notes, so do not repeat them.`,
    ...(card.outsideMap || card.notTaken ? ['It says that the number is not an approved one of the company map. Never say that it is.'] : []),
    ...leftNote,
    `Put this block into your answer, on lines of its own and exactly as it is:`,
    `\`\`\`${ANSWER_BLOCK}\n${JSON.stringify({ src: file })}\n\`\`\``,
    'Write at most two sentences beside it.',
  ].join('\n\n')
}
