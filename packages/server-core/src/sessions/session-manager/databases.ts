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
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isSpecsAgentSession } from '@nexgile/shared/agent'
import {
  type AgentDatabase, type AgentDatabaseAnswer, type AgentDatabaseColumns, type AgentDatabaseEstimate, type AgentDatabaseNote, type AgentDatabaseNotes, type AgentDatabaseTable, ANSWER_BLOCK, ANSWER_LIMITS, type AnswerCard, type AnswerLook,
  type AnswerSource, answerText, columnsText, databasesText, estimateText, makeAnswer, NO_DATABASE, nothingSaid, notesText, shortId, tableFileOf, tablesText,
} from '@nexgile/shared/databases'
import { getSessionDataPath } from '@nexgile/shared/sessions'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { comesFrom, turnPersonOf } from './turn-persons'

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
  /** Where the work comes from when that is outside of the app, such as `door:slack`: its answer can go back there. */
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
export interface DatabasesHost {
  /** Looks whether this person may ask one, so that the tools are there from the first turn on. Quick, from memory when it was asked a moment ago, and never throws. */
  look(personId: string): Promise<void>
  see(question: DatabasesLook): Promise<DatabasesSeen | 'off' | 'unreachable'>
  /** Waits as long as the question takes, and stops it when `signal` ends. Never throws. */
  ask(question: DatabaseQuestion, signal: AbortSignal): Promise<DatabaseAsked>
  /** Proposes a note for a person to take over. Never throws. */
  propose(note: DatabaseNoteProposal): Promise<DatabaseNoteProposed>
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
  const from = [...new Set([...comesFrom(managed), ...comesFrom(chat)])].filter((one) => one.startsWith('door:')).slice(0, 20)
  return { ...(chat === managed ? {} : { chatId: chat.id }), ...(from.length > 0 ? { from } : {}) }
}

/** The answer of a tool. What it cannot give it says in words. */
export async function answerDatabases(host: DatabasesHost | null, managed: ManagedSession, tool: string, args: Record<string, unknown>, of: (sessionId: string) => ManagedSession | undefined = () => undefined): Promise<string> {
  if (!host) return NO_DATABASE
  const person = turnPersonOf(managed)
  if (person.kind !== 'person') return NOBODY
  if (tool === 'database_list') {
    const seen = await host.see({ what: 'list', personId: person.id })
    return seen === 'off' ? OFF : seen === 'unreachable' ? AWAY : databasesText(seen.databases)
  }
  const connection = text(args.database, 60)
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
  if (tool === 'database_answer') return answerWithCard(host, managed, person.id, connection, args)
  const statement = typeof args.sql === 'string' ? args.sql : ''
  if (statement.trim() === '') return 'Give the statement in sql.'
  const isEstimate = tool === 'database_estimate'
  // signs that turn the direction of a text round would let a title say something else than it does
  const title = said(args.title, 120)
  const stop = new AbortController()
  const mine = running.get(managed.id) ?? new Set()
  running.set(managed.id, mine.add(stop))
  let asked: DatabaseAsked
  try {
    asked = await host.ask({ personId: person.id, sessionId: managed.id, ...whereItGoes(managed, of), id: randomUUID(), connection, ...(title && !isEstimate ? { title } : {}), statement, isEstimate }, stop.signal)
  } finally {
    mine.delete(stop)
    if (mine.size === 0) running.delete(managed.id)
  }
  switch (asked) {
    case 'off': return OFF
    case 'unreachable': return AWAY
    case 'no_connection': return notThere(connection)
    case 'no_right': return NO_DATABASE
    case 'lost': return 'The line to the platform broke while the question ran, so it was stopped and there are no rows. Nothing was changed. Ask it once more if you still need it.'
    case 'stopped': return 'The question was stopped.'
    case 'failed': return 'The question could not be asked, because of a mistake at the platform. Tell the person; do not try the same statement again and again.'
  }
  if ('estimate' in asked) return estimateText(connection, asked.estimate)
  await keepAsked(managed, connection, statement, asked.answer)
  return answerText(connection, asked.answer, await keepRows(managed, asked.answer, title ?? connection))
}

/** All rows as a file beside the chat, whole or not at all. Null: there are none, or the disk is full. */
async function keepRows(managed: ManagedSession, { id, rows }: AgentDatabaseAnswer, title: string): Promise<string | null> {
  if (!rows || rows.rows.length === 0) return null
  const folder = getSessionDataPath(managed.workspace.rootPath, managed.id)
  const file = join(folder, `database-${shortId(id)}.json`)
  return (await keep(managed, file, tableFileOf(title, rows))) ? file : null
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
interface KeptQuestion extends AnswerSource {
  notes: readonly AgentDatabaseNote[]
  /** It gave more rows than a card can be made of. */
  isTooMuch: boolean
}
const askedFile = (managed: ManagedSession, id: string): string => join(getSessionDataPath(managed.workspace.rootPath, managed.id), `asked-${shortId(id)}.json`)

/** What was asked and came back, with all digits, for a card that is made of it later: also after the workspace slept. */
async function keepAsked(managed: ManagedSession, connection: string, statement: string, { id, at, tables, notes, readBytes, statedBytes, usd, rows }: AgentDatabaseAnswer): Promise<void> {
  if (!rows) return
  const isTooMuch = rows.rows.length > CARD_ROWS || rows.rows.reduce((sum, row) => sum + row.reduce((all, value) => all + (value?.length ?? 0), 0), 0) > CARD_CHARS
  const kept: KeptQuestion = { id, connection, statement, at, tables, notes, bytes: readBytes ?? statedBytes, usd, isTooMuch, rows: { columns: rows.columns, rows: isTooMuch ? [] : rows.rows, isCut: rows.isCut, notes: rows.notes } }
  await keep(managed, askedFile(managed, id), kept)
}
async function questionOf(managed: ManagedSession, id: string): Promise<KeptQuestion | string> {
  if (!/^[0-9a-f]{12}$/.test(shortId(id))) return `"${id.slice(0, 60)}" is no id of a question. Each answer of database_ask begins with its own.`
  let kept: KeptQuestion
  try {
    kept = JSON.parse(await readFile(askedFile(managed, id), 'utf8')) as KeptQuestion
  } catch {
    return `There is no answer to a question ${shortId(id)} in this chat. Ask it with database_ask, and take the id that stands at the beginning of the answer.`
  }
  return kept.isTooMuch ? `The question ${shortId(id)} gave more rows than a card can show. Let the database count or add up, so that few rows come back.` : kept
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

async function answerWithCard(host: DatabasesHost, managed: ManagedSession, personId: string, connection: string, args: Record<string, unknown>): Promise<string> {
  const question = said(args.question, ANSWER_LIMITS.questionChars)
  if (!question) return 'Give the question of the person in question.'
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
    const seen = await host.see({ what: 'notes', personId, connection, question })
    if (typeof seen !== 'string') for (const note of seen.notes?.items ?? []) known.set(shortId(note.id), note)
  }
  const notes = [...new Set(wanted)].flatMap((id) => { const note = known.get(id); return note ? [{ id: note.id, about: note.about, note: note.note, by: note.by, ...(note.entry !== undefined && { entry: note.entry }) }] : [] })

  let card: AnswerCard
  let words: string
  if (doesNotSay) {
    card = nothingSaid({ question, connection: asked?.connection ?? connection, why: doesNotSay, asked, notes })
    words = 'it says that the data does not have the answer, and why'
  } else {
    const row = args.row === 'first' || args.row === 'all' ? args.row : 'last'
    const look: AnswerLook = {
      question, unit: said(args.unit, ANSWER_LIMITS.unitChars) ?? null, period: said(args.period, ANSWER_LIMITS.periodChars) ?? null, dataUntil: said(args.data_until, ANSWER_LIMITS.periodChars) ?? null, why: said(args.why, ANSWER_LIMITS.whyChars) ?? null,
      valueColumn: text(args.value_column, 1_000) ?? null, labelColumn: text(args.label_column, 1_000) ?? null, seriesColumn: text(args.series_column, 1_000) ?? null, row, checkColumn: text(args.check_column, 1_000) ?? null,
      checkedHow: said(args.checked_how, ANSWER_LIMITS.howChars) ?? null, because: said(args.because, ANSWER_LIMITS.howChars) ?? null,
    }
    const made = makeAnswer({ look, asked: asked!, checked, notes })
    if ('problem' in made) return `There is no card yet. ${made.problem}`
    ;({ card, words } = made)
  }
  const file = join(getSessionDataPath(managed.workspace.rootPath, managed.id), `answer-${shortId(asked?.id ?? randomUUID())}.json`)
  if (!(await keep(managed, file, card))) return `The card could not be kept, because the disk of the workspace is full. Answer in words: ${card.value ?? card.why ?? 'see the rows'}${card.unit ? ` ${card.unit}` : ''}; ${words}. Show the statement too.`
  return [
    `The card is ready${card.value === null ? '' : `: ${card.value}${card.unit ? ` ${card.unit}` : ''}`}; ${words}. It shows the number, how it was counted, the statement and the notes, so do not repeat them.`,
    `Put this block into your answer, on lines of its own and exactly as it is:`,
    `\`\`\`${ANSWER_BLOCK}\n${JSON.stringify({ src: file })}\n\`\`\``,
    'Write at most two sentences beside it.',
  ].join('\n\n')
}
