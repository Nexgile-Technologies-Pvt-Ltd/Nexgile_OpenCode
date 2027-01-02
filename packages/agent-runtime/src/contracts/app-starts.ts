/** What a ready connection tells about things that have happened there and begin work here (CNX-3): when it is asked, and by itself. */
import type { PersonalWord } from './content.ts'
import type { JsonObject } from './json.ts'

/** Which start of which system a package waits for, and what of it. */
export interface AppStartWanted {
  /** The connection of the area. */
  connection: string
  /** The system, the start and its version, by their ids in the catalogue. */
  app: string
  start: string
  version: string
  /** What the package has chosen, such as one project. */
  chosen: JsonObject
}

/** What an action of ours has worked on in another system. */
export interface DoneThere {
  /** The same as `ThingHere.name` of an entry that is about it. It can hold the number of a customer: in the database stands only a digest. */
  name: string
  /** The action has made it. */
  isMade: boolean
}
/** What an entry is about. */
export interface ThingHere {
  name: string
  /** The entry is this thing itself. So when an action of ours has made it, the action has made the entry. */
  isItself: boolean
}

/** Something that has happened there. */
export interface AppEntry {
  /** The same each time that somebody hears of it. */
  name: string
  at: Date
  /** In the words of the catalogue: what the input of the workflow is made of. */
  output: JsonObject
  /** What of it says something about a person, by the word of the catalogue. */
  personal?: readonly PersonalWord[]
  /** With these the Runtime sees that it is the answer to the work of a run. */
  things?: readonly ThingHere[]
}

export interface AskForStart extends AppStartWanted {
  areaId: string
  since: Date
  until: Date
  /** The system has said that it stops telling what is new, so it is asked to go on with it now, and not only when the time for it comes. */
  renew?: true
  /** What the look before has kept, for a start whose system does not say when something came. */
  remembered?: JsonObject | null
}

export type AskedForStart =
  /** The oldest first. `more`: there are more in this time than anybody reads at once. `hasUntil`: the system can be asked for a shorter time. `unread`: how many nobody can read. */
  | { ok: true; system: string; entries: AppEntry[]; more: boolean; hasUntil: boolean; unread: number; /** The times of this system are cut to the minute. */ wholeMinutes?: true; /** So long this system may leave out of its answers what its event has already told. */ behindMs?: number; /** The system was asked to go on telling what is new by itself: null when it said yes, and else why not. */ toldByItself?: string | null; /** What the next look has to know, once all entries have their runs. There can be `more` at the same time: that look tells the rest. */ remember?: JsonObject }
  | { ok: false; code: string; message: string }

/** An event as it came. */
export interface SentEvent {
  /**
   * What stands in this header, in whatever case its name is written. Null: it did not come.
   *
   * - Repeat: the same.
   * - Restart: an event that was not taken is sent again by its sender.
   * - Cancel: nothing to end.
   */
  headerOf(name: string): string | null
  body: Uint8Array
  /** Ours, to which it was sent, as people see it. Some systems sign it too. */
  address: string
}

/** A start of an active release that waits for events of a connection. */
export interface WaitingStart extends AppStartWanted {
  trigger: string
}

/** Why nobody knows who sent an event. The operators hear it, and the sender does not. */
export type NotProvenEvent = 'no_events' | 'no_secret' | 'short_secret' | 'wrong_signature' | 'wrong_secret' | 'no_sender' | 'wrong_token' | 'old_time'

export type EventFound =
  /** `reason: null`: there is no such connection, and nobody has to hear about it. */
  | { kind: 'not_proven'; reason: NotProvenEvent | null }
  | { kind: 'not_json' }
  /**
   * What it means for each start that it is about. `entry: null`: it says only that something is new, so the system has to be asked now. `renew`: and it
   * stops telling it, or has stopped, if nobody asks it to go on.
   */
  | { kind: 'proven'; found: Array<{ trigger: string; entry: AppEntry | null; renew?: true }> }
  /** Whose account a connection has cannot be said now, so nobody knows whether the event is its own. */
  | { kind: 'wait' }
