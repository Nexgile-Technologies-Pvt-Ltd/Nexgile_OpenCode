/** What all databases have in common for a read. Each system has a file with its `Session`, and stands in `systems.ts`. */
import type { Asked } from '@nexgile/agent-ontology/from-sql'
import type { WrittenPipeline } from '@nexgile/agent-ontology/questions'
import type { Socket } from 'node:net'
import type { ReadUse, RowsInto } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import type { Allowed } from './stated.ts'
import type { ColumnKind } from './values.ts'

/** One comparison of a column. */
export type Condition =
  | { column: string; is: 'equals' | 'not_equals' | 'less' | 'at_most' | 'more' | 'at_least' | 'begins_with'; value: Scalar }
  | { column: string; is: 'one_of'; values: Scalar[] }
  | { column: string; is: 'is_empty' | 'is_not_empty' }
export type Scalar = string | number | boolean

/** A condition leaves out the rows with nothing in this column. So an order by it has no such rows to put at the end, and an index of the table has the same order. */
export const isAlwaysThere = (where: readonly Condition[], name: string): boolean => where.some(({ column, is }) => column === name && is !== 'not_equals' && is !== 'is_empty')

/** What a read asks for, with every value beside the text and never in it. */
export type Question =
  | {
      kind: 'table'
      table: string[]
      columns: Array<readonly [field: string, column: string]>
      where: Condition[]
      order: Array<{ column: string; down: boolean }>
      /** It may go through a whole table, where the system asks for a yes to that. */
      wholeTable?: boolean
    }
  | {
      kind: 'query'
      parts: ReadonlyArray<string | { parameter: string }>
      values: ReadonlyMap<string, Scalar | Scalar[] | null>
      /** A program has read it with a parser of this SQL and has written it anew, so nobody looks at its words here once more (WIS-4). Such an answer can have two columns with one name. */
      isRead?: true
      /** Each table of it stands in a list that the database works out first. Then no index helps to find the partner of a row, and looking through the whole list for each row can take hours. */
      isInLists?: true
    }

/** A question of a model to a database of documents. A program of ours has made it of steps that only read (`writePipeline` of `agent-ontology`). */
export type PipelineQuestion = Pick<WrittenPipeline, 'collection' | 'stages' | 'first' | 'others' | 'names' | 'counted'>
export interface PipelineRequest extends Pick<ReadRequest, 'limit' | 'label' | 'timeoutMs' | 'into'> {
  question: PipelineQuestion
  /** So many bytes of documents may be looked at. */
  mostBytes: number
}

/** Who asks. A system that can keep a word beside each question shows it in its own list, and so on the bill of the company. */
export interface ReadLabel {
  area: string
  /** The agent, or null when a step of a workflow asks by itself. */
  agent: string | null
  /** Null: no run asks. Somebody looks at what the database is like, or tries a read. */
  run: string | null
}

export interface Reader {
  id: string
  hasRowRules: boolean
  /** Each of these tables has to have a rule of its own that holds for the account. Without them it is enough that one of those that are read has. */
  everyTable?: readonly TablePath[]
}

/**
 * What one question has taken of a system whose calls are counted, such as one that is no database (apps/). Whoever asks makes one for each question and gives it to the estimate and to
 * the read, so the limit for the calls of a question holds over both, and over each new try of them.
 */
export interface Taken {
  calls: number
  /** What it will take in all, as its estimate says. Null: nobody has said it yet. */
  needs: number | null
}

export interface ReadRequest {
  question: Question
  /** Only for a query: its rows go on as they come, and the answer holds none of them. Without it, all rows stand in the answer. */
  into?: RowsInto
  /** What was taken for this question before, and what is added to it. Without it each read is a question of its own. */
  taken?: Taken | undefined
  /** The most rows of the answer. */
  limit: number
  /** For a question that a model asks: what the database may read for it, by its own word before it runs. A warehouse has a limit of its own for every read. */
  allowed?: Allowed
  label?: ReadLabel
  /** The person in whose name it is read, for the rules of the database about rows. */
  person: Reader | null
  /** The database ends the read after this time. */
  timeoutMs: number
  /** Whoever asks waits so long all in all, for a warehouse that has to wake up first. */
  withinMs?: number
}

export interface Column {
  name: string
  kind: ColumnKind
  /** The form in which the database compares a text of this column. Two texts with the same one are one value for it. Without it each letter counts. */
  compared?: (text: string) => string
}

export interface RawAnswer {
  columns: Column[]
  /** Each value as the text that the database writes. */
  rows: Array<Array<string | null>>
  /** What each value is, from a system whose rows are documents: there the same field can hold a number in one and a text in the next. */
  kinds?: ColumnKind[][]
  /** What a reader has to know about this answer, in the words of the system. */
  notes?: string[]
  /** Of a system that says it after each question: whether rules left rows out, and whether something else stood in the place of a value (a mask). Undefined: it does not say. */
  hides?: { rows: boolean; values: boolean }
  /** There were more rows than the limit. */
  more: boolean
  /** With `more`: the first row behind them, where the system gave it. By it one knows whether the last place is shared. */
  next?: Array<string | null>
  /** What the question took over there, from a system that says it. */
  used?: ReadUse
  /** How far a copy is behind, in seconds. `unknown`: it is behind and cannot tell how far. Null: the database does not say that it is a copy. */
  behindSeconds: number | 'unknown' | null
}

/** What a session needs of whoever opens it. */
export interface Around {
  /** The way of the Runtime to the outside, with the proxy and the certificates of the company. */
  fetch: Fetch
  now(): Date
  /** What the sessions of one connection share, such as a token. It is gone when the settings or the secret change. */
  kept: Map<string, unknown>
  /** Whose connection it is. */
  area: string
  /** Of a system that takes so many calls in a day for the whole company: each call is counted before it leaves, and rejects with a `SqlFailure` when none is left for us. */
  day?: { begin(): Promise<void>; said(headers: Headers): void }
  /**
   * An open line to a machine, for a database that is not asked over HTTPS. Without it, this program goes there by itself. Whoever serves many companies looks at the
   * address first, or goes through the relay of the company. Rejects with an error that has the code of the network (`ECONNREFUSED`), or with a `SqlFailure`.
   */
  connect?(place: { host: string; port: number }, signal: AbortSignal): Promise<Socket>
  /**
   * The access of a person who signed in on a page of a system that is no database: it is asked with that, and not in the name of the program. `refused`: the one that the
   * system did not take, so another one is needed.
   */
  access?(refused: string | null): Promise<string>
}

/** A table by its whole name, with the database in front where the system has one. */
export type TablePath = readonly string[]

/** One connection to a database. It does one read at a time. */
export interface Session {
  /** Rejects with a `SqlFailure`. When `signal` ends it, the database ends the read too. */
  read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer>
  /** The same for a question of a model to a database of documents, which has no language that all of them know. Absent: it takes only reads with a table and conditions. */
  askDocuments?(request: PipelineRequest, signal: AbortSignal): Promise<RawAnswer>
  /** What the account may do, and what the database is. `isThorough`: for the test of a connection, which may take its time. */
  inspect(signal: AbortSignal, isThorough?: boolean): Promise<AccountReport>
  /** The name with which the account signs in there, for the person whose account it is. Null: the system does not say it. */
  whoAmI?(signal: AbortSignal): Promise<string | null>
  /**
   * One query of the catalogue, for the readers of `@nexgile/agent-ontology/from-sql`, whose errors it throws: the watch asks with it what
   * the tables are like now. It reads no row of a table.
   */
  catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs?: number): Promise<Array<Record<string, unknown>>>
  /**
   * So many bytes a query would read, as the system says it before it runs. Nothing is read for it. Null: the system does not say it for this one.
   * Rejects with a `SqlFailure`, also when something is wrong with the query. `tables`: those that it reads. `person`: in whose name, because a rule about rows can ask for it already then.
   */
  estimate?(question: Extract<Question, { kind: 'query' }>, tables: readonly TablePath[], signal: AbortSignal, person?: string, taken?: Taken): Promise<number | null>
  /** For the same readers, of a system that says at addresses of its own what is in it. */
  service?: { place(): { database: string; schema: string | null }; ask(asked: Asked, signal: AbortSignal): Promise<unknown> }
  /** The columns that a question gives, as the database says it, without reading a row. Rejects with a `SqlFailure`. */
  describe(question: Question, signal: AbortSignal): Promise<Column[]>
  /**
   * For the test of a connection alone: tries to make a table with this name in the database, outside of a transaction that may only read. True
   * when the database let it. Then the table is taken away again.
   */
  tryToWrite(table: string, signal: AbortSignal): Promise<boolean>
  /**
   * Runs one statement that changes something: for `connection:prove` alone, whose user gives a second login that may make a schema for the check (RDY-4,
   * docs/agents/check-a-connection.md). The Runtime never calls it, which `scripts/__tests__/agent-gateway.test.ts` holds. For a database of documents it
   * is one command as JSON.
   */
  change(statement: string, signal: AbortSignal): Promise<void>
  /** Ends the connection at once, also in the middle of a read. */
  destroy(): void
  /** False when the connection cannot be used for another read. */
  readonly usable: boolean
  /** After a read that was stopped: whether the server has ended it, once it said so. False: it did not, so the read goes on there until its time is over. Absent: the system does not say it. */
  readonly isOver?: Promise<boolean> | null
}

export interface AccountReport {
  /** For example `PostgreSQL 16.4`. */
  version: string
  /** Why the account must not be used, or null. */
  refusal: string | null
  /** Something that the account can change, in a few words such as `INSERT on shop.orders`, or null. */
  canChange: string | null
  /** The system does not say what the account may change, so null in `canChange` proves nothing. A line of `warnings` says why. */
  isUnproven?: true
  /** What an administrator should know: more rights than needed, no encryption. */
  warnings: string[]
}

/** More than this is no answer for an agent, and would fill the memory of the program. */
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024
/** The longest time that a database works on one read. */
export const MAX_READ_MS = 5_000
/** The same for a part of a question over several sources, which gives rows and not only lines for a person. Such a question has to get them from each source in one go. */
export const MAX_PART_MS = 20_000
/** 100,000 rows of the check are written in one statement. */
export const MAX_CHANGE_MS = 120_000
