/**
 * WIS-4: the databases of the organisation in the chats of a Cowork workspace (docs/cloud/data-connections.md).
 *
 * The tools `database_list`, `database_describe`, `database_estimate` and `database_ask` go to the host (`SessionManager.setDatabasesHost`; the cloud
 * runner), and it asks the platform for the person the turn works for (`turn-persons.ts`). A turn that works for nobody known, or for several people, asks
 * nothing: a question is always asked in the name of one person, with what they may see. The workspace never has a password of a database.
 *
 * All rows of an answer are kept in the chat's data folder, as a file that a `datatable` block shows, and the first ones stand in the answer.
 * A Stop of the person stops the question at the database too.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isSpecsAgentSession } from '@nexgile/shared/agent'
import { type AgentDatabase, type AgentDatabaseAnswer, type AgentDatabaseColumns, type AgentDatabaseEstimate, type AgentDatabaseTable, answerText, columnsText, databasesText, estimateText, NO_DATABASE, tableFileOf, tablesText } from '@nexgile/shared/databases'
import { getSessionDataPath } from '@nexgile/shared/sessions'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { turnPersonOf } from './turn-persons'

export type DatabasesLook = { personId: string } & ({ what: 'list' } | { what: 'describe'; connection: string; table?: string; query?: string })
export interface DatabasesSeen {
  databases: readonly AgentDatabase[]
  tables: { schemas: ReadonlyArray<{ name: string; tables: number }>; items: readonly AgentDatabaseTable[]; isMore: boolean } | null
  named: readonly AgentDatabaseColumns[] | null
}
export interface DatabaseQuestion {
  personId: string
  sessionId: string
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

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : undefined)
const OFF = 'The databases are switched off for now. Tell the person that you cannot ask one.'
const AWAY = 'The platform that asks the databases does not answer just now. Try again in a minute, or tell the person.'
const NOBODY = 'A database is only asked in the name of one person, and this turn works for nobody known or for several people at once. Ask one of them to write the question in a message of their own.'
const notThere = (name: string): string => `There is no database "${name.replace(/\s+/g, ' ').slice(0, 60)}" that this person may ask. database_list has those that there are.`

/** The answer of a tool. What it cannot give it says in words. */
export async function answerDatabases(host: DatabasesHost | null, managed: ManagedSession, tool: string, args: Record<string, unknown>): Promise<string> {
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
    return table ? columnsText(database, seen.named ?? [], { table, ...(query ? { query } : {}) }) : tablesText(database, seen.tables ?? { schemas: [], items: [], isMore: false }, query)
  }
  const statement = typeof args.sql === 'string' ? args.sql : ''
  if (statement.trim() === '') return 'Give the statement in sql.'
  const isEstimate = tool === 'database_estimate'
  // signs that turn the direction of a text round would let a title say something else than it does
  const title = text(typeof args.title === 'string' ? args.title.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ') : null, 120)
  const stop = new AbortController()
  const mine = running.get(managed.id) ?? new Set()
  running.set(managed.id, mine.add(stop))
  let asked: DatabaseAsked
  try {
    asked = await host.ask({ personId: person.id, sessionId: managed.id, id: randomUUID(), connection, ...(title && !isEstimate ? { title } : {}), statement, isEstimate }, stop.signal)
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
  return answerText(connection, asked.answer, await keepRows(managed, asked.answer, title ?? connection))
}

/** All rows as a file beside the chat, whole or not at all. Null: there are none, or the disk is full. */
async function keepRows(managed: ManagedSession, { id, rows }: AgentDatabaseAnswer, title: string): Promise<string | null> {
  if (!rows || rows.rows.length === 0) return null
  const folder = getSessionDataPath(managed.workspace.rootPath, managed.id)
  const file = join(folder, `database-${id.replace(/[^0-9a-f]/g, '').slice(-12)}.json`)
  const half = `${file}.part`
  try {
    await mkdir(folder, { recursive: true })
    await writeFile(half, JSON.stringify(tableFileOf(title, rows)))
    await rename(half, file)
    return file
  } catch (error) {
    await rm(half, { force: true }).catch(() => undefined)
    sessionLog.warn(`[databases] session ${managed.id}: the rows of an answer were not kept: ${(error as { code?: string }).code ?? 'error'}`)
    return null
  }
}
