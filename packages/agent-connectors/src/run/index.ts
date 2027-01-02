/**
 * What HTTP alone cannot say: a file that is made first and filled afterwards, a number that has to be looked up, a question in a language of
 * the system. A description names such a function in `code` or `prepare`, and it lies in `./<system>.ts`. Whoever calls it gives it a way to ask
 * the system: the function never sees the secret of the account, and cannot ask anybody else.
 *
 * A change that takes several requests can stop between any two of them. With `repeat: key` the same function runs again with the same key, so it
 * has to do the work once all the same. It writes down what it needs for that (`writeDown`) before the request that nobody may do twice, and finds
 * it again in `known`. (docs/agents/ready-connections.md)
 */
import type { Json, JsonObject } from '../json.ts'
import type { AppRequest, RunName } from '../schema/index.ts'
import { type KindName, type RecordKind, wholeKind } from './fields.ts'
import * as algolia from './algolia.ts'
import * as apollo from './apollo.ts'
import * as arxiv from './arxiv.ts'
import * as asana from './asana.ts'
import * as box from './box.ts'
import * as calendly from './calendly.ts'
import * as clickup from './clickup.ts'
import * as confluence from './confluence.ts'
import * as contentful from './contentful.ts'
import * as discord from './discord.ts'
import * as docusign from './docusign.ts'
import * as dropbox from './dropbox.ts'
import * as dynamics from './dynamics.ts'
import * as freshdesk from './freshdesk.ts'
import * as github from './github.ts'
import * as googleMaps from './google-maps.ts'
import * as google from './google-workspace.ts'
import * as hackerNews from './hacker-news.ts'
import * as hubspot from './hubspot.ts'
import * as intercom from './intercom.ts'
import * as jira from './jira.ts'
import * as linear from './linear.ts'
import * as linkedin from './linkedin.ts'
import * as microsoft from './microsoft-365.ts'
import * as n8n from './n8n.ts'
import * as notion from './notion.ts'
import * as salesforce from './salesforce.ts'
import * as sap from './sap.ts'
import * as shopify from './shopify.ts'
import type { AppAnswered } from './answered.ts'
import type { AppCameBack } from './came-back.ts'
import type { AppAppointments } from './appointments.ts'
import type { AppShows, ShownBefore } from './shown.ts'
import * as slack from './slack.ts'
import * as stripe from './stripe.ts'
import * as successfactors from './successfactors.ts'
import * as telegram from './telegram.ts'
import * as todoist from './todoist.ts'
import * as trello from './trello.ts'
import * as workday from './workday.ts'
import * as zendesk from './zendesk.ts'
import * as x from './x.ts'
import * as youtube from './youtube.ts'
import * as instagram from './instagram.ts'
import * as instantly from './instantly.ts'

export { fieldNameOf } from '../names.ts'
export { signsOf } from './x.ts'
export type { Answered, AnsweredParts, AnsweredThere, AppAnswered, WrittenByUs, WrittenThere } from './answered.ts'
export { type AppCameBack, CAME_BACK_WHYS, type CameBack, type CameBackParts, type CameBackThere, type CameBackWhy } from './came-back.ts'
export type { AppAppointments, Appointment, AppointmentParts, AppointmentTimes, CalendarThen, TimeSpan } from './appointments.ts'
export * from './fields.ts'

export { BadInput, ChangedThere, InUse, KeptClosed, NotAllowed, NotDone, NotInAnswer, NotReady, NotYet, StillAtWork, TookLonger } from '../calls/fill.ts'
export { isNotThere } from './common.ts'
export { inParts, wholeOf } from './files.ts'
export { type AppShows, MOST_SHOWN, type Show, type ShownBefore, type ShownPart, type ShowParts } from './shown.ts'

/** A file of the case that the input names. */
export interface AppFile {
  name: string
  /** By its content: `application/pdf`. */
  type: string
  size: number
  /** SHA-256, as hexadecimal digits. */
  digest: string
  /** Where the system gets it by itself for some minutes. Only for the fields that the action has in "fetches", and only while it is done: whoever has this address has the file. */
  link?: string
  /** Its bytes, one part after the other. It can be read again from the beginning. */
  read(): AsyncIterable<Uint8Array>
  /** Its sum by the older way that some systems ask for: 20 bytes. It is read part by part for it, because nothing here can add up a file without having it whole. */
  sha1(): Promise<Uint8Array>
}

/** A file that a system gave. `null`: it did not say it. */
export interface FileThere {
  name: string | null
  /** Null: the system does not say it. Its name tells it then. */
  type: string | null
  /** Empty when the case has taken it already (`goesOn`). */
  bytes: Uint8Array
  /** How much came. Left out: as much as is in `bytes`. */
  size?: number
  /** The case has taken it part by part, under this number. `keep` gives it its place. */
  taken?: string
}

/** What a function can say about one request beside the request itself. */
export interface AskHow {
  /** A whole address in place of `at` and `path`: the system has given it, such as the one for the bytes of a file. It lies at one of its own addresses. */
  link?: string
  /** Goes out as it is, in place of a body: a part of a file, a message. A file of the case is read while it leaves, so it never lies in the memory as a whole. */
  bytes?: { data: Uint8Array | AppFile | ReadonlyArray<Uint8Array | AppFile>; type: string }
  /** Only while the record still has this version (`If-Match`). It is one that the function has read itself: the one of the agent is `${run.version}`. */
  ifVersion?: string
  /** Statuses that are an answer here and no failure, such as 409 for "that is there already". */
  takes?: readonly number[]
  /** Beside `takes`: only with one of these codes, for a system that says every no with one status. Any other code is the failure that it is. */
  only?: readonly string[]
  /** The answer is a file, of at most so many bytes. */
  asFile?: number
  /**
   * With `asFile`: the function hands the file on with `keep` as it came, and looks at none of its bytes. A large one goes to the case part by part then, and never lies in the
   * memory. Its name and its type. `said`: what the headers of the answer say. Without a type, it is that one.
   */
  goesOn?(said: Pick<FileThere, 'name' | 'type'> & Pick<AskedAnswer, 'headerOf'>): { name: string; type?: string | null }
  /** The answer is XML. An element that comes more than once is a list, an attribute has "_" before its name, and every value is a text. */
  asXml?: true
  /**
   * The system takes one such request in so many milliseconds, whoever asks, such as Teams for the messages of one channel. `of`: what it counts. All calls of the connection keep
   * this distance to each other, also those that run at the same time.
   */
  spaced?: { of: string; ms: number }
  /** Doing it twice is as doing it once, so it goes again by itself when no answer comes. A question always does. */
  mayRepeat?: true
  /**
   * Nobody sees anything of it, such as a draft: when this or what follows goes wrong, nothing was changed. It goes once, because two drafts are one too
   * many. `mayRepeat` beside it for what leaves nothing behind.
   */
  prepares?: true
  /** The system takes money for the answer, and would take it again. So a GET goes once too, and when no answer comes, nobody knows. Not for a read. */
  costs?: true
  /** So many milliseconds the answer is waited for, and then the request ends with `TookLonger`: for a system that can answer when the whole work is over, and where another question tells sooner how far it is. */
  within?: number
  /** For a system that does many parts with one request and says inside what became of each, whatever the status is: whether this answer has changed anything at all. */
  hasDone?(answer: Json | undefined): boolean
}

export interface AskedAnswer {
  status: number
  /** Undefined: there was nothing in it. */
  value: Json | undefined
  /** The header `ETag`. */
  version: string | null
  /** A header of the answer, such as `location`. */
  headerOf(name: string): string | null
  /** With `asFile`. */
  file: FileThere | null
}

export interface FunctionParts {
  /** The input of the action, with the signs of the system in place of our words (`codes`). */
  input: JsonObject
  run: Partial<Record<RunName, string | null>>
  /** What the connection says about this company's installation, by the names in `settings` of the description. A secret is never there. */
  settings: Readonly<Record<string, string>>
  /** For a system whose search is behind: soon after a call, "not found" does not say that it is not there. */
  now(): Date
  /** So many entries are enough, for an action that gives a list. One more says that there are more. */
  limit: number
  /** One request, written as in a description. `${input.…}` is the input of the action, or `values` when they are given. */
  ask(request: AppRequest, values?: JsonObject, how?: AskHow): Promise<AskedAnswer>
  /** The fields of the company that the package wants back, by our names for them. It gets no others. */
  own: readonly string[]
  /** Which fields a kind of record has here, as this account sees them. It is kept for a day. `names`: asked again when one of them is not there. */
  fields(kind: string, names?: readonly string[]): Promise<RecordKind>
  /** A program without a person has signed in: it has no calendar and no files of its own, so nothing is asked in its name where a system wants to know whose. */
  isProgram: boolean
  /** The time zone of the area, for a time that an agent reads. Left out, or null: nobody knows it. */
  zone?(): Promise<string | null>
  /** The number of the account of the connection, as `account` of the description reads it. It is kept for an hour. */
  me(): Promise<string>
  /** The file behind a number that stands in the input. */
  file(id: Json | undefined): AppFile
  /** Keeps a file with the case. What it gives stands in the place of the file in the answer, in a field with `format: file`. */
  keep(file: FileThere): string
  /** What whoever reads the answer has to know: "The account may not see the field …". Never a value. */
  note(words: string): void
  /** For a function in `event.renew`, and for no other: where the system has to send its events, and the secret that each of them has to bring. */
  told?: { address: string; secret: string }
  /** For a start with `remembers`: what the look before has kept with `remember`. Null: this is the first look, which tells nothing. */
  remembered?: JsonObject | null
  /** For an action with `shows`: what the person has said yes to, or would have seen when nobody was asked. Exactly this is done. */
  agreed?: ShownBefore
  /** Somebody has seen `agreed` and has said yes to it. Without it, nobody was asked. */
  isAgreed?: true
  /** A model wrote text of the input that is longer than a line. An email says so (`DISCLOSURE`). */
  aiWords?: true
  /** For an action with `below`: what the company wants to have below each of its emails, in the language of this one. The function writes it there (`texts/below.ts`). */
  below?: string
  /** What this action has written down with the same key before. Null: nothing. */
  known: JsonObject | null
  /**
   * For a change: stays until the action has its end. A later one takes the place of the one before. `before`: it holds what stood there before the
   * change, because nobody could say it afterwards. `paid`: it holds what the system has taken money for, and would take it for once more. Then it
   * may be longer.
   */
  writeDown(value: JsonObject, holds?: 'before' | 'paid'): Promise<void>
  /**
   * For a system that takes money for each answer: what the other changes of this connection have written down in the same run, however they ended, so
   * that nobody pays twice for the same. Comes back when none of them is at work, and holds them off until the function is over.
   */
  inRun(): Promise<JsonObject[]>
  /**
   * For a change in a system that takes no condition with it, such as a workbook: comes back when nobody else of this Runtime works on the thing with
   * this name, and holds them off until the function is over. Read after it what the change rests on. `isOfAccount`: the name means another thing in
   * another account, such as a path in "my files". People who work over there are not held by it.
   */
  turn(name: string, isOfAccount?: boolean): Promise<void>
  /** For a system that takes an order and does it later: some moments until it is asked how far it is. Never more than a few seconds in all. */
  wait(ms: number): Promise<void>
}

/**
 * Gives the answer as if one request had given it: `answer` of the description says what becomes of it. For a list, all its entries. Beside the list, it
 * can say `more: true`, and in `fields` which fields of the company there are, when it has seen that in the answer and nobody has to ask for them. A
 * start with `remembers` gives in `remember` what the next look has to know. It is kept only when every entry beside it has its run, so with `more: true`
 * it leaves out what it has not told yet. A function that looks for what a call has done can say `goesOn: true` beside a list with nothing in it: a part is there, nothing is on its
 * way, and the same call does the rest from what is written down.
 */
export type AppFunction = (parts: FunctionParts) => Promise<Json>

/**
 * Makes `${made.…}` for the request from the input. A `BadInput` says what is wrong with the input before anything is changed. It may ask, and
 * only to read.
 */
export type Prepare = (parts: PrepareParts) => JsonObject | Promise<JsonObject>
export type PrepareParts = Pick<FunctionParts, 'input' | 'run' | 'settings' | 'now' | 'zone' | 'isProgram' | 'own' | 'fields' | 'me' | 'note'> & { ask(request: AppRequest, values?: JsonObject, how?: Pick<AskHow, 'takes' | 'asFile' | 'prepares' | 'mayRepeat'>): Promise<AskedAnswer> }

/** How a system says which fields its records have in this company. */
export interface FieldReader {
  /** The kinds of records, when the description does not list them. */
  kinds?(parts: Pick<PrepareParts, 'ask' | 'settings'>): Promise<KindName[]>
  /** One kind with its fields. Null: there is no such kind, or the account may not see it. */
  of(kind: string, parts: Pick<PrepareParts, 'ask' | 'settings'>): Promise<RecordKind | null>
}

/** One of what a company has set up over there. */
export interface Choice {
  /** As the input of an action takes it. */
  value: string
  /** As people see it there. */
  title: string
  /** What tells it from another one with the same name: the project that a state belongs to. */
  about?: string
}
/** Says what there is to choose from. `within`: which one of another choice they are of, as `within` of the description says. An empty list: there is nothing. */
export type ChoiceReader = (parts: Pick<PrepareParts, 'ask' | 'settings'> & { within: Readonly<Record<string, string>> }) => Promise<Choice[]>

/**
 * Says in what a value lies, from the nearest to the farthest: a thread in its channel, and that one in its category. Whoever allows one of these
 * allows what lies in it, also what is made there later. An empty list: in nothing.
 */
export type PlaceReader = (value: string, parts: Pick<PrepareParts, 'ask' | 'settings'>) => Promise<string[]>

/** By the id of the system and the name in `code`. */
export type AppFunctions = Readonly<Record<string, Readonly<Record<string, AppFunction>>>>
/** By the id of the system and the name in `prepare`. */
export type AppPrepares = Readonly<Record<string, Readonly<Record<string, Prepare>>>>
/** By the id of the system, for those with `fields_of`. */
export type FieldReaders = Readonly<Record<string, FieldReader>>

export const FUNCTIONS: AppFunctions = { algolia: algolia.RUN, apollo: apollo.RUN, arxiv: arxiv.RUN, asana: asana.RUN, box: box.RUN, calendly: calendly.RUN, clickup: clickup.RUN, confluence: confluence.RUN, 'confluence-data-center': confluence.OWN_RUN, contentful: contentful.RUN, discord: discord.RUN, docusign: docusign.RUN, dropbox: dropbox.RUN, dynamics: dynamics.RUN, freshdesk: freshdesk.RUN, github: github.RUN, 'google-maps': googleMaps.RUN, 'google-workspace': google.RUN, 'hacker-news': hackerNews.RUN, hubspot: hubspot.RUN, intercom: intercom.RUN, jira: jira.RUN, 'jira-data-center': jira.OWN_RUN, linear: linear.RUN, linkedin: linkedin.RUN, 'microsoft-365': microsoft.RUN, n8n: n8n.RUN, notion: notion.RUN, salesforce: salesforce.RUN, 'sap-s4hana': sap.RUN, shopify: shopify.RUN, slack: slack.RUN, stripe: stripe.RUN, successfactors: successfactors.RUN, telegram: telegram.RUN, trello: trello.RUN, workday: workday.RUN, x: x.RUN, youtube: youtube.RUN, instagram: instagram.RUN, instantly: instantly.RUN, zendesk: zendesk.RUN }
export const PREPARES: AppPrepares = { calendly: calendly.PREPARE, confluence: confluence.PREPARE, 'confluence-data-center': confluence.OWN_PREPARE, discord: discord.PREPARE, dynamics: dynamics.PREPARE, freshdesk: freshdesk.PREPARE, 'google-maps': googleMaps.PREPARE, hubspot: hubspot.PREPARE, intercom: intercom.PREPARE, jira: jira.PREPARE, 'jira-data-center': jira.OWN_PREPARE, salesforce: salesforce.PREPARE, telegram: telegram.PREPARE, todoist: todoist.PREPARE, zendesk: zendesk.PREPARE }
/** By the id of the system and the name in `shows`. */
export const SHOWS: AppShows = { algolia: algolia.SHOW, apollo: apollo.SHOW, asana: asana.SHOW, confluence: confluence.SHOWS, 'confluence-data-center': confluence.OWN_SHOWS, contentful: contentful.SHOW, discord: discord.SHOWS, github: github.SHOW, hubspot: hubspot.SHOW, jira: jira.SHOWS, 'jira-data-center': jira.OWN_SHOWS, 'google-workspace': google.SHOW, linkedin: linkedin.SHOW, 'microsoft-365': microsoft.SHOW, n8n: n8n.SHOW, notion: notion.SHOWS, salesforce: salesforce.SHOW, trello: trello.SHOW, x: x.SHOW, youtube: youtube.SHOW, instagram: instagram.SHOW, instantly: instantly.SHOW }
/** By the id of the system and the name in `came_back`. */
export const CAME_BACK: AppCameBack = { docusign: docusign.CAME_BACK, dynamics: dynamics.CAME_BACK, 'google-workspace': google.CAME_BACK, hubspot: hubspot.CAME_BACK, 'microsoft-365': microsoft.CAME_BACK, salesforce: salesforce.CAME_BACK }
/** By the id of the system and the name in `answered`. */
export const ANSWERED: AppAnswered = { dynamics: dynamics.ANSWERED, freshdesk: freshdesk.ANSWERED, 'google-workspace': google.ANSWERED, hubspot: hubspot.ANSWERED, instagram: instagram.ANSWERED, instantly: instantly.ANSWERED, intercom: intercom.ANSWERED, 'microsoft-365': microsoft.ANSWERED, salesforce: salesforce.ANSWERED, zendesk: zendesk.ANSWERED }
/** By the id of the system and the name in `appointment`. */
export const APPOINTMENTS: AppAppointments = { 'google-workspace': google.APPOINTMENTS, 'microsoft-365': microsoft.APPOINTMENTS }
/** By the id of the system and the name in `choices`. */
export type ChoiceReaders = Readonly<Record<string, Readonly<Record<string, ChoiceReader>>>>

export const CHOICE_READERS: ChoiceReaders = { algolia: algolia.CHOICES, apollo: apollo.CHOICES, arxiv: arxiv.CHOICES, asana: asana.CHOICES, clickup: clickup.CHOICES, confluence: confluence.CHOICES, 'confluence-data-center': confluence.OWN_CHOICES, contentful: contentful.CHOICES, docusign: docusign.CHOICES, github: github.CHOICES, hubspot: hubspot.CHOICES, instantly: instantly.CHOICES, jira: jira.CHOICES, 'jira-data-center': jira.OWN_CHOICES, linear: linear.CHOICES, n8n: n8n.CHOICES, notion: notion.CHOICES, shopify: shopify.CHOICES, successfactors: successfactors.CHOICES, trello: trello.CHOICES, workday: workday.CHOICES }
/** By the id of the system and the name in `within` of a bound. */
export type PlaceReaders = Readonly<Record<string, Readonly<Record<string, PlaceReader>>>>
export const PLACE_READERS: PlaceReaders = { discord: discord.PLACES }
const READERS: FieldReaders = { asana: asana.FIELDS, clickup: clickup.FIELDS, dynamics: dynamics.FIELDS, freshdesk: freshdesk.FIELDS, github: github.FIELDS, hubspot: hubspot.FIELDS, intercom: intercom.FIELDS, jira: jira.FIELDS, 'jira-data-center': jira.OWN_FIELDS, 'microsoft-365': microsoft.FIELDS, notion: notion.FIELDS, salesforce: salesforce.FIELDS, trello: trello.FIELDS, workday: workday.FIELDS, zendesk: zendesk.FIELDS }
export const FIELD_READERS: FieldReaders = Object.fromEntries(Object.entries(READERS).map(([system, reader]) => [system, { ...reader, of: async (kind, parts) => wholeKind(kind, await reader.of(kind, parts)) }]))
