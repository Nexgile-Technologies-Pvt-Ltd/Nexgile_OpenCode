/**
 * How a check gets to the system. The check itself calls nobody: whoever starts it hands in a way. The command has a connector for itself, because no
 * Runtime is there; within a Runtime, the way goes through the gateway like every other call (`Gateway.forCheck`).
 */
import type { Json, JsonObject } from '../json.ts'
import type { AppDescription } from '../schema/index.ts'

/** `refused` and `not_sent`: for sure nothing has happened. `not_known`: nobody can say it. */
export type Outcome =
  | { kind: 'done'; output: Json; files?: ReadonlyArray<{ bytes: Uint8Array }> }
  | { kind: 'refused' | 'not_sent' | 'not_known'; code: string; message: string }
/** `times` above 1: the system did it more than once. `goesOn`: a part of it may be there, and the same order goes on where the one before it ended. */
export type Seen = { kind: 'found'; times: number; output: Json } | { kind: 'not_found'; goesOn?: true } | { kind: 'not_known'; code: string }
/** Whose account it is. */
export type Account = { ok: true; name: string; id: string } | { ok: false; code: string; message: string }
/** One answer of the system, and to which request of the description. */
export interface Heard {
  /** `GET /tasks/{task}`, as the description writes it. */
  line: string
  status: number
  /** Undefined: it was empty, or a file. */
  value: unknown
}

/** One call. */
export interface Order {
  action: string
  version: string
  input: JsonObject
  /** Of a list, so many entries at most. */
  limit?: number
  /** Of a change: its number, and the key against repeats where the system takes one. */
  attemptId: string | null
  key: string | null
  /** What the system says in the middle of a change and has to be known when its answer gets lost. */
  memory: { known: JsonObject | null; write(value: JsonObject): Promise<void> } | null
  /** What `shows` has said, and stands behind the yes. */
  agreed?: Json
  /** The values that the settings would have to allow by name for exactly this call. */
  allowed: Record<string, string[]>
  /** It belongs to taking away what this check has made, so it names nothing else. */
  takesAway?: true
}
export interface StartOrder {
  start: string
  version: string
  chosen: JsonObject
  since: Date
  until: Date
  remembered: JsonObject | null
}
/** A file that the check has written. An input names it with its number. */
export interface OwnFile {
  id: string
  name: string
  mediaType: string
  data: Uint8Array
  /** Where the system gets it by itself, when it takes no bytes: a person has named the address. */
  link?: string
}

export interface Doors {
  account(): Promise<Account>
  read(order: Order): Promise<Outcome>
  write(order: Order): Promise<Outcome>
  /** What would come of a change. */
  shows(order: Order): Promise<Outcome>
  /** Looks for a change by its mark. */
  look(order: Order): Promise<Seen>
  /** `entries`: what has happened, and `remember` where the system wants to be asked with it the next time. */
  happened(order: StartOrder): Promise<Outcome>
  choices(of: string, within: Readonly<Record<string, string>>): Promise<Outcome>
  kinds(): Promise<Outcome>
  fields(kind: string): Promise<Outcome>
}
/** What the way needs from the check, and tells it. */
export interface DoorNeeds {
  /** With what the round needs to take things away again, beside the actions of the catalogue. */
  app: AppDescription
  /** The names of those that only the check has. No settings can name them, so whoever allows some actions by name has not left them out. */
  own: readonly string[]
  files: ReadonlyMap<string, OwnFile>
  hears(heard: Heard): void
  /** So long one request took. */
  took(ms: number): void
}
export type DoorsOf = (needs: DoorNeeds) => Doors
