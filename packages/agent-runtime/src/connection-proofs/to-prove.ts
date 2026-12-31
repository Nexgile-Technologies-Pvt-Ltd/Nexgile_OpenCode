/** What a check of a database, an index, a model or a service that looks at texts needs to know of it (RDY-4). The program knows it: its part fills it in. */
import type { ProofGate } from '../gateway/index.ts'
import type { Proof, ProofKind, ProofPlan } from '../proof/index.ts'

/** The kinds that a page can check. */
export type { ProofKind }

/** What somebody allows a check, beside reading. */
export interface GivenToProof {
  /** It makes something of its own there, and takes it away again. */
  makes: boolean
  /** It asks what costs more than a short question. */
  costs: boolean
  /** Of a database: the schema with the tables of the check, which an administrator of the database has made. */
  schema: string | null
}

export interface ToProve {
  /** Such as `postgresql`, and `PostgreSQL`. */
  system: string
  title: string
  /** A digest of its settings. With others by now, nothing goes out any more. */
  of: string
  /** The connection that a stop can hold. Null: a service of the settings file has none. */
  connection: string | null
  /** Where it is, as somebody types it before a check makes something there. */
  place: string
  /** It can make something of its own there. */
  canMake: boolean
  /** The connection is marked as one for tests. */
  forTests: boolean
  /** Some of its questions cost more than others. */
  hasDear: boolean
  /** Of a database: what an administrator of it runs, so that the check has tables, and what takes them away. Null: it is another kind, or a database whose tables no statement makes. */
  script: { schema: string; make: string[]; drop: string[]; /** Nobody knows what the database calls the account, so a name stands there that somebody replaces. */ isReaderKnown: boolean } | null
  /** Each question goes through the gate first. */
  plan(given: GivenToProof, parts: { gate: ProofGate } & Pick<Proof, 'makes' | 'isGone'>): ProofPlan | Promise<ProofPlan>
}

/** The name of a schema that a check may be given. It is written into statements, so nothing else can stand in it. */
export const SCHEMA_NAME = /^[a-z][a-z0-9_]{0,40}$/
