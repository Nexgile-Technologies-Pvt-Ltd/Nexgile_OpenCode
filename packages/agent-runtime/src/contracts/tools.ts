import type { DoneThere } from './app-starts.ts'
import type { ConnectionTest, TestAsked } from './connection-test.ts'
import type { ContentShape, PersonalFields } from './content.ts'
import type { ApprovedVersion, FoundDocument } from './documents.ts'
import type { Json, JsonObject, Time } from './json.ts'
import type { AskedDatabase } from './questions.ts'

/** What a system asks before it does the work: each question under a name of the system, and a text that only the system can read. */
export interface AskedBack {
  requests: Record<string, JsonObject>
  /** By which the connector knows each of them again when the system asks the same: in `requests`, values can be hidden meanwhile. */
  digests: Record<string, string>
  /** It goes back exactly as it came. Null: there is none. */
  state: string | null
}
/** What a piece of work has written over there itself, or may have: nobody has heard yet how it ended. */
export interface OwnWrite extends Pick<ToolCall, 'key' | 'attemptId' | 'input'> {
  at: Time
  /** What the system said about it. Null: nothing yet. */
  output: Json
}
/** Who has written to a customer since a piece of work began, beside that work itself. */
export interface AnsweredSince {
  /** The number by which a read of this system names the conversation. */
  conversation: string
  /** The operations that show the conversation, as `operation.action` of a read names them. */
  shownBy: readonly string[]
  /** The newest first. `message`: its number, as these reads give it. `by`: null when the system does not say it. `text`: how it begins. */
  answers: ReadonlyArray<{ message: string; by: string | null; at: Time; text: string }>
  /** When this piece of work has written there last. Not there: never. */
  oursAt?: Time
}
/** Why something that went out did not arrive. `no_address`: there is no such mailbox, or it is closed. `other`: the system does not say it. */
export const CAME_BACK_WHYS = ['no_address', 'full', 'too_large', 'refused', 'not_reached', 'other'] as const
export type CameBackWhy = (typeof CAME_BACK_WHYS)[number]
/** Something that an action has sent, each in the words of its own package. */
export type SentBefore = OwnWrite & Pick<ToolCall, 'operation' | 'person'>
/** Of these, one that did not arrive. */
export interface CameBackThen {
  attemptId: string
  at: Time
  /** The system still tries, so it can arrive after all. */
  isLate: boolean
  why: CameBackWhy
  /** Whom it did not reach, as far as the system says it. */
  who: string[]
  /** In the words of the other side. */
  said: string
}

export interface TimeSpan {
  from: Time
  until: Time
}
/** When an appointment would be, and when those are busy who belong to it. Only times: what somebody does then is theirs. */
export interface AppointmentTimes {
  /** A series has several: those of its first weeks. */
  dates: readonly TimeSpan[]
  /** When it is until now, of one that is moved. */
  before?: readonly TimeSpan[]
  /** The clock by which people there read a time. */
  zone: string
  /** Somebody else gets an invitation. */
  invites: boolean
  /** From when until when the calendars were looked at. */
  looked: TimeSpan
  /** `of`: an address. Null: the calendar into which it goes, when nobody has named it. `calendar`: into which it goes. The appointment itself is never among them. */
  calendars: ReadonlyArray<{ of: string | null; kind: 'calendar' | 'guest' | 'room'; busy: readonly TimeSpan[] }>
  /** In whose calendar it takes a time of which there is only one. `of`: as in `calendars`. */
  takes: ReadonlyArray<{ of: string | null; isGuest: boolean }>
}

/** The same with what people said, for the call that is sent once more. */
export interface AnsweredBack extends AskedBack {
  responses: Record<string, JsonObject>
}

/** Takes the rows of an answer piece by piece. */
export interface RowsInto {
  /** The most bytes of all the rows. */
  mostBytes: number
  /**
   * A promise when it has enough for now: whoever gives the rows waits for it before the next ones, where it can.
   *
   * - Repeat: the rows are there twice. Whoever has given some does not begin again.
   * - Restart: what it has is gone, and the question is asked anew.
   * - Cancel: it takes no more and lets go of what it has.
   */
  take(rows: Array<Array<string | null>>): Promise<void> | void
}

/** A record that a document names, as its own source has it at this moment for the person who asks. Nothing of it is kept. */
export interface NamedRecord {
  /** The id of the thing of the business map, and its title. */
  thing: string
  title: string
  /** The source in which it lies, as the package calls it. */
  connection: string
  /** As the source writes its key. Null: agents may not say it. */
  key: string | null
  name: string | null
  /** In which list its keys mean something. Two keys of two spaces are never the same. */
  space: string
  /** The keys that documents may have beside them: its own one first. */
  keys: readonly string[]
}

/** How a search in documents hears of the records that they name (docs/agents/knowledge-facts.md). Each question goes to the source with the rights of the person, over the way of every call. */
export interface RecordsOfCall {
  /** In the order of the package. */
  things: ReadonlyArray<Pick<NamedRecord, 'thing' | 'title' | 'connection' | 'space'>>
  /**
   * What somebody means with a number or a name. One that is not there and one that this person may not see are the same: nothing. `hasMore`: others fit, too.
   * `away`: the sources that could not be asked, each with the reason in words.
   *
   * - Repeat: each question asks the source anew.
   * - Restart: nothing of it is kept, and the search asks again.
   * - Cancel: the question to the source ends, and it throws.
   */
  find(said: string, within: WithinOfRecords): Promise<{ records: NamedRecord[]; hasMore: boolean; away: RecordsAway[] }>
  /**
   * The records behind keys that stand beside documents, in the same order. Null: it is not there, or this person may not see it.
   *
   * - Repeat: each question asks the source anew, so a record that is gone since is gone here.
   * - Restart: nothing of it is kept, and the search asks again.
   * - Cancel: the question to the source ends, and it throws.
   */
  seen(keys: ReadonlyArray<{ space: string; key: string }>, within: WithinOfRecords): Promise<{ records: Array<NamedRecord | null>; away: RecordsAway[] }>
}
/** `message`: in words for whoever asked. */
export interface NoRecordsHere { code: string; message: string }
/** `withinMs`: a source that takes longer is away for this question. */
export interface WithinOfRecords { signal: AbortSignal; withinMs?: number }
export interface RecordsAway { connection: string; title: string; message: string }

/** One call to a business system. Everything in it is checked by the gateway before. */
export interface ToolCall {
  areaId: string
  /** The name of a connection of the area. The connector knows its address and its secret; neither is ever in a call or in an outcome. */
  connection: string
  /** What the package says about the call: method and path, the name of a tool, a table with its columns. Its form belongs to the connector. */
  operation: JsonObject
  /** Only this comes from a model or from a step. A connector puts it into the places that `operation` names, and nowhere else. */
  input: JsonObject
  /**
   * The schema that the answer has to fit, as the package has it (`DataSchema` of `@nexgile/agent-spec/schema`): it says which text is an
   * amount or a day, and which amount the system gives as a number. Fields that it does not name are left out.
   */
  outputSchema: JsonObject | null
  /** The person with whose own access the system is called; null: with the account of the connection. */
  forPerson: string | null
  /**
   * The person for whom the run works, when `operation` names them (`${run.person.email}`). Not the one of `forPerson`: a system that is called
   * with the account of the connection can be told whose work it is too. Not there: the call does not say it.
   */
  person?: { id: string; name: string | null; email: string | null }
  /** For a write: the number of the attempt, for a system without keys to keep beside the record. Null for a read. */
  attemptId: string | null
  /** For a write: the key against repeats, when the package says how the system takes one. */
  key: string | null
  /** For a write: a model wrote text of the input that is longer than a line. An email says so in a line that programs read (docs/agents/written-by-ai.md). */
  aiWords?: true
  /** For a write that `ToolConnector.emailOf` knows: what the company wants to have below each email. The connector writes it there, and each try of the same action has the same words. */
  below?: string
  /** For a write: the version that the record must still have (`If-Match`). A system that sees another one refuses with the code `version_changed`. */
  expectVersion: string | null
  /**
   * The run that asks, and its request, for a system that takes calls over a restart of this program, such as an action worker. Every call of
   * the gateway has it. `agentId`: for a system that writes beside each question who asked it. `release`: the digest of the release of the run,
   * for a system of our own that asks a model: what the package keeps from its models is kept from that one, too.
   */
  from?: { runId: string; requestKey: string; release?: string; agentId?: string; /** How often an operator has let this step go again. */ retries?: number }
  /** What the system asked about this same work in calls before, with the answers, the first one first. */
  answers?: readonly AnsweredBack[]
  /** The answers belong to another call that is over, such as the same read a while ago. The system asks once more, and hears the same. */
  isAskedAnew?: true
  /** It goes also when the calls of a day are used up that the connection allows: it finds out whether something has happened that has left already, or a person tries one call with a button. */
  isNeeded?: true
  /**
   * The run can wait for hours and days. A system whose work goes on after `timeoutMs` answers `not_known` with `waitsFor`, and the same call gets the
   * end later. Without it, this call is the only chance. An action always waits: the ledger does it.
   */
  mayWait?: true
  /**
   * What must not leave to this system is not in `input` and `answers`: signs such as `[name 1 kfzqt]` stand in its place. The connector puts the
   * values back wherever the system says one of these signs, so that the answer is right.
   */
  hidden?: ReadonlyArray<{ sign: string; value: string }>
  /** Headers from the start of the run, for a connection whose settings take them. The connector sends those that its settings name, and no other one. */
  passOn?: Readonly<Record<string, string>>
  /**
   * The files that `ToolConnector.opens` has named for this call, by their numbers. Each belongs to the case, somebody has looked into it, and the
   * rules for the content let it leave. In `input` stand only the numbers.
   */
  files?: ReadonlyMap<string, SentFile>
  /** For a file that comes with the answer and is too large for the memory. Without it, the connector hands over its bytes as a whole. */
  takeFile?: TakeFile
  /** The largest file that the area of the call takes, in bytes. Left out: as large as in an area that has said nothing. */
  mostOfAFile?: number
  /** For a part of a question over several sources (docs/agents/questions-across.md): its rows go on as they come, and the outcome holds none of them. Not there: the outcome is the whole answer. */
  rowsInto?: RowsInto
  /** For a search whose package says which things of the business map its documents may be about (`things`). Else why nobody can be asked for them here: the documents are found all the same, and the answer says it. */
  records?: RecordsOfCall | NoRecordsHere
  /** For a write with a key, and for the look for it: what a connector needs to do the work once although it takes several requests. */
  memory?: CallMemory
  /**
   * For a write about files, and for the look for it: how the run has met the file last that the action calls so (one of `MetFile.at`). One that it has
   * read or put there counts before one that only stood in a list. Null: it has met none. It waits while the database is away.
   *
   * - Repeat: the same, unless the run has met it again.
   * - Restart: call it again.
   * - Cancel: rejects while it waits.
   */
  lastMet?(at: string): Promise<LastMet | null>
  /** For a write: what `ToolConnector.shows` has said before, and what a person has said yes to. Exactly this goes out. */
  agreed?: ShownBefore
  /** For the whole call, the repeats of a read included. When it is over, the outcome is `not_known` with the code `timeout`, or `not_sent` when nothing left. */
  timeoutMs: number
  /**
   * So long our own store has held the call up until now, because it was away or slow while a file came in or went out. This does not count as a part
   * of `timeoutMs`: it says nothing about the system.
   *
   * - Repeat: the time until then.
   * - Restart: the call is gone, and its time with it.
   * - Cancel: has nothing to end.
   */
  heldMs?(): number
  /** For so much longer the caller waits when the system was asleep and has to wake up first, such as a warehouse in the cloud. */
  wakeMs?: number
  /**
   * A check of the connection reads (RDY-4, docs/agents/check-a-connection.md), and no run stands behind it. Its questions are those of this program, so it
   * goes on with an account that may do too much, and says that. `forPerson` is an address already. Only the way of a check sets it, never a run.
   */
  isForCheck?: true
  /**
   * For a read of documents: only these may be in the answer, each in exactly this version. Every other one that the person may read is
   * named in `documents`, and nothing of its text is anywhere in the outcome. Not there: every document. A connector that reads no documents
   * does not look at it.
   */
  onlyPages?: readonly ApprovedVersion[]
}

/** Whether this can be the value of a header. One with a line break would be two headers. */
export const isHeaderValue = (text: string): boolean => /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(text)

/**
 * Why a person says yes before a change, whatever the package says: everybody can see it, it goes to many people, something is gone for good, it
 * changes who may do what, it costs money, it starts something over there that does more than the action itself, such as a workflow, or a whole team works with what it changes.
 * `strangers`: an agent would show people who do not know each other the addresses of one another. `for_good`: nobody can bring it back, so neither the settings of a connection nor a package let anybody decide it alone.
 */
export const ASK_REASONS = ['public', 'many', 'deletes', 'rights', 'costs', 'starts', 'team', 'strangers', 'for_good'] as const
export type AskReason = (typeof ASK_REASONS)[number]

/** Why somebody whom an action names gets nothing of it, and what a person reads beside its text. As in the catalogue of ready connections. */
export const LEFT_OUT_BECAUSE = ['wants_none', 'no_address', 'bounced', 'not_there', 'twice', 'not_allowed', 'closed', 'is_so_already', 'not_checked', 'in_another', 'no_marketing', 'no_consent'] as const
export const SHOWN_KINDS = ['belongs_to', 'written_down_at', 'from_template', 'with_files', 'keeps', 'takes', 'makes', 'goes_to', 'stands_in', 'seen_by', 'at', 'until', 'costs', 'left', 'into', 'lacks', 'begins', 'ends', 'runs_already', 'not_public', 'discount', 'net', 'tax', 'total', 'closed_above', 'below'] as const
/**
 * What would come of an action, for the person who says yes to it: the finished text with its values, who gets it and who is left out, what it costs. The
 * system says it, and changes nothing for that.
 */
export type ShownBefore = {
  /** In whose name everybody sees it. */
  as?: { name: string; handle?: string }
  /** One for each letter, post or record. `files`: of the case. `raw`: what goes out beside it, such as the text with its layout. The yes holds for it too.
   *  `before`: the words that stand there now, when `text` takes their place. `described`: what each picture shows, for people who cannot see it, and null
   *  where nobody has written that. */
  parts: Array<{ to?: string; title?: string; text?: string; before?: string; files?: string[]; described?: Array<string | null>; raw?: JsonObject }>
  /** To how many people it goes, or how many records it changes. */
  people?: number
  records?: number
  leftOut?: Array<{ name: string; why: (typeof LEFT_OUT_BECAUSE)[number] }>
  facts?: Array<{ kind: (typeof SHOWN_KINDS)[number]; value: string }>
  /** Of a change of rights: everybody who may open it before or after, those with a difference first. `standsFor`: who is not simply a person. Null: nothing. */
  rights?: Array<{ who: string; about?: string; standsFor?: 'everybody' | 'us' | 'group'; before: string | null; after: string | null }>
  /** Of a file: the version of now, and the one that people will see. */
  versions?: Array<{ version: string; by: string | null; at: string | null; comment: string | null; isNow?: true }>
}

/** The code of an outcome when the system asks something back before it does the work. `asks` has it, when a person can answer. */
export const ASKS_BACK = 'asks_back'
/** The code of an outcome when the system takes no more calls for now, or this one did not come to its turn. It has looked at nothing. */
export const TOO_MANY_CALLS = 'too_many_calls'
/** The code when the system takes no more calls until its next day begins, such as 100,000 calls in 24 hours for the whole company. It has looked at nothing. */
export const DAY_USED_UP = 'day_used_up'
/** The code when the thing that a read waits for is still at work over there, such as the run of a workflow. The system has answered, and there is nothing to tell yet. */
export const STILL_AT_WORK = 'still_at_work'
/** The code when somebody has the file or the record open over there at the moment, or another program is at work on it. The system lets nobody else change it as long, and nothing was changed. */
export const IN_USE = 'in_use'
/**
 * Whether the same call is to be made again later: there were too many before it, it asks for the end of something that is not over, or somebody has open what it changes.
 * The case waits then, and that is no failed attempt.
 */
export const isBusy = (code: string): boolean => code === TOO_MANY_CALLS || code === DAY_USED_UP || code === STILL_AT_WORK || code === IN_USE
/** For so long a case waits for a system that takes no more calls. Then this work has failed, and the package says what comes next. */
export const LONGEST_BUSY_MS = 3_600_000
/** A day, and a little more: many systems count the last 24 hours, and others begin a new day at some time of their own. */
export const LONGEST_DAY_MS = 26 * 3_600_000
/** Work over there can wait for a person of its own. Whoever wants to know sooner that it is not over says so with the time of the step or of the case. */
export const LONGEST_AT_WORK_MS = 7 * 24 * 3_600_000
/** Some open a file in the morning and close it in the evening, and some forget it over night. What is open longer than a day is for a person. */
export const LONGEST_IN_USE_MS = 24 * 3_600_000
/** For so long a case waits after this code. */
export const longestBusyMs = (code: string): number => (code === DAY_USED_UP ? LONGEST_DAY_MS : code === STILL_AT_WORK ? LONGEST_AT_WORK_MS : code === IN_USE ? LONGEST_IN_USE_MS : LONGEST_BUSY_MS)
const BUSY_PAUSE_MS = { first: 10_000, most: 60_000 }
const DAY_PAUSE_MS = 15 * 60_000
/** What has taken an hour takes some minutes more, and each question is a saved step. */
const LONG_WORK = { after: 60, pauseMs: 5 * 60_000 }
/**
 * The pause after a system has not taken a call `times` times in a row: at most 10 seconds, then 20, 40 and 60. `name` is the one of the call.
 * It says how much of that it waits, half of it at the least: those that were sent away together would be sent away again together.
 * When the day of the system is used up, up to a quarter of an hour. Of something that is still at work or still open after an hour, up to five minutes.
 */
export function busyPauseMs(times: number, name: string, code: string = TOO_MANY_CALLS): number {
  let hash = 2_166_136_261
  for (const sign of `${name}#${times}`) hash = Math.imul(hash ^ sign.codePointAt(0)!, 16_777_619)
  const most = code === DAY_USED_UP ? DAY_PAUSE_MS : (code === STILL_AT_WORK || code === IN_USE) && times > LONG_WORK.after ? LONG_WORK.pauseMs : Math.min(BUSY_PAUSE_MS.first * 2 ** Math.min(times - 1, 10), BUSY_PAUSE_MS.most)
  return Math.round(most * (0.5 + ((hash >>> 0) % 1_000) / 2_000))
}

/** The code of an outcome when only the way to the system answers (502, 503, 504): it is being started again, or it is away. */
export const SYSTEM_AWAY = 'system_away'
/** With one of these, nobody has answered. A system that is started again is back in a few minutes. */
export const NOBODY_ANSWERED: ReadonlySet<string> = new Set([SYSTEM_AWAY, 'not_reachable', 'connection_lost', 'no_answer'])

/** The code of an outcome while another agent still works on it (`waitsFor`). */
export const AT_WORK = 'at_work'

/**
 * What a connector has written down about a write of several requests, such as the number of a draft before it is sent. It lies beside the attempt,
 * so a call after a restart finds it.
 */
export interface CallMemory {
  /** What was written last for this attempt. Null: nothing. */
  readonly known: JsonObject | null
  /**
   * Comes back when it is kept. Rejects when it is not: then the connector sends nothing that nobody may do twice.
   *
   * - Repeat: the last one counts.
   * - Restart: what was written is in `known` of the next call.
   * - Cancel: does not concern it.
   */
  write(value: JsonObject): Promise<void>
  /**
   * For a system that takes no condition with a change: only this attempt works on the thing with this name until its turn ends. Others wait, whichever
   * run or program they belong to. `isOfAccount`: another account means another thing by the same name. Null: it was not our turn in the time of the call.
   *
   * - Repeat: the same attempt has the turn still.
   * - Restart: the same attempt goes on with it, and others wait until the time of the turn is over.
   * - Cancel: rejects while it waits.
   */
  turn?(of: { name: string; isOfAccount: boolean }, signal: AbortSignal): Promise<Turn | null>
  /**
   * What the other attempts of the same run have written down for this connection, however they ended, and the turn that holds them off meanwhile.
   * Null: it was not our turn in the time of the call.
   *
   * - Repeat: the same attempt has the turn still, and hears what is written down by now.
   * - Restart: the same attempt goes on with it, and others wait until the time of the turn is over.
   * - Cancel: rejects while it waits.
   */
  inRun?(signal: AbortSignal): Promise<{ turn: Turn; written: JsonObject[] } | null>
}

/** The time in which nobody else of the Runtime changes the same thing. */
export interface Turn {
  /**
   * False: it took so long that somebody else may have begun. Then nothing more is changed.
   *
   * - Repeat: once false, it stays false.
   * - Restart: whoever goes on asks for the turn again.
   * - Cancel: does not apply, it answers at once.
   */
  isOurs(): boolean
  /**
   * `isSettled`: nothing is on its way any more. Otherwise the others wait until the turn is over by itself.
   *
   * - Repeat: nothing more happens.
   * - Restart: a turn that nobody ended is over by itself.
   * - Cancel: is not cancelled, it is short.
   */
  end(isSettled: boolean): Promise<void>
}

/**
 * Of a file that a step has opened with a key, or has written with opened values (STP-1): only the work itself gets what is in it. `agents`: what they
 * may read of it all the same: everything, or these columns of its rows.
 */
export interface OpenedMark {
  agents: boolean | string[]
}
/** Of one whose columns only agents may read in part, they get what a step `data` takes out of it, and not the file. */
export const isHiddenFromAgents = ({ opened }: { opened?: OpenedMark | null }): boolean => opened != null && opened.agents !== true

/** A file of the case that goes to a system with a call. */
export interface SentFile {
  id: string
  name: string
  /** By its content: `application/pdf`. */
  mediaType: string
  size: number
  /** SHA-256, as hexadecimal digits. */
  digest: string
  /** Made up for a test: its bytes are the words that a test has written, whatever its name says. */
  isTold?: true
  /** A step has opened it with a key of the area, or has written it with what was opened. A system gets it, and whatever works like an agent only when agents may read it. */
  opened?: OpenedMark
  /** An address at which the system gets the bytes by itself for some minutes. Whoever has it has the file, so it goes nowhere else. Only for the files that `ToolConnector.linksTo` names. */
  link?: string
  /**
   * Its bytes, one part after the other. Rejects with `FileLost` when they are gone.
   *
   * - Repeat: the same bytes, from the beginning.
   * - Restart: call again.
   * - Cancel: ends when `signal` is aborted.
   */
  read(signal?: AbortSignal): AsyncIterable<Uint8Array>
}

/** A file that came with an answer: its bytes, or the number with which `TakeFile` has taken them. */
export type CameAlong = { name: string | null; mediaType: string | null } & ({ bytes: Uint8Array } | { taken: string })

/**
 * Takes a file while it comes, part by part, so that it never lies in the memory as a whole. What comes back goes into `files` of the outcome. `why`,
 * a sentence for people: it was not taken, because it has more than `most` bytes or because there is no room for it now. Rejects as `bytes` does.
 *
 * - Repeat: takes it once more. What no answer names goes by itself.
 * - Restart: as a repeat.
 * - Cancel: ends when `bytes` ends or rejects.
 */
export type TakeFile = (file: { name: string | null; mediaType: string | null }, bytes: AsyncIterable<Uint8Array>, most: number) => Promise<CameAlong | { why: string }>
/**
 * What stands in the place of a file in an output, until the gateway has kept the file with this place in `CameAlong[]`. A place of a file is where
 * the schema of the package says `format: file`; anywhere else, this is a text as any other one.
 */
export const placeOfFile = (at: number): string => `came-along:${at}`

/** What was said to an agent of another platform and what it said, for the record. The same `talk` and `turn` can come more than once. */
export interface Exchange {
  /** Our number of the talk, and which of our texts in it this is about: 1 is the first. */
  talk: string
  turn: number
  /** The name on the card of the other agent, and the host that was asked. */
  agent: string
  host: string
  skill: string
  /** The number of the task over there. Null: none is known. */
  task: string | null
  sent: { text: string | null; data: JsonObject | null }
  /** Null while it is at work. `state`: a word of the protocol, such as "completed". `files`: their names. */
  said: { state: string; text: string | null; data: Json[]; files: string[]; marks?: ExchangeMark[] } | null
}
/**
 * Words with which another agent may want more than it gets: `wants_secret`, a password or a key; `speaks_of_approval`, that somebody has approved
 * something. Neither does anything here, and what the run changes next waits for a person.
 */
export const EXCHANGE_MARKS = ['wants_secret', 'speaks_of_approval'] as const
export type ExchangeMark = (typeof EXCHANGE_MARKS)[number]

/** For so long a caller waits on top of its time for a system that has to wake up (`ToolCall.wakeMs`). */
export const WAKE_WITHIN_MS = 60_000

export interface ReadUse {
  /** How many bytes it would read, as the system said it before the question ran. Null: it does not say it for this one. */
  statedBytes: number | null
  /** How many it has read. Null: the system does not say it. */
  readBytes: number | null
  /** From the question to its last row. */
  ms: number
  /** So many documents were looked at, from a database that keeps documents and says it. */
  documents?: number
  /** So many calls were made for it, to a system that is no database and lets a company make only so many in a day. */
  calls?: number
}

/**
 * How something else stands in a business system than what was sent: a text ends after `by` letters, letters beyond those of English are others, an amount is rounded or `by`
 * times as large or as small, a day is `by` days or a time `by` minutes later, the day and the month have changed places, the zeros in front are gone, the last digits are others,
 * or nothing stands there. `other`: the package says that it has to be the same, and it is not.
 */
export const KEPT_HOW = ['cut', 'letters', 'rounded', 'larger', 'smaller', 'day', 'day_month', 'time', 'zeros', 'digits', 'empty', 'other'] as const
export type KeptHow = (typeof KEPT_HOW)[number]

/** A field of an action that its system keeps otherwise than it was sent. No value stands here. */
export interface KeptOtherwise {
  field: string
  how: KeptHow
  by: number | null
  /** It is about money, a day or the number of something, so a person is asked to look. */
  isForPerson: boolean
}

/** The terms of a system do not allow to keep what it answered. */
export interface LeavesRecord {
  /** The system whose terms these are, as people call it. */
  system: string
  /** Where they stand. */
  docs: string
  /** For so many hours after the end of the run the answer may stay in its record. 0: it leaves as soon as the run is over. */
  hours: number
  /** The fields of the answer, wherever they stand in it, whose values may be kept for ever, such as the number of a place. */
  stays: string[]
}

/** Where a file of the case is now, in another system. */
export interface PlacedFile {
  /** The number of the file of the case. */
  file: string
  /** Below the folder that the connection names: "Claims/2026", or "/" for that folder itself. */
  folder?: string
  /** The table and the number of the record that has it: "incident" and "INC0012". */
  table?: string
  record?: string
  /** Its name there. */
  name: string
  /** What the system calls it by, as in the answers of its reads. */
  there: string
  /** Where a person opens it there. */
  address: string | null
  /** False: it has taken the place of one with the same name, or it was there already. */
  isNew: boolean
}

/**
 * A file over there as a call has met it. So whoever takes it away later, or writes over it, can tell whether it is still that one. Nothing of its
 * content is in here.
 */
export interface MetFile {
  /** What the system calls it by, and where it stands with its name, when that is something else. An action can name it in either way. */
  at: readonly string[]
  /** What the system says of its content, such as a version, or its size and its time. Two marks that are the same mean the same content. */
  mark: string
  /** In bytes. Null: the system does not say it. */
  size: number | null
  /** SHA-256 of its bytes, when they came or went with this call. Null: it only stood in a list. */
  digest: string | null
}
/** How this run has met a file last, or a run that belongs together with it. */
export interface LastMet extends Omit<MetFile, 'at'> {
  /** The read that showed it. Null: the run has put it there itself. */
  observationId: string | null
}

/** What is known after a call. There is no fifth way: a connector that cannot tell answers `not_known`. */
export type ToolOutcome = (
  | {
      kind: 'done'
      output: Json
      /** When the system was asked. */
      at: Time
      /** The version of the record that was read or written, when the system tells one. */
      version: string | null
      /** There is more than what `output` holds: a limit cut it. */
      more: boolean
      /**
       * What the reader has to know about the answer, in plain words: "The data is a copy and 10 minutes old." An agent and the record get
       * them. The words are ours, and name a field or a thing when that helps. A model reads them as data, because anybody can give a thing its name.
       */
      notes: string[]
      /** From a read of documents: those that it has found, the best ones first. Another read has none. */
      documents?: FoundDocument[]
      /** What the read took over there, from a system where each question costs money. */
      used?: ReadUse
      /** From a read: the answer has to leave the record after the run. */
      leaves?: LeavesRecord
      /** Which fields of the answer say something about a person. */
      personal?: PersonalFields
      /** Files that belong to the answer. */
      files?: CameAlong[]
      /** From an action that put a file of the case into a folder or beside a record: where it is now. */
      placed?: PlacedFile
      /** From an action that took a file away over there: what the system called it by. */
      takenAway?: string
      /** From a call about files over there: those that it has shown, fetched or put there. */
      met?: readonly MetFile[]
      /** From an action: what it has worked on. With it a start sees that what begins a run is the answer to it. */
      things?: readonly DoneThere[]
    }
  /**
   * The system answered no, so nothing was changed. `restsOn`, with the code `version_changed`: the reads that do not hold any more, and none when what
   * the run itself has made there is another thing now.
   */
  | ({ kind: 'refused'; code: string; message: string; asks?: AskedBack; restsOn?: readonly string[] } & AboutAttempt)
  /** Proven: the call never reached the system (no address, no connection). Nothing was changed. */
  | ({ kind: 'not_sent'; code: string; message: string } & AboutAttempt)
  /**
   * The call left and no clear answer came: a timeout, a closed connection, a 502 or 504. It may have happened.
   *
   * `waitsFor`, for the code `AT_WORK`: the system has taken the work and will be done later. Then the run gets the signal
   * a signal for it, and the same call gets the end. At `waitsUntil`, the task is given up.
   *
   * `clearInMs`: so long after this the same call can say what the ones before it have done, or do it. Before that, it can only say this again.
   */
  | { kind: 'not_known'; code: string; message: string; asks?: AskedBack; waitsFor?: string; waitsUntil?: Time; clearInMs?: number }
) & {
  /** Only from an agent of another platform. */
  exchange?: Exchange
  /** Only for a question in plain language: the query that has gone to the database, also when no answer came. */
  asked?: AskedDatabase
  /** Only for a call that a schedule of the area makes by itself: what came back, for the operators. Left out: nothing did. */
  heard?: Heard
}

/** The operation of a plain call: whoever asks says what is sent, and the connection says where to. No file of a package can hold it. */
export interface PlainCall {
  /** Seconds. */
  within: number
}
/** What a service answered to a plain call. The secrets in it are hidden already. */
export interface Heard {
  status: number
  tookMs: number
  /** Null: the answer has no text. */
  begins: string | null
  /** The answer goes on behind `begins`. */
  isCut: boolean
}

/**
 * `asks`, for the code `ASKS_BACK`: a person can answer this, and then the same call is sent again with `answers`.
 *
 * `ofAttempt`: said of a write by a system that takes each `attemptId` once and gives a repeat the end of the first call. So it holds for all
 * calls of this attempt, and the ledger need not look what an earlier one did. Without it, a no to a repeat says nothing about the first call.
 */
export interface AboutAttempt {
  ofAttempt?: true
}

/** One document, for whoever reads it as a whole or wants to know whether it is still the same. */
export interface DocumentCall extends Pick<ToolCall, 'areaId' | 'connection' | 'forPerson' | 'timeoutMs' | 'from'> {
  /** `FoundDocument.page`. */
  page: string
  /** False: only its name and its version. */
  withText: boolean
}
export type DocumentOutcome =
  /** `document` is null when it is not there, or this person may not read it: nobody tells which of the two. `why` is `draft`, `not_read` or null. */
  | { kind: 'done'; at: Time; document: FoundDocument | null; notes: string[] }
  | Exclude<ToolOutcome, { kind: 'done' }>

/** What a look for the work of one attempt shows. */
export type FoundWrite =
  /** `times` above 1: the system did it more than once. The rest is as in the answer to the write. */
  | { kind: 'found'; times: number; output: Json; notes: string[]; placed?: PlacedFile; takenAway?: string; met?: readonly MetFile[]; things?: readonly DoneThere[] }
  /** The answer to the write came after nobody waited for it any more. As every answer, it still has to be shown by the check of the package. */
  | { kind: 'answered'; output: Json; notes: string[]; files?: CameAlong[]; exchange?: Exchange }
  /** The same, and the answer is a no: nothing was changed. */
  | { kind: 'refused'; code: string; message: string; asks?: AskedBack; exchange?: Exchange }
  /**
   * Not now. It may still be on its way, and somebody may have taken the number away, so this alone does not prove that nothing happened. `goesOn`: nothing
   * is on its way, a part is done and written down, and the same call does the rest: nobody has to wait for anything before it goes out again.
   */
  | { kind: 'not_found'; goesOn?: true }
  /**
   * `waitsFor`, `waitsUntil`: as in the answer to the write. `cannotTell`: the connector could show it for sure, and not now, such as while a search
   * does not know what is new, or while the system does not answer. Then a check of the package that does not show it proves nothing either.
   * `mayBeAPart`: the work has several steps, and only the connector can tell a part from the whole. Then a check of the package that shows something proves
   * nothing either, and the look is made again later.
   */
  | { kind: 'not_known'; code: string; message: string; waitsFor?: string; waitsUntil?: Time; exchange?: Exchange; cannotTell?: true; mayBeAPart?: true }

/** What has to be known of a source before somebody makes the plan of a question over several (docs/agents/questions-across.md). */
export interface PartsTaken {
  /** So many keys of another source go into one question to this one. */
  mostKeys: number
  /** Each question reads the whole table, whatever it asks for, as a warehouse does. */
  readsWhole: boolean
  /** Big and small letters are the same for it, as they are for most databases of MySQL and SQL Server. */
  anyCapitals: boolean
  /** It can choose the rows of one table by those of another one in the same question. */
  canChoose: boolean
  /** About how many rows each of these tables has, by its id. Null: it does not say it. */
  rows: ReadonlyMap<string, number | null>
}

/**
 * The way to one kind of business system: HTTP (GTW-5), MCP (GTW-6), SQL (KDL-1), SharePoint (KDL-2), ServiceNow (KDL-3), an agent of another
 * platform (OPN-3). Only the gateway calls it. It gets its secrets handed in when it is made, and hides them from every outcome.
 *
 * A failure is an outcome. Both methods reject only for a mistake of our code, such as an `operation` that this connector cannot read.
 * `connectorTests` of `../testing` holds a connector to it.
 */
export interface ToolConnector {
  /** `http`, `mcp`, `a2a`, `sql`, `sharepoint`, `servicenow`: what `connections.yaml` names. */
  readonly kind: string

  /**
   * What this connection is not told, whatever the rules of the area let through (`ToolCall.hidden`). Left out: an agent of another platform
   * is told what the area tells a model, and any other system everything that the gateway lets leave.
   */
  readonly hides?: readonly ContentShape[]

  /**
   * Reads. It must not change anything in the system.
   *
   * - Repeat: safe. The connector itself repeats a read up to three times when the failure may pass.
   * - Restart: call again.
   * - Cancel: ends with `not_known` and the code `canceled`.
   */
  read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome>

  /**
   * Changes something. The connector sends it once and never repeats it by itself, whatever the answer: that is the ledger's decision.
   *
   * - Repeat: a second call is a second change, unless `key` is set and the system knows keys: then it answers as the first time.
   * - Restart: do not call again without asking the ledger.
   * - Cancel: before it left, `not_sent` with the code `canceled`. After it, `not_known` with the code `canceled`.
   */
  write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome>

  /**
   * The test of a connection, one line for each question: for the page of an administrator and for the command `try-read`. It changes nothing; of a
   * database it asks for a change that has to be refused. Only the secret that the connection has now is tried, and when the system refuses it, the one that
   * goes on beside it.
   *
   * - Repeat: safe. A test of a database that runs already gives its answer to both.
   * - Restart: call again.
   * - Cancel: rejects.
   */
  test?(asked: TestAsked): Promise<ConnectionTest>

  /**
   * What this source is like for a part of a question over several sources. `tables`: of the business map, as the `operation` of a question has them. A connector without this method
   * answers no part. It reads what the source says about its tables, and no row.
   *
   * - Repeat: safe.
   * - Restart: call again.
   * - Cancel: ends with `not_known` and the code `canceled`.
   */
  forParts?(asked: Pick<ToolCall, 'areaId' | 'connection' | 'timeoutMs' | 'wakeMs'> & { tables: ReadonlyArray<JsonObject> }, signal?: AbortSignal): Promise<PartsTaken | Exclude<ToolOutcome, { kind: 'done' }>>

  /**
   * Whether a write changes the very record that a read gives, so that the version of this read can be its `expectVersion`. Both go through
   * the same connection. A connector without this method, or one that cannot tell, gets no version.
   *
   * It only compares the two calls and asks no system.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  isSameRecord?(read: Pick<ToolCall, 'operation' | 'input' | 'person'>, write: Pick<ToolCall, 'operation' | 'input' | 'person'>): boolean

  /**
   * Why an administrator of the area does not let this operation be used, for a connection that says what of a system is open: words for a person,
   * or null. The gateway asks before it asks anybody for an approval; a call of it is refused as well. A connector without this method has no such list.
   *
   * It only compares and asks no system. `way`: whether the package uses the operation in a read or in an action.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  notAllowed?(operation: ToolCall['operation'], way: 'read' | 'write'): string | null

  /**
   * Why a person has to say yes before this write, also when the package asks nobody. Empty: for no reason of this system, or because an administrator
   * of the area has said in the settings of the connection that nobody is asked. A connector without this method knows no such reason.
   *
   * It only looks at the call and asks no system.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  asksFirst?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): AskReason[]

  /** An administrator has written that a made-up copy of the system answers here. So nothing reaches anybody. */
  isMadeUp?: true

  /**
   * Who gets something from this write, as far as the description of the system says which fields hold that: their addresses, in small letters. Null: it does not say
   * it. It only looks at the call, as `asksFirst`.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  getsIt?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): string[] | null

  /**
   * With the reason `strangers`: the addresses that everybody reads who gets this, in small letters, and those that stand in the settings of the connection
   * and so are of the company itself. Who of them know each other, this does not know. It only looks at the call, as `asksFirst`.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  seeEachOther?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): { addresses: string[]; ours: string[] }

  /**
   * What would come of a write, for the person who says yes to it (`ShownBefore`, as the output). It is asked again when the yes is there: when it is another one
   * then, the person is asked again. Null: this action has nothing to show beside its input.
   *
   * - Repeat: only reads. The same as long as nothing has changed over there.
   * - Restart: call again.
   * - Cancel: ends the reads.
   */
  shows?(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> | null

  /** For a write that makes or moves an appointment: two customers must not stand at the door at the same time. */
  appointment?: {
    /** Whether this action takes a time in a calendar, and its system can say who is busy then. */
    isFor(operation: JsonObject): boolean
    /**
     * When it would be, and who is busy then (`AppointmentTimes`, as the output). Null as the output: it takes no time that it does not have already. `ours`: what this piece of work
     * has written there itself, and is asked for only when a guest is busy. Only for an operation of `isFor`.
     *
     * - Repeat: only reads.
     * - Restart: call again.
     * - Cancel: ends the reads.
     */
    look(call: ToolCall, asked: { ours(): Promise<readonly SentBefore[]> }, signal?: AbortSignal): Promise<ToolOutcome>
  }

  /** Whether this write gives the signs of Markdown in its text their form when its input says `marked`. Without that, "**" arrives as two stars (docs/agents/as-it-arrives.md). */
  marks?: { isFor(operation: JsonObject): boolean }

  /** For a write that answers a customer: an answer can wait a day for a yes, and meanwhile a colleague has written by hand. */
  answered?: {
    /** Whether this action answers somebody, and its system can say who else has. */
    isFor(operation: JsonObject): boolean
    /**
     * Who has written to them since (`AnsweredSince`, as the output). `ours` is no answer of somebody else, and is asked for only when something was written
     * there. Only for an operation of `isFor`.
     *
     * - Repeat: only reads.
     * - Restart: call again.
     * - Cancel: ends the reads.
     */
    since(call: ToolCall, asked: { since: Time; ours: () => Promise<readonly SentBefore[]> }, signal?: AbortSignal): Promise<ToolOutcome>
  }

  /**
   * For a write that makes an email out of a text, in a system that lets this connector write something below it (`ToolCall.below`): the text, and what stands in the fields that say who gets
   * it. `to` is empty where the system alone knows that. Null: it makes none, or nothing can stand below it. It only looks at the call and asks no system.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  emailOf?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): { text: string; to: Json[] } | null

  /** For a write that sends something to somebody: whether it arrived is known minutes or days later, and the run is over by then. */
  cameBack?: {
    /**
     * Whether its system can say later that it did not arrive. Null: it cannot. It only looks at the call and asks no system.
     * `place` stands for the place that is asked: those with the same words can be asked about in one call. `to` is what stands in the fields that say who gets it: a package can
     * have names of its own for them, which say nothing.
     */
    letterOf(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): { place: string; to: Json[] } | null
    /**
     * Which of `sent` did not arrive (`{ back: CameBackThen[] }`, as the output). All of them have the same place, and `call` is one of them. Only for one with a place.
     *
     * - Repeat: only reads, and gives the same again.
     * - Restart: call again.
     * - Cancel: ends the reads.
     */
    look(call: ToolCall, asked: { since: Time; sent: readonly SentBefore[] }, signal?: AbortSignal): Promise<ToolOutcome>
  }

  /**
   * The files of the case that a call opens, by the numbers that stand in its input. The gateway looks whether the case has them and whether they
   * may leave, before it asks anybody for an approval, and hands them over in `ToolCall.files`. For a connector without this method, the number of a file is a text.
   *
   * It only looks at the call and asks no system.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  opens?(call: Pick<ToolCall, 'areaId' | 'operation' | 'input' | 'person'>, way: 'read' | 'write'): string[]

  /**
   * Those of `opens` for which the system gets an address in place of the bytes, and fetches them by itself. They come with `SentFile.link`, or the
   * call is not made, because the area gives no links.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  linksTo?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>, way: 'read' | 'write'): string[]

  /**
   * The files of which a call says only what they are called, of which kind and how large they are, and what their digest is. They are handed over in
   * `ToolCall.files` too, and nobody can read their bytes there. One that `opens` names is not named here.
   *
   * - Repeat: the same answer.
   * - Restart: call again.
   * - Cancel: does not concern it.
   */
  tellsOf?(call: Pick<ToolCall, 'operation' | 'input' | 'person'>, way: 'read' | 'write'): string[]

  /**
   * Looks for what a write has done, by the number of the attempt (`attemptId`) that the connector left beside the record. It gets the same
   * call as `write`. Null: such a write leaves no number, so only the check of the package can tell. The same holds for a connector without
   * this method. It must not change anything in the system.
   *
   * - Repeat: safe. The connector itself repeats it up to three times when the failure may pass.
   * - Restart: call again.
   * - Cancel: ends with `not_known` and the code `canceled`.
   */
  findWrite?(call: ToolCall, signal?: AbortSignal): Promise<FoundWrite | null>

  /**
   * Whether nobody can see in this system afterwards that such a write has happened, such as the message of a bot that cannot read what it has
   * sent, or a post that somebody writes in the own name. Then the yes of the system is the whole proof, and after a lost answer a person says
   * it: the check of the package is not asked, because whatever it reads proves nothing. A connector without this method leaves something that a
   * check can see.
   *
   * - Repeat: the same answer.
   * - Restart: ask again.
   * - Cancel: does not concern it.
   */
  leavesNoTrace?(operation: ToolCall['operation'], input: JsonObject): boolean

  /**
   * For a system that comes to us, such as an action worker: null when one is there that can take this call. Else the run of `from` waits for
   * the signal `workerSignal(<what this gives>)`, which comes as soon as one is there, and asks again. A connector without this method calls
   * its system.
   *
   * - Repeat: the same request gives the same text, until its signal went out.
   * - Restart: ask again. What the run waits for stays.
   * - Cancel: does not concern it. When the run is over, the signal does not come any more.
   */
  workerFor?(need: WorkerNeed): Promise<string | null>

  /**
   * Reads one document by its number, with all of its parts. Only a connector for documents has it. It must not change anything in the system.
   *
   * - Repeat: safe. The connector itself repeats it up to three times when the failure may pass.
   * - Restart: call again.
   * - Cancel: ends with `not_known` and the code `canceled`.
   */
  document?(call: DocumentCall, signal?: AbortSignal): Promise<DocumentOutcome>
}

/** What a run wants to call, and `isBusy`: a call has just met no worker that had a place for it. */
export type WorkerNeed = Pick<ToolCall, 'areaId' | 'connection' | 'operation' | 'input' | 'outputSchema'> & { from: NonNullable<ToolCall['from']>; way: 'read' | 'write'; isBusy: boolean }
