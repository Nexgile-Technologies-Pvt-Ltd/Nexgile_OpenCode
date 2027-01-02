/**
 * WIS-4 (#2366): one question to a database of the organisation, whoever brings it: a chat (runner-routes.ts) or a page (handlers.ts). There is no other way
 * to a warehouse than this one.
 *
 * 1. The person may ask, and the connection is open for them, checked, and not paused.
 * 2. The statement is read by a parser of this SQL and written anew (statement/check.ts). It only reads, touches only what may be seen, and hidden columns are
 *    left out or shown in part before anything else in it can look at them. Where each person sees only their own rows (rows-of-person.ts), so are the rows of others.
 * 3. The warehouse says how much it would read. Above the limit of a question or of the person's day it is not asked. A system that is no database (ACR-8) says how many calls it would
 *    take: they are counted too, for the question and for all who ask that connection in a day.
 * 4. The question stands in the record before the warehouse gets it, so that what is asked counts even when this program is stopped. ACR-9: it stands there from the moment in which it waits for
 *    its turn at the source (turns.ts), and when it had to wait, the first two steps are done once more.
 * 5. The warehouse is asked, with limits of its own for time, bytes and rows, over an account that can only read.
 * 6. Before the rows are given, it is looked again whether the person may still have them and nothing was hidden meanwhile.
 *
 * A question that is not asked stands in the record too, with the reason. The rows are never kept. Neither the statement nor a value goes into a log.
 */
import { createHash } from 'node:crypto'
import { SqlFailure, type RawAnswer, type Taken } from '@nexgile/agent-runtime/connectors/sql/alone'
import { ConnectionLost } from '@nexgile/agent-ontology/from-sql'
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { bytesInWords } from '@nexgile/shared/databases'
import { OWN_ROWS } from '@nexgile/shared/databases/answer'
import { durationInWords } from '@nexgile/shared/databases/missing'
import { type DataEstimate, type DataPrice, type DataProof, type DataReason, type DataRows, type DataSystem, isDataApp, ownAccountBy } from '@nexgile/platform-client'
import { peopleWho, standingIn } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import { ApiError } from '../http/errors.ts'
import { beginCheck, isGood, isRefused, isUnsaid } from './check.ts'
import { type DataEnv, isThere, openPlace } from './env.ts'
import { wasThere, whatChanged } from './gone.ts'
import { NOTHING_HIDDEN, saidAfter, type SaidOfHidden, saidOfHidden, saysItAfter, saysItAtOnce } from './hides.ts'
import { countAsked } from './metrics.ts'
import { type OwnAccount, ownAccountOf } from './own-accounts.ts'
import { openWithOwn } from './own-sign-in.ts'
import { placeIsFree, placeOf, untilPlace } from './person-places.ts'
import { REASONS } from './reasons.ts'
import { asksForRoutines, ROUTINES } from './routines.ts'
import { type Access, accessTo, factsOf, NOTHING_KNOWN, othersWhoRead, type RowsFor, seesAsMuch } from './rows-of-person.ts'
import { AT_ONCE, MayWrite, type Turned, WAKE_MS } from './sessions.ts'
import { checkStatement, type ShownTable, type Shows, StatementRefused } from './statement/check.ts'
import { sameAddress } from './statement/rows.ts'
import { WRITING } from './statement/systems.ts'
import { inSteps } from './steps.ts'
import * as store from './store.ts'
import { freeTurn, type HowItWas, NoTurn, type Turn } from './turns.ts'
import { CHANGED, longestOf, whyNoTurn } from './turns-said.ts'

export interface Asking {
  orgId: string
  connectionId: string
  /** Made by whoever asks, so that a question that is sent twice is asked once. */
  questionId: string
  userId: string
  /** The person looks after the connections. */
  manages: boolean
  workspaceId: string | null
  sessionId: string | null
  /** ACR-5: the chat for which that session works, when that is another one. */
  chatId?: string | null
  /** For a chat: whether the person is still in its workspace. */
  isHere?: (tx: OrgTx) => Promise<boolean>
  title: string
  statement: string
  /** What the record of questions has of it, where the statement holds values that do not belong there (company-map/across/source.ts). Without it, the statement itself. */
  recorded?: string
  /** So many rows it may have at most, in place of the rows of an answer. Only for what nobody sees: the lines of a part of a question over several sources (`linesAtOnce` in company-map/across/parts.ts). */
  lines?: number
  /** ACR-5: the answer goes to others than this person, such as a channel. Nothing is given that depends on a person. */
  isForOthers?: boolean
  /**
   * USE-4: everybody who will read the answer, when they are known, this person too: only rows that each of them may see are given, and only when each of them may ask this connection. Looked at
   * again while the question runs and before its rows are given.
   */
  readers?: readonly string[]
  /** ACR-5: "Try it as somebody": whose rows are counted for an administrator, who never gets one of them. */
  rowsOf?: string
  /** So many milliseconds it waits for a place while other questions of this person run. Without it, it says at once that there are too many. */
  waitsForPlaceMs?: number
  /** ACR-9: nobody waits for it, such as an order by the clock. People come before it, and it is not asked in the hours that a source has for people alone. */
  isProgram?: boolean
  /** ACR-3: it is asked for a part of a question over several sources (company-map/across/ask.ts). */
  across?: store.InAcross
  /**
   * DRF-2: one of our own fixed questions to the catalogue of the source is asked (routines.ts), and `statement` only says in the record what it was. Nothing that somebody wrote is ever asked this
   * way. The answer can name tables and columns that this person may not see, so whoever asks shows it to nobody and takes out of it only what lies over those that they may.
   */
  ofCatalogue?: 'routines'
}
export interface Asked {
  question: store.QuestionRow
  answer: DataRows | null
  /** It was asked, and something that it names is gone from the database since it was read last. `question.message` says what. */
  hasChanged?: boolean
  /** ACR-9: its turn did not come, so the source itself said nothing to it. */
  hadNoTurn?: boolean
  /** With `answer`: of which tables only a part was read, and which. */
  part?: RowsPart[]
  /** ACR-9: so many places one person has at this source at most, when it got its turn among those of everybody. */
  places?: number
  /** With `answer`: the database is a copy, and so many seconds behind. */
  behind?: number | 'unknown'
}
/** What was read of a table of which not everybody sees the same rows. `values` null: the database or the account says which ones they are. */
export interface RowsPart {
  table: string
  column: string | null
  values: readonly string[] | null
}

/** Questions of one person at one connection at the same time. */
export const PERSON_AT_ONCE = 3
/** For the estimate alone. */
const ESTIMATE_MS = 30_000
/** So long an answer waits for the database of the platform. */
const AWAY_MS = 45_000

const TERABYTE = 1e12
const HOUR_MS = 3600_000
export const usdOf = ({ perTerabyte, perHour }: DataPrice, bytes: number | null, ms: number | null): number | null => {
  const parts = [perTerabyte === null || bytes === null ? null : (perTerabyte * bytes) / TERABYTE, perHour === null || ms === null ? null : (perHour * ms) / HOUR_MS].filter((part) => part !== null)
  return parts.length === 0 ? null : Math.round(parts.reduce((sum, part) => sum + part, 0) * 1e6) / 1e6
}

/** Why a question got no answer, for whoever asked. */
class NoAnswer extends Error {
  constructor(
    readonly state: 'refused' | 'over_limit' | 'failed' | 'stopped',
    readonly reason: DataReason,
    message: string,
    readonly statedBytes: number | null = null,
  ) {
    super(message)
  }
}

/** The numbers that the systems have for a division by zero. The library passes on no words of a server, and this one is worth some of ours. */
const BY_ZERO = /\((?:code 22012|error (?:8134|1365|100051)|ORA-01476|DIVIDE_BY_ZERO)\)/
const IN_THE_WAY = 'Something else needed the same table, so the database ended the question before it had an answer. Ask it again in a moment. A copy of a database does this while its main server changes the table. When it happens often, whoever looks after the copy lets questions finish first, in PostgreSQL with "max_standby_streaming_delay".'
function failed(error: unknown, statedBytes: number | null, limit: number, isOwn = false): NoAnswer {
  if (error instanceof NoAnswer) return error
  if (error instanceof MayWrite && isOwn) return new NoAnswer('failed', 'rows_own_account', 'Your own account can change something in this database, so nobody asks with it. Enter one under Settings, Databases that can only read.', statedBytes)
  // what it can change is for whoever looks after the connection
  if (error instanceof MayWrite) return new NoAnswer('failed', 'not_ready', 'The account of this connection can change something in the database, so nobody asks with it until that is repaired under Settings, Databases.', statedBytes)
  if (error instanceof SqlFailure && error.code === 'own_sign_in') return new NoAnswer('failed', 'rows_own_account', error.message, statedBytes)
  if (error instanceof SqlFailure) {
    // the words of the library are for the settings of a file, which nobody has here
    if (error.code === 'too_expensive') return new NoAnswer('over_limit', 'bytes', `This question would read more than ${bytesInWords(limit)}, which is the limit of the connection for one question. It was not asked.`, statedBytes)
    // counted before one of its records was read, or while the last of its calls were used up
    if (error.code === 'needs_calls') return new NoAnswer('over_limit', 'calls', error.message, statedBytes)
    // it was asked again already (sessions.ts)
    if (error.code === 'conflict') return new NoAnswer('failed', 'database', IN_THE_WAY, statedBytes)
    if ((error.code === 'no_table' || error.code === 'no_column') && isOwn) return new NoAnswer('failed', 'no_right', `${error.message} Perhaps your own account may not read it.`, statedBytes)
    return new NoAnswer('failed', REASONS[error.code] ?? 'database', BY_ZERO.test(error.message) ? 'Something in this question is divided by zero, so the database gave no answer. Leave those rows out, or divide by NULLIF(…, 0).' : error.message, statedBytes)
  }
  if (error instanceof ConnectionLost) return new NoAnswer('failed', 'connection_lost', error.message, statedBytes)
  throw error
}

/** Null: somebody can ask it. */
export const notReady = (row: store.ConnectionRow): string | null => {
  if (row.isPaused) return 'This connection is paused.'
  if (row.provenAt === null && row.proof && row.confirmed === null && isUnsaid(row, row.proof)) return 'This system does not tell whether the account of the connection may change something. Whoever looks after the connection has to look at its role there and say that it can only read, under Settings, Databases.'
  if (row.provenAt === null && row.checkId !== null) return 'This connection is being checked. Ask again in a minute.'
  if (row.provenAt === null && row.proof && isRefused(row.proof)) return 'The account of this connection is refused there, so nobody asks with it. It is tried again by itself, a few times in the first half hour and then every hour. Whoever looks after it sees why under Settings, Databases.'
  if (row.provenAt === null) return 'Nobody has shown yet that the account of this connection can only read. Whoever looks after it sees why under Settings, Databases.'
  return row.cataloguePlace === null ? 'Nobody knows yet what is in this database. Whoever looks after it can check it under Settings, Databases.' : null
}

/** The question how many rows a table has. */
export const countOf = ({ system, cataloguePlace }: Pick<store.ConnectionRow, 'system' | 'cataloguePlace'>, { schema, name }: Pick<store.TableRow, 'schema' | 'name'>): string => {
  const { quoted } = WRITING[system]
  return `select count(*) as rows_of_person from ${[...(cataloguePlace?.database ? [cataloguePlace.database] : []), schema, name].map(quoted).join('.')}`
}

/** What the check of a statement has to know: every table that it can be about. */
interface Looked {
  shows: Shows
  /** What whoever asks sees of each of them. */
  access: ReadonlyMap<readonly string[], Access>
  tables: ReadonlyMap<readonly string[], store.TableRow>
}
const look = (row: store.ConnectionRow, all: readonly store.TableRow[], who: RowsFor): Looked => {
  const { database, schema, schemas } = row.cataloguePlace!
  const pathOf = (table: store.TableRow): string[] => [...(database === null ? [] : [database]), table.schema, table.name]
  // a rule without the name of a table counts for a column that comes tomorrow too, so such a table is asked by the names of its columns
  const isListed = (table: store.TableRow): boolean => table.others.length > 0 || row.hidden.some((rule) => rule.table === null && rule.shown !== 'all' && (rule.schema === null || rule.schema.toLowerCase() === table.schema.toLowerCase()))
  const access = new Map<readonly string[], Access>()
  const tables = new Map<readonly string[], store.TableRow>()
  const shown = all.filter(({ state }) => state === 'seen' || state === 'own_rows' || state === 'rows_not_set').flatMap((table): ShownTable[] => {
    const [path, sees] = [pathOf(table), accessTo(row.rowRules, table, who)]
    access.set(path, sees)
    tables.set(path, table)
    if (sees.sees === 'none') return []
    return [{
      path, columns: table.columns.map(({ name }) => name), hidden: new Map(Object.entries(table.hidden)), isListed: isListed(table), ...(sees.sees === 'own' && sees.rows ? { rows: sees.rows, types: new Map(table.columns.map(({ name, type }) => [name, type])) } : {}),
    }]
  })
  return { shows: { system: row.system, schema, schemas, tables: shown }, access, tables }
}
/** Nobody in particular, such as a channel. */
const NOBODY: RowsFor = { facts: null, manages: false }
const isSame = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((part, at) => part.toLowerCase() === other[at]!.toLowerCase())
/** Of a table that is there and closed for whoever asks: said instead of "no such table". */
function whyNoRows({ access }: Looked, written: readonly string[] | null): NoAnswer | null {
  if (written === null) return null
  for (const [path, sees] of access) if (sees.sees === 'none' && isSame(path.slice(-written.length), written)) return new NoAnswer('refused', sees.why, sees.message)
  return null
}

/** A table that somebody chose and that nobody can ask at the moment: said instead of "no such table". */
function whyClosed(tables: readonly store.TableRow[]): NoAnswer | null {
  const closed = tables.find(({ state }) => state === 'look_at_view' || state === 'lost_rule')
  if (!closed) return null
  const name = `${closed.schema}.${closed.name}`
  return closed.state === 'look_at_view'
    ? new NoAnswer('refused', 'look_at_view', `The view "${name}" can show columns that are hidden. Whoever looks after the connection has to look at it first, under Settings, Databases.`)
    : new NoAnswer('refused', 'lost_rule', `In the table "${name}" a column that was hidden is not there any more, so it can have another name now. Whoever looks after the connection has to say which, under Settings, Databases.`)
}

interface Read {
  row: store.ConnectionRow
  /** As somebody wrote it, and the tables that it names, as they were when the database was read last. */
  statement: string
  used: store.TableRow[]
  sql: string
  /** Each table stands in the list of the rows that whoever asks may see (statement/rows.ts). */
  isInLists: boolean
  names: string[]
  notes: string[]
  paths: string[][]
  /** Tables of which not everybody sees the same rows. What was worked out from them belongs to whoever asked. */
  theirs: Array<{ table: store.TableRow; access: Access }>
  /** In whose name the database itself is asked, and the tables that have to have a rule there. */
  person: { id: string; tables: string[][] } | null
  /** Asked with the account of the person. */
  own: OwnAccount | null
}
interface Who extends RowsFor {
  own: OwnAccount | null
}
const isOwnByPage = (row: store.ConnectionRow): boolean => ownAccountBy(row.system, row.way) === 'page'
/** The account of this person at a source that each person asks with their own. */
function accountOf(row: store.ConnectionRow, { own }: Who): OwnAccount {
  if (own === null) throw new NoAnswer('refused', 'rows_own_account', isOwnByPage(row) ? 'Each person asks this system with their own sign-in, and you have not signed in there yet. You can do it under Settings, Databases.' : 'Each person asks this database with an account of their own, and you have not entered yours yet. You can do it under Settings, Databases.')
  if (own.isEnded) throw new NoAnswer('refused', 'rows_own_account', 'Your sign-in to this system is over, so nothing was asked. Sign in again under Settings, Databases.')
  return own
}
/** No table of the company is read, so there are no rows that belong to somebody, and no column that is hidden. */
function readCatalogue(row: store.ConnectionRow, statement: string, who: Who): Read {
  if (!asksForRoutines(row.system)) throw new NoAnswer('refused', 'not_ready', 'This kind of source is not asked how its procedures are written.')
  return { row, statement, used: [], sql: ROUTINES[row.system], isInLists: false, names: [], notes: [], paths: [], theirs: [], person: null, own: row.rowRules.by === 'own_account' ? accountOf(row, who) : null }
}
/** The first two steps. Throws `NoAnswer`. */
async function readStatement(row: store.ConnectionRow, tables: readonly store.TableRow[], { statement, ofCatalogue }: Pick<Asking, 'statement' | 'ofCatalogue'>, who: Who): Promise<Read> {
  const why = notReady(row)
  if (why !== null) throw new NoAnswer('refused', 'not_ready', why)
  if (ofCatalogue) return readCatalogue(row, statement, who)
  const looked = look(row, tables, who)
  try {
    const { sql, tables: used, notes } = await checkStatement(statement, looked.shows)
    const own = used.filter(({ path }) => looked.access.get(path)!.sees === 'own')
    const isWithOwn = row.rowRules.by === 'own_account' && own.length > 0
    const ownAccount = isWithOwn ? accountOf(row, who) : null
    return {
      row, statement, used: used.map(({ path }) => looked.tables.get(path)!), sql, isInLists: used.every(({ rows }) => rows !== undefined), paths: used.map(({ path }) => [...path]), names: used.map(({ path }) => path.slice(-2).join('.')),
      notes: [
        ...(isWithOwn ? [`${OWN_ROWS}: it was asked with your own ${isOwnByPage(row) ? 'sign-in to this system' : 'account of this database'}.`] : []),
        ...(row.rowRules.by === 'database' && own.length > 0 ? [`${OWN_ROWS}: ${own.map(({ path }) => path.at(-1)).join(', ')}. The database itself says which ones they are. There can be others, and nothing here counts them.`] : []),
        ...notes,
      ],
      theirs: used.flatMap(({ path }) => { const table = looked.tables.get(path)!; return accessTo(row.rowRules, table, NOBODY).sees === 'all' ? [] : [{ table, access: looked.access.get(path)! }] }),
      person: row.rowRules.by === 'database' && own.length > 0 ? { id: sameAddress(who.facts!.address!), tables: own.map(({ path }) => [...path]) } : null,
      own: ownAccount,
    }
  } catch (error) {
    if (!(error instanceof StatementRefused)) throw error
    throw (error.code === 'no_table' && (whyNoRows(looked, error.table) ?? whyClosed(tables))) || new NoAnswer('refused', error.code, error.message)
  }
}

/** Which of these tables, as `schema.name`, give whoever asks no row at all, as it is now: each question that reads one of them is refused. */
export async function shutTables(tx: OrgTx, row: store.ConnectionRow, tables: readonly store.TableRow[], asking: Pick<Asking, 'userId' | 'manages' | 'readers'>): Promise<Set<string>> {
  if (row.rowRules.by === 'everyone') return new Set()
  const who = await whoAsks(tx, row, asking)
  return new Set(tables.filter((table) => accessTo(row.rowRules, table, who).sees === 'none').map(({ schema, name }) => `${schema}.${name}`))
}
/**
 * Which of these tables a program leaves alone when it wants to look there by itself, beside what somebody asked: at each of them the question would be refused, and stand in the record and in the audit log as
 * if this person had asked for it.
 */
export async function notForThem(tx: OrgTx, row: store.ConnectionRow, tables: readonly store.TableRow[], asking: Pick<Asking, 'userId' | 'manages' | 'isForOthers' | 'readers' | 'workspaceId' | 'sessionId' | 'chatId'>, at: Date): Promise<Set<store.TableRow>> {
  const shut = new Set(tables.filter(({ state }) => state === 'look_at_view' || state === 'lost_rule'))
  if (row.rowRules.by === 'everyone') return shut
  const who = await whoAsks(tx, row, asking)
  const hasNoAccount = row.rowRules.by === 'own_account' && (who.own === null || who.own.isEnded)
  for (const table of tables) {
    const access = accessTo(row.rowRules, table, who)
    if (access.sees === 'none' || (access.sees === 'own' && hasNoAccount)) shut.add(table)
    // who reads the chat may see less of it than of what was asked
    else if (!shut.has(table) && accessTo(row.rowRules, table, NOBODY).sees !== 'all' && await othersSeeLess(tx, { theirs: [{ table, access }], row }, asking, at)) shut.add(table)
  }
  return shut
}

/** What counts for the rows of whoever asks, as it is now. */
async function whoAsks(tx: OrgTx, row: store.ConnectionRow, { userId, manages, isForOthers, rowsOf, readers }: Pick<Asking, 'userId' | 'manages' | 'isForOthers' | 'rowsOf' | 'readers'>): Promise<Who> {
  if (row.rowRules.by === 'everyone') return { ...NOBODY, own: null }
  if (isForOthers) return { ...NOBODY, own: null }
  if (readers) {
    const facts = await factsOf(tx, readers)
    const managers = new Set(await peopleWho(tx, 'data.manage'))
    return { ...NOBODY, own: null, readers: readers.map((id) => ({ facts: facts.get(id) ?? NOTHING_KNOWN, manages: managers.has(id) })) }
  }
  const person = rowsOf ?? userId
  const standing = await standingIn(tx, person)
  return {
    facts: (await factsOf(tx, [person])).get(person) ?? NOTHING_KNOWN, manages: (rowsOf !== undefined || manages) && standing !== null && memberAllows(standing, 'data.manage'),
    // nobody goes there with the account of somebody else
    own: row.rowRules.by === 'own_account' && rowsOf === undefined ? await ownAccountOf(tx, row.id, userId) : null,
  }
}

/** Nobody else can read the answer, or each person gets the same rows: then nothing has to be looked up for it. */
const isOfOne = ({ theirs }: Pick<Read, 'theirs'>, { workspaceId }: Pick<Asking, 'workspaceId'>): boolean => workspaceId === null || theirs.length === 0
/** Whoever reads the chat reads the answer. Null: nobody else does, or each of them may see as much. */
async function othersSeeLess(tx: OrgTx, read: Pick<Read, 'theirs' | 'row'>, asking: Pick<Asking, 'workspaceId' | 'sessionId' | 'chatId' | 'userId'>, at: Date): Promise<NoAnswer | null> {
  const { theirs, row } = read
  const { workspaceId, sessionId, chatId, userId } = asking
  if (workspaceId === null || isOfOne(read, asking)) return null
  const others = await othersWhoRead(tx, { workspaceId, chatId: chatId ?? sessionId, userId, at })
  if (others?.length === 0) return null
  const facts = others === null ? new Map<string, never>() : await factsOf(tx, others)
  const less = theirs.find(({ table, access }) => others === null || others.some((id) => !seesAsMuch(access, accessTo(row.rowRules, table, { facts: facts.get(id) ?? NOTHING_KNOWN, manages: false }))))
  return less ? new NoAnswer('refused', 'rows_others_read', `Each person sees only their own rows of "${less.table.schema}.${less.table.name}", and others who may see fewer of them read this chat too. Ask it in a workspace where you are alone.`) : null
}

const placeFor = (env: DataEnv, orgId: string, { row, own }: Read, turn: Turn): Turned => ({ ...(own ? openWithOwn(env, orgId, row, own) : openPlace(env, orgId, row)), turn })

// ── its turn at the source (ACR-9) ───────────────────────────────────────────

/** So long a question waits for its turn: with its own time on top the request of a page ends before it is cut off (`answerSeconds`). */
const TURN_MS = 45_000
/** A part of a question over several sources has more: the whole has minutes. Not one of a program, which comes again later and holds up others of its kind. */
const TURN_OF_PART_MS = 120_000
const turnMs = ({ across, isProgram }: Pick<Asking, 'across' | 'isProgram'>): number => (across && !isProgram ? TURN_OF_PART_MS : TURN_MS)
const noTurn = (error: NoTurn): NoAnswer => { const { state, reason, message } = whyNoTurn(error); return new NoAnswer(state, reason, message) }
/** What a question without an answer says about its source. `isOwn`: with the account of one person. */
const howItWas = (no: NoAnswer, isOwn: boolean): HowItWas => (isNoWay(no, isOwn) ? 'away' : no.state === 'stopped' || no.reason === 'connection_lost' ? null : 'there')

/**
 * A digest of statements as they would go to the database now, with what is hidden in them now. Null: one of them may not be asked any more. As long as it is the same,
 * numbers that were kept from them hold nothing that may not be seen today by this person: whose rows they are stands in the statement, or the person beside it.
 */
export async function rulesOf(tx: OrgTx, row: store.ConnectionRow, statements: readonly string[], asking: Pick<Asking, 'userId' | 'manages'>): Promise<string | null> {
  if (row.cataloguePlace === null) return null
  const who = await whoAsks(tx, row, asking)
  const hash = createHash('sha256')
  try {
    for (const statement of statements) {
      const looked = look(row, await store.tablesIn(tx, row.id, statement), who)
      const { sql, tables } = await checkStatement(statement, looked.shows)
      hash.update(`\0${sql}`)
      const isUnsaid = tables.some(({ path, rows }) => { const access = looked.access.get(path)!; return access.sees === 'own' && !rows?.column })
      if (isUnsaid) hash.update(`\0person ${asking.userId}`)
    }
  } catch (error) {
    if (error instanceof StatementRefused) return null
    throw error
  }
  return hash.digest('hex')
}

/**
 * ACR-3: a digest of what these statements give somebody now: whose rows, over which account, and with whom they read the answer. As long as it is the same, rows that they gave a moment ago may
 * still be theirs. Null: one of them would not be asked any more.
 */
export async function givenNow(tx: OrgTx, row: store.ConnectionRow, statements: readonly string[], asking: Pick<Asking, 'userId' | 'manages' | 'workspaceId' | 'sessionId' | 'chatId' | 'isForOthers' | 'readers'>, at: Date): Promise<string | null> {
  const who = await whoAsks(tx, row, asking)
  const hash = createHash('sha256')
  try {
    for (const statement of statements) {
      const read = await readStatement(row, await store.tablesIn(tx, row.id, statement), { statement }, who)
      if (await othersSeeLess(tx, read, asking, at)) return null
      hash.update(JSON.stringify([read.sql, read.own?.id ?? null, read.person, read.theirs.map(({ table, access }) => [table.schema, table.name, access])]))
    }
  } catch (error) {
    if (error instanceof NoAnswer) return null
    throw error
  }
  return hash.digest('hex')
}

/** Why the answer to one of these cannot go to others than whoever asks, such as a channel. Null: each of its tables has the same rows for everybody. */
export async function whyNotForOthers(tx: OrgTx, row: store.ConnectionRow, statements: readonly string[]): Promise<string | null> {
  if (row.rowRules.by === 'everyone' || row.cataloguePlace === null) return null
  for (const statement of statements) {
    const looked = look(row, await store.tablesIn(tx, row.id, statement), NOBODY)
    try {
      await checkStatement(statement, looked.shows)
    } catch (error) {
      if (!(error instanceof StatementRefused)) throw error
      const no = whyNoRows(looked, error.table)
      if (no) return no.message
    }
  }
  return null
}

const load = async (env: DataEnv, tx: OrgTx, asking: Pick<Asking, 'connectionId' | 'userId' | 'manages' | 'statement' | 'isForOthers' | 'rowsOf' | 'readers'>) => {
  const { connectionId, userId, manages, statement, readers } = asking
  const row = await store.connectionFor(tx, connectionId, { userId, manages, readers })
  if (!row || !isThere(env, tx.orgId, row)) throw new ApiError('not_found')
  return { row, tables: await store.tablesIn(tx, connectionId, statement), who: await whoAsks(tx, row, asking) }
}

/** ACR-8: one for each question to a system whose calls are counted, over the estimate, the question and each new try of them. */
const counted = ({ calls }: store.ConnectionRow): Taken | undefined => (calls ? { calls: 0, needs: null } : undefined)
const ofCalls = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'call' : 'calls'}`
/** The calls of a day are for all who ask the connection: what the company lets others call belongs to its other programs too. `needs` null: nothing is known yet but that there is at least one. */
function overCalls(row: store.ConnectionRow, needs: number | null, used: number): NoAnswer | null {
  const { calls } = row
  if (!calls || (used < calls.day && used + (needs ?? 0) <= calls.day)) return null
  return new NoAnswer('over_limit', 'day', `${needs === null ? 'This question' : `This question needs ${ofCalls(needs)}. It`} does not fit into what this connection may call in a day: ${ofCalls(calls.day)}, of which ${used.toLocaleString('en-US')} are used by all who ask it. It was not asked. The next day begins at midnight (UTC). Whoever looks after the connection can raise the limit under Settings, Databases.`)
}

async function stated(env: DataEnv, orgId: string, read: Read, signal: AbortSignal, taken: Taken | undefined, turn: Turn): Promise<number | null> {
  const within = AbortSignal.timeout(ESTIMATE_MS + WAKE_MS)
  try {
    return await env.sessions.estimate(placeFor(env, orgId, read, turn), read.sql, read.paths, AbortSignal.any([signal, within]), { person: read.person?.id, taken })
  } catch (error) {
    if (!signal.aborted && within.aborted) throw new NoAnswer('failed', 'time', 'The database did not say in time how much this question would read.')
    throw error
  }
}

/** How a number of bytes is said to whoever asks. Of a table of which they see only some rows the exact one says something about the others. */
type Said = (bytes: number) => number
/** Whether it fits into the limits of a question. The day is looked at where the question is written down. */
function overQuestion({ system, limits }: store.ConnectionRow, bytes: number | null, said: Said): NoAnswer | null {
  // it gives its records by the page, and how many of them a question may have is said by its calls
  if (bytes === null && isDataApp(system)) return null
  if (bytes === null) return limits.asksWithoutEstimate ? null : new NoAnswer('over_limit', 'no_estimate', 'The database does not say how much this question would read, and this connection asks only questions of which it is known. It was not asked. Whoever looks after it can allow it under Settings, Databases.')
  return bytes > limits.bytes ? new NoAnswer('over_limit', 'bytes', `This question would read ${bytesInWords(said(bytes))}, and the limit of the connection for one question is ${bytesInWords(limits.bytes)}. It was not asked. Ask for fewer days or fewer columns.`, bytes) : null
}
function overDay({ limits }: store.ConnectionRow, before: number, bytes: number | null, said: Said): NoAnswer | null {
  return before + (bytes ?? 0) > limits.personDayBytes || before >= limits.personDayBytes
    ? new NoAnswer('over_limit', 'day', `${bytes === null ? 'This question' : `This question would read ${bytesInWords(said(bytes))}. It`} does not fit into what one person may read here in a day: ${bytesInWords(limits.personDayBytes)}, of which ${bytesInWords(said(before))} are used. It was not asked. The next day begins at midnight UTC.`, bytes)
    : null
}

/** The account can change something, so nobody asks with it any more, and the check says what it is. */
async function closeForWriting(env: DataEnv, orgId: string, row: store.ConnectionRow): Promise<void> {
  env.sessions.forget(orgId, row.id)
  await env.db.withOrg(orgId, async (tx) => {
    await store.lockConnection(tx, row.id)
    const now = await store.connectionById(tx, row.id)
    if (now?.placeVersion !== row.placeVersion || now.provenAt === null) return
    await store.provenNoMore(tx, row.id, row.placeVersion)
    await beginCheck(env, tx, row.id)
  }, { name: 'data.not_proven' })
}

/** What a question found out about the connection: it got through, it did not, or a table or a column that was there is not there. */
type Found = 'there' | 'away' | 'changed'
/** After so long that is a reason to look anew: when the last look said the same, when it said the other, and when it says nothing about it. */
const LOOK_ANEW_MS = { same: 60_000, other: 5_000, changed: 10_000 }
/**
 * CMP-3: the database did not answer, or refused the account, or it answers again. The check says it to everybody within a minute, and not only with the next one that is due. One
 * that runs, or has just said it, is enough, however many ask. CMP-8: the same when a table or a column is not there that was there when the database was read last.
 */
export async function lookAnew(env: Pick<DataEnv, 'db' | 'queue' | 'now'>, orgId: string, { id, placeVersion }: Pick<store.ConnectionRow, 'id' | 'placeVersion'>, found: Found): Promise<void> {
  await env.db.withOrg(orgId, async (tx) => {
    await store.lockConnection(tx, id)
    const now = await store.connectionById(tx, id)
    const at = env.now()
    if (!now || now.placeVersion !== placeVersion || now.isPaused || (now.checkUntil !== null && now.checkUntil.getTime() > at)) return
    if (now.proof !== null && at - Date.parse(now.proof.at) < LOOK_ANEW_MS[found === 'changed' ? found : isGood(now.proof) === (found === 'there') ? 'same' : 'other']) return
    await beginCheck(env, tx, id)
  }, { name: 'data.look_anew' })
}
/** `isOwn`: with the account of one person. That it is refused says nothing about the connection. */
const isNoWay = ({ reason }: NoAnswer, isOwn: boolean): boolean => reason === 'not_reachable' || (reason === 'sign_in' && !isOwn)

/** So long a question waits until the database was read again. A warehouse with many tables can take longer. */
const READ_WAIT_MS = 20_000
/**
 * CMP-8: the database refused a name that it had when it was read last, or the account lost a right, of which it says no name. It is read again, and the question waits for that and says itself what is gone: whoever looks after the connection, and the
 * entries of the company map that rest on it, know it from then on. Null: it is as it was, so the mistake is in the statement.
 */
async function whyGone(env: DataEnv, orgId: string, { row, statement, used, own }: Pick<Read, 'row' | 'statement' | 'used' | 'own'>, no: NoAnswer, signal: AbortSignal): Promise<{ no: NoAnswer; isSure: boolean } | null> {
  if (own !== null || used.length === 0 || no.state !== 'failed' || !(no.reason === 'no_right' || ((no.reason === 'no_table' || no.reason === 'no_column') && wasThere(no.message, used)))) return null
  try {
    await lookAnew(env, orgId, row, 'changed')
    for (const until = performance.now() + READ_WAIT_MS; performance.now() < until && !signal.aborted; await Bun.sleep(250)) {
      const now = await env.db.withOrg(orgId, async (tx) => ((await store.connectionById(tx, row.id))?.checkId === null ? store.allTables(tx, row.id) : null), { name: 'data.why_gone' })
      if (now === null) continue
      const gone = whatChanged(row.system, statement, used, now)
      return gone === null ? null : { no: new NoAnswer('failed', no.reason, gone, no.statedBytes), isSure: true }
    }
  } catch (error) {
    // the database of the platform is away for a moment: the question ends with what is known
    if (!isDbUnavailable(error)) throw error
  }
  return { no: new NoAnswer('failed', no.reason, `${no.message} Perhaps the database has changed since it was read last. It is read again now.`, no.statedBytes), isSure: false }
}

/** Whoever looks after the connection sees the exact numbers. */
const saidTo = ({ rowRules }: store.ConnectionRow, manages: boolean): Said => (manages || rowRules.by === 'everyone' ? (bytes) => bytes : inSteps)

type ToEstimate = Pick<Asking, 'orgId' | 'connectionId' | 'userId' | 'manages' | 'statement' | 'workspaceId' | 'sessionId' | 'chatId' | 'isForOthers' | 'isProgram' | 'across'>
/** What a question would read, and whether it would be asked. Nothing is read and nothing is written down. */
export const estimate = async (env: DataEnv, asking: ToEstimate, signal: AbortSignal): Promise<DataEstimate> => (await lookAhead(env, asking, signal)).estimate

export interface LookedAhead {
  estimate: DataEstimate
  /** Why it would not be asked. Null: it would. */
  no: Pick<store.QuestionRow, 'state' | 'message'> & { reason: DataReason } | null
  /** As exact as the database says it, for the sum of several. It is for nobody who asks. */
  bytes: number | null
}
/**
 * The same for one of several questions that belong together (ACR-3): `bytes` the others read there, and it is asked `times` times. A system whose calls are counted is not called for that: each
 * look would take one of them, and what it needs is looked at when its turn comes.
 */
export async function lookAhead(env: DataEnv, asking: ToEstimate, signal: AbortSignal, together?: { bytes: number; times: number }): Promise<LookedAhead> {
  const { orgId, userId } = asking
  const { row, tables, who, today } = await env.db.withOrg(orgId, async (tx) => ({ ...(await load(env, tx, asking)), today: (await store.readToday(tx, [asking.connectionId], userId, new Date(env.now()))).get(asking.connectionId)?.bytes ?? 0 }), { name: 'data.estimate' })
  let read: Read | null = null
  const inWords = saidTo(row, asking.manages)
  const taken = counted(row)
  const at = new Date(env.now())
  let turn: Turn | null = null
  let how: HowItWas = null
  const said = (error: NoAnswer | null, exact: number | null): LookedAhead => {
    const bytes = exact === null ? null : inWords(exact)
    const estimate: DataEstimate = { calls: taken?.needs == null ? null : inWords(taken.needs), reason: error?.reason ?? null, message: error?.message.slice(0, 2_000) ?? null, statedBytes: bytes, usd: usdOf({ ...row.price, perHour: null }, bytes, null), tables: read?.names.slice(0, 200) ?? [] }
    return { estimate, no: error && { state: error.state, reason: error.reason, message: error.message }, bytes: exact }
  }
  try {
    const found = read = await readStatement(row, tables, asking, who)
    const others = isOfOne(found, asking) ? null : await env.db.withOrg(orgId, (tx) => othersSeeLess(tx, found, asking, new Date(env.now())), { name: 'data.estimate_readers' })
    if (others) return said(others, null)
    const noCalls = overCalls(row, null, store.callsOn(row, at))
    if (noCalls || (taken && together)) return said(noCalls, null)
    turn = await env.turns.take({ orgId, connectionId: row.id, id: Bun.randomUUIDv7(), userId, isProgram: asking.isProgram ?? false, limitMs: longestOf(row), across: asking.across, waitMs: turnMs(asking) }, signal)
    const bytes = await stated(env, orgId, read, signal, taken, turn)
    how = 'there'
    const all = together && bytes !== null ? bytes * together.times : bytes
    return said(overQuestion(row, bytes, inWords) ?? overDay(row, today + (together?.bytes ?? 0), all, inWords) ?? overCalls(row, taken?.needs ?? null, store.callsOn(row, at)), all)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof NoTurn) return said(noTurn(error), null)
    if (error instanceof MayWrite && !read?.own) await closeForWriting(env, orgId, row)
    const no = failed(error, null, row.limits.bytes, read?.own != null)
    // the database is read anew for it, which needs a place
    turn?.give(howItWas(no, read?.own != null))
    if (isNoWay(no, read?.own != null)) await lookAnew(env, orgId, row, 'away')
    return said((read && (await whyGone(env, orgId, read, no, signal))?.no) ?? no, no.statedBytes)
  } finally {
    turn?.give(how)
    // to count the records of a system is a call too
    if (taken?.calls) await env.db.withOrg(orgId, (tx) => store.countCalls(tx, row.id, { at, calls: taken.calls }), { name: 'data.estimate_calls' })
  }
}

/** One entry for each question, in the transaction that ends it, without its statement, and one in the numbers of whoever runs the platform. */
export function tellAsked({ audit, metrics }: Pick<DataEnv, 'audit' | 'metrics'>, tx: OrgTx, question: store.QuestionRow, system: DataSystem | null) {
  const { id, connectionId, connectionName, person, state, reason, workspace, rows, readBytes, statedBytes } = question
  countAsked(metrics, system, question)
  return audit.record({
    action: 'data.asked', orgId: tx.orgId, actor: person.id === null ? { type: 'system', id: null } : { type: 'user', id: person.id }, target: { type: 'data_connection', id: connectionId },
    outcome: state === 'ok' ? 'success' : state === 'refused' || state === 'over_limit' ? 'denied' : 'failure',
    details: { connection: connectionName, question: id, state, reason, workspace: workspace?.id ?? null, rows, bytes: readBytes ?? statedBytes },
  }, tx)
}

/** As our database can keep it: a model can write a zero sign, or half of a letter. */
export const kept = (text: string): string => text.toWellFormed().replaceAll('\0', '\ufffd')

export async function ask(env: DataEnv, given: Asking, signal: AbortSignal): Promise<Asked> {
  const asking: Asking = { ...given, title: kept(given.title), statement: kept(given.statement) }
  const { orgId, userId, questionId } = asking
  const begin = await env.db.withOrg(orgId, async (tx) => ({ ...(await load(env, tx, asking)), before: await store.questionById(tx, questionId) }), { name: 'data.ask' })
  let { row, tables, who } = begin
  // the same one once more, after a line that broke: it is asked once, and its rows were given or are lost
  if (begin.before) {
    if (begin.before.person.id !== userId || begin.before.connectionId !== asking.connectionId) throw new ApiError('conflict', 'Another question has this id.')
    return { question: begin.before, answer: null }
  }
  const inWords = saidTo(row, asking.manages && asking.readers === undefined)
  let read: Read | null = null
  const isOwn = (): boolean => read?.own != null
  /** Whose rows they are, and who reads them, are what they were when it was asked. */
  const isStillTheirs = async (tx: OrgTx, { theirs, own }: Read): Promise<boolean> => {
    if (theirs.length === 0) return true
    const now = await whoAsks(tx, row, asking)
    return now.own?.id === (own?.id ?? now.own?.id) && theirs.every(({ table, access }) => Bun.deepEquals(access, accessTo(row.rowRules, table, now))) && (await othersSeeLess(tx, read!, asking, new Date(env.now()))) === null
  }
  const taken = counted(row)
  const maySee = async (tx: OrgTx): Promise<boolean> => isThere(env, orgId, row) && (await store.mayStillAsk(tx, row, userId)) && (asking.readers === undefined || (await store.isOpenNow(tx, row.id, { userId, manages: false, readers: asking.readers }))) && (asking.isHere === undefined || (await asking.isHere(tx))) && (read === null || (await isStillTheirs(tx, read)))
  const at = new Date(env.now())
  const entry = (more: Pick<store.NewQuestion, 'state' | 'tables' | 'statedBytes'> & Partial<store.NewQuestion>): store.NewQuestion => ({
    across: asking.across ?? null, isProgram: asking.isProgram ?? false, ownRows: (read?.theirs.length ?? 0) > 0, id: questionId, connectionId: row.id, connectionName: row.name, userId, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, title: asking.title, statement: asking.recorded ?? asking.statement, calls: taken?.calls ?? null, at, ...more,
  })
  /** It stands in the record as one that runs: from when it waits for its turn, or from when the source gets it. */
  let isInRecord = false
  /** One that stands there has to end there: it waits while the database of the platform is away for a moment. */
  const inRecord = <T>(work: () => Promise<T>): Promise<T> => (isInRecord ? insist(work) : work())
  /** The line broke right when its first entry was written, so nobody knows whether it stands there. */
  let isPerhapsThere = false
  const entering = (work: () => Promise<Asked | 'full' | null>): Promise<Asked | 'full' | null> => (isInRecord ? insist(work, taken !== undefined) : work()).catch((error: unknown) => {
    if (!isDbUnavailable(error) || !error.maybeDone) throw error
    // left as one that runs it would take a place of this person, and nobody would end it
    if (isInRecord) return notAsked(new NoAnswer('failed', 'database', 'The question was not asked, because the line to our own database broke at that moment. Ask again.'), read?.names)
    isPerhapsThere = true
    return insist(work)
  })
  /** What a try before this one has written, without hearing it: this question by its moment, and not another one that was sent with the same id. */
  const writtenBefore = async (tx: OrgTx): Promise<store.QuestionRow | null> => {
    const there = isPerhapsThere && !isInRecord ? await store.questionById(tx, questionId) : null
    return there !== null && there.at.getTime() === at.getTime() ? there : null
  }
  const entered = async (tx: OrgTx, no: NoAnswer, names: readonly string[]): Promise<Asked> => {
    const isNew = isInRecord
      ? (await store.questionGoesOn(tx, questionId, { tables: names, statedBytes: no.statedBytes, calls: taken?.calls ?? null })) && (await store.endQuestion(tx, questionId, { state: no.state, reason: no.reason, message: no.message, rows: null, readBytes: null, usd: null, calls: taken?.calls ?? null, ms: null }))
      : await store.insertQuestion(tx, entry({ state: no.state, reason: no.reason, message: no.message, tables: names, statedBytes: no.statedBytes }))
    const question = (await store.questionById(tx, questionId))!
    if (taken) await store.countCalls(tx, row.id, { at, calls: taken.calls })
    if (isNew) await tellAsked(env, tx, question, row.system)
    return { question, answer: null }
  }
  const notAsked = (no: NoAnswer, names: readonly string[] = []): Promise<Asked> => inRecord(() => env.db.withOrg(orgId, (tx) => entered(tx, no, names), { name: 'data.not_asked' }))

  const stop = new AbortController()
  let seen: ReturnType<typeof setInterval> | undefined
  /** From here on it says that somebody waits for it, and looks whether they may still have its rows. */
  const goesOn = () => {
    seen ??= setInterval(() => {
      env.db.withOrg(orgId, async (tx) => (await store.questionIsWaitedFor(tx, questionId, new Date(env.now()))) && maySee(tx), { name: 'data.waited_for' })
        .then((goesOn) => { if (!goesOn) stop.abort() })
        // the database of the platform is away for a moment: the question goes on
        .catch(() => undefined)
    }, env.seenEveryMs)
  }
  /** The first two steps, and who reads it. Null: it may be asked. */
  const mayBeAsked = async (): Promise<{ no: NoAnswer; names: readonly string[] } | null> => {
    try {
      read = await readStatement(row, tables, asking, who)
    } catch (error) {
      if (error instanceof NoAnswer) return { no: error, names: [] }
      throw error
    }
    const found = read
    const others = isOfOne(found, asking) ? null : await inRecord(() => env.db.withOrg(orgId, (tx) => othersSeeLess(tx, found, asking, at), { name: 'data.readers' }))
    const no = others ?? overCalls(row, null, store.callsOn(row, at))
    return no && { no, names: found.names }
  }
  const placeUntil = performance.now() + (asking.waitsForPlaceMs ?? 0)
  /** As it is at each look: one of a program that is gone counts for half a minute, and who waits must not wait for it longer than that. */
  const readNow = (tx: OrgTx) => store.readToday(tx, [row.id], userId, new Date(env.now()))
  const place = placeOf(row.id, userId)
  const ofThisPerson = (reserve: () => Promise<Asked | 'full' | null>): Promise<Asked | null> => untilPlace(place, reserve)
  const tooMany = (bytes: number | null): NoAnswer => new NoAnswer('refused', 'too_many_at_once', `${PERSON_AT_ONCE} of your questions to this connection are still running. Wait for one of them.`, bytes)
  let turn: Turn | null = null
  try {
    const before = await mayBeAsked()
    if (before) return await notAsked(before.no, before.names)
    if (env.turns.isOn(orgId)) {
      // it stands in the record while it waits, so that whoever looks sees it there, and one of a program that was stopped is found
      const other = await ofThisPerson(() => entering(() => env.db.withOrg(orgId, async (tx): Promise<Asked | 'full' | null> => {
        await store.lockDay(tx, row.id, userId)
        const there = await writtenBefore(tx)
        if (there) return there.state === 'running' ? null : { question: there, answer: null }
        const today = (await readNow(tx)).get(row.id) ?? { bytes: 0, running: 0 }
        const isFull = today.running >= PERSON_AT_ONCE
        if (isFull && performance.now() < placeUntil && !signal.aborted) return 'full'
        const no = overDay(row, today.bytes, null, inWords) ?? (isFull ? tooMany(null) : null)
        if (no) return entered(tx, no, read!.names)
        if (await store.insertQuestion(tx, entry({ state: 'running', tables: read!.names, statedBytes: null }))) return null
        // whoever asked the same one at the same moment goes on with it
        return { question: (await store.questionById(tx, questionId))!, answer: null }
      }, { name: 'data.waits' })))
      if (other) return other
      isInRecord = true
      goesOn()
      const no = await hasItsTurn()
      if (no) return { ...(await notAsked(no.no, no.names)), hadNoTurn: turn === null }
    }
    return await asked(turn ?? freeTurn(AT_ONCE))
  } finally {
    clearInterval(seen)
    // whatever became of it, somebody else can have its place
    ;(turn as Turn | null)?.give(null)
    placeIsFree(place)
  }

  /** Waits for its turn. Null: it has it. */
  async function hasItsTurn(): Promise<{ no: NoAnswer; names: readonly string[] } | null> {
    const names = read!.names
    try {
      turn = await env.turns.take({
        orgId, connectionId: row.id, id: questionId, userId, isProgram: asking.isProgram ?? false, limitMs: longestOf(row), across: asking.across, waitMs: turnMs(asking),
      }, AbortSignal.any([signal, stop.signal]))
    } catch (error) {
      if (signal.aborted) return { no: new NoAnswer('stopped', 'stopped', 'The question was stopped before it was asked.'), names }
      if (stop.signal.aborted) return { no: new NoAnswer('stopped', 'stopped', CHANGED), names }
      if (error instanceof NoTurn) return { no: noTurn(error), names }
      await notAsked(new NoAnswer('failed', 'database', 'The question could not be asked, because of a mistake here.'), names)
      throw error
    }
    if (!turn.hasWaited) return null
    // while it waited somebody can have taken the right away, hidden a column or lowered a limit
    const now = await insist(() => env.db.withOrg(orgId, (tx) => load(env, tx, asking), { name: 'data.after_waiting' })).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === 'not_found') return null
      throw error
    })
    if (now === null) return { no: new NoAnswer('stopped', 'stopped', CHANGED), names }
    ;({ row, tables, who } = now)
    return (await mayBeAsked()) ?? (asking.isHere && !(await insist(() => env.db.withOrg(orgId, asking.isHere!, { name: 'data.still_here' }))) ? { no: new NoAnswer('stopped', 'stopped', CHANGED), names } : null)
  }

  /** The source is asked: first how much it would read, and then for the rows. */
  async function asked(turn: Turn): Promise<Asked> {
    const own = read!
    const { names, notes, sql, isInLists, person } = own
    let bytes: number | null
    try {
      // what its catalogue holds is little, and no database says how much of that it would read
      bytes = asking.ofCatalogue ? null : await stated(env, orgId, own, AbortSignal.any([signal, stop.signal]), taken, turn)
    } catch (error) {
      if (signal.aborted) return notAsked(new NoAnswer('stopped', 'stopped', 'The question was stopped before it was asked.'), names)
      if (stop.signal.aborted) return notAsked(new NoAnswer('stopped', 'stopped', CHANGED), names)
      if (error instanceof MayWrite && !isOwn()) await closeForWriting(env, orgId, row)
      const no = failed(error, null, row.limits.bytes, isOwn())
      turn.give(howItWas(no, isOwn()))
      if (isNoWay(no, isOwn())) await lookAnew(env, orgId, row, 'away')
      const gone = await whyGone(env, orgId, own, no, signal)
      return { ...(await notAsked(gone?.no ?? no, names)), hasChanged: gone?.isSure ?? false }
    }
    const over = asking.ofCatalogue ? null : overQuestion(row, bytes, inWords)
    if (over) return notAsked(over, names)
    const hidden = asking.ofCatalogue ? nothingHidden() : await hiddenFrom(env, orgId, own, turn, AbortSignal.any([signal, stop.signal]))
    if (hidden.refused !== null) return notAsked(new NoAnswer('refused', 'hidden_column', hidden.refused), names)

    // what it takes of the calls of the day until it is known how many it took. One that says nothing can take all that a question may
    const reserved = taken ? Math.max(taken.calls, taken.needs ?? row.calls!.question) : 0
    const other = await ofThisPerson(() => entering(() => env.db.withOrg(orgId, async (tx): Promise<Asked | 'full' | null> => {
      await store.lockDay(tx, row.id, userId)
      const there = await writtenBefore(tx)
      if (there) return there.state === 'running' ? null : { question: there, answer: null }
      const today = (await readNow(tx)).get(row.id) ?? { bytes: 0, running: 0 }
      const isFull = !isInRecord && today.running >= PERSON_AT_ONCE
      if (isFull && performance.now() < placeUntil && !signal.aborted) return 'full'
      const no = overDay(row, today.bytes, bytes, inWords) ?? (isFull ? tooMany(bytes) : null)
      if (no) return entered(tx, no, names)
      if (taken && !(await store.takeCalls(tx, row.id, { at, calls: reserved }))) return entered(tx, overCalls(row, reserved, await store.callsToday(tx, row.id, at)) ?? new NoAnswer('over_limit', 'day', 'This connection has no calls left today. It was not asked.'), names)
      const more = { tables: names, statedBytes: bytes, ...(taken && { calls: reserved }) }
      if (isInRecord ? await store.questionGoesOn(tx, questionId, { ...more, calls: taken ? reserved : null }) : await store.insertQuestion(tx, entry({ state: 'running', ...more }))) return null
      // whoever asked the same one at the same moment goes on with it, or it was ended meanwhile
      if (taken) await store.countCalls(tx, row.id, { at, calls: taken.calls - reserved })
      return { question: (await store.questionById(tx, questionId))!, answer: null }
      // calls that were taken perhaps are not taken a second time
    }, { name: 'data.reserve' })))
    if (other) return other
    isInRecord = true
    goesOn()

    const begun = performance.now()
    let answer: RawAnswer | null = null
    let no: NoAnswer | null = null
    let gone: Awaited<ReturnType<typeof whyGone>> = null
    let ms = 0
    try {
      answer = await env.sessions.read(placeFor(env, orgId, own, turn), { sql, rows: asking.lines ?? row.limits.rows, isInLists, questionId, taken, person: person && { id: person.id, hasRowRules: true, everyTable: person.tables } }, AbortSignal.any([signal, stop.signal]))
      turn.give('there')
      const after = saidAfter(answer.hides, names)
      hidden.notes.push(...after.notes)
      if (after.refused !== null) no = new NoAnswer('refused', 'hidden_column', after.refused, bytes)
    } catch (error) {
      if (signal.aborted) no = new NoAnswer('stopped', 'stopped', 'The question was stopped.', bytes)
      else if (stop.signal.aborted) no = new NoAnswer('stopped', 'stopped', CHANGED, bytes)
      else {
        if (error instanceof MayWrite && !isOwn()) await closeForWriting(env, orgId, row)
        no = await Promise.resolve(error).then((it) => failed(it, bytes, row.limits.bytes, isOwn())).catch(async (unknown: unknown) => {
          await ended(new NoAnswer('failed', 'database', 'The question could not be asked, because of a mistake here.', bytes), null)
          throw unknown
        })
        ms = Math.round(performance.now() - begun)
        turn.give(howItWas(no, isOwn()))
        gone = await whyGone(env, orgId, own, no, signal)
        no = gone?.no ?? no
      }
    } finally {
      clearInterval(seen)
      ms ||= Math.round(performance.now() - begun)
    }
    const asked = { ...(await ended(no, answer)), ...(turn.isOfAll && { places: turn.ofPerson }) }
    if (no ? isNoWay(no, isOwn()) : row.proof !== null && !isGood(row.proof)) await lookAnew(env, orgId, row, no ? 'away' : 'there')
    return gone?.isSure ? { ...asked, hasChanged: true } : asked

    async function ended(why: NoAnswer | null, given: RawAnswer | null): Promise<Asked> {
      return insist(() => env.db.withOrg(orgId, async (tx) => {
        // somebody took the right away, hid a column or paused the connection while it ran
        const isGiven = given !== null && (await maySee(tx))
        const no = why ?? (isGiven ? null : new NoAnswer('stopped', 'stopped', CHANGED, bytes))
        const readBytes = given?.used?.readBytes ?? null
        const took = given?.used?.ms ?? ms
        const isWritten = await store.endQuestion(tx, questionId, { state: no?.state ?? 'ok', reason: no?.reason ?? null, message: no?.message ?? null, rows: no ? null : given!.rows.length, readBytes, usd: usdOf(row.price, readBytes ?? bytes, took), calls: taken?.calls ?? null, ms: took })
        const question = await store.questionById(tx, questionId)
        if (!question) throw new ApiError('not_found')
        if (isWritten && taken) await store.countCalls(tx, row.id, { at, calls: taken.calls - reserved })
        if (isWritten) await tellAsked(env, tx, question, row.system)
        // written by the try before this one, whose line broke before it was heard: only an answer that is here ends as `ok`
        return no || question.state !== 'ok' ? { question, answer: null } : { question, answer: rowsIn(given!, [...notes, ...hidden.notes]), part: partOf(own), ...(given!.behindSeconds !== null && given!.behindSeconds !== 0 && { behind: given!.behindSeconds }) }
      }, { name: 'data.ended' }))
    }
  }
}

const HIDES_WITHIN_MS = 15_000
const nothingHidden = (): SaidOfHidden => ({ refused: null, notes: [] })
/** What the database hides from the account in the tables that are read. When it cannot be asked for that, the question goes on: what is wrong there shows at the question itself, or it is slow for a moment. */
async function hiddenFrom(env: DataEnv, orgId: string, read: Read, turn: Turn, signal: AbortSignal): Promise<SaidOfHidden> {
  const { row, paths, person } = read
  const { system } = row
  if (paths.length === 0 || isDataApp(system) || saysItAfter(system)) return nothingHidden()
  try {
    const there = !saysItAtOnce(system) ? read.used.map(({ hides }) => hides ?? NOTHING_HIDDEN) : await env.sessions.hides(placeFor(env, orgId, read, turn), paths, AbortSignal.any([signal, AbortSignal.timeout(HIDES_WITHIN_MS)]))
    const isSaid = (path: readonly string[]): boolean => read.own !== null || (person?.tables.some((table) => table.join('.') === path.join('.')) ?? false)
    return await saidOfHidden(system, read.statement, paths.map((path, at) => ({ path, there: there[at]!, isSaid: isSaid(path) })))
  } catch (error) {
    if (!signal.aborted) env.log.warn('What a database hides could not be asked', { event: 'data_hides_unknown', connection_id: row.id, system, code: error instanceof SqlFailure ? error.code : 'unknown' })
    return nothingHidden()
  }
}

const partOf = ({ theirs }: Read): RowsPart[] => theirs.flatMap(({ table, access }) => {
  if (access.sees !== 'own') return []
  const column = access.rows?.column ?? null
  return [{ table: `${table.schema}.${table.name}`, column: column?.name ?? null, values: column?.values ?? null }]
})

/** What a warehouse has read is paid for, so its answer waits while the database of the platform is away. After that the question is lost (jobs.ts). `isOnce`: not when it was done perhaps. */
async function insist<T>(work: () => Promise<T>, isOnce = false): Promise<T> {
  const until = performance.now() + AWAY_MS
  for (let wait = 250; ; wait = Math.min(wait * 2, 2_000)) {
    try {
      return await work()
    } catch (error) {
      if (!isDbUnavailable(error) || (isOnce && error.maybeDone) || performance.now() + wait > until) throw error
      await Bun.sleep(wait)
    }
  }
}

function rowsIn({ columns, rows, more, notes = [], behindSeconds }: RawAnswer, before: readonly string[]): DataRows {
  const behind = behindSeconds === null || behindSeconds === 0 ? [] : [behindSeconds === 'unknown' ? 'This database is a copy, which can be a little behind.' : `This database is a copy, which is up to ${durationInWords(behindSeconds, 'en-US')} behind.`]
  return { columns: columns.map(({ name, kind }) => ({ name: name.slice(0, 1_000), kind: typeof kind === 'string' ? kind : `list of ${kind.list}` })), rows, isCut: more, notes: [...before, ...notes, ...behind].slice(0, 50).map((note) => note.slice(0, 1_000)) }
}
