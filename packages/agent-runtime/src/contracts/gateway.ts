import type { PapersLeft, UnfinishedText } from './approvals.ts'
import type { UnreadAddress } from './approvals.ts'
import type { SourceDocument } from './documents.ts'
import type { Json, JsonObject, Time } from './json.ts'
import type { AskedAsHelper, RunScope, ToolRef } from './scope.ts'
import type { Stop } from './stops.ts'

/** By the number of an observation: who has seen it. */
export type SeenBy = Readonly<Record<string, string>>

/** What an agent or a step of a workflow asks for. What a helper does needs the rights of everybody above it, and only an agent is one. */
export interface ActionRequest extends AskedAsHelper {
  scope: RunScope
  /**
   * Names the request within the run, for example `book/2` for the second item of an `each`. A request that is sent again after a restart
   * or after an approval has the same `requestKey` and is known by it.
   */
  requestKey: string
  /** The read or the action of the package. */
  tool: ToolRef
  input: JsonObject
  /**
   * For an action that a step asks for: its input holds text that a model wrote, and a system that can say so does (docs/agents/written-by-ai.md).
   * An agent that asks writes its input itself, and nobody has to say it.
   */
  aiWords?: true
  /**
   * For an action: when its texts were written, for words such as "tomorrow" (docs/agents/days-that-move.md). `earlier`: what comes from a step before, such as the
   * letter that an agent has written days ago: the words, in which text of the input, and since when. Left out: it is written at this moment.
   */
  written?: { at: Time; earlier?: ReadonlyArray<{ path: string; words: string; at: Time }> }
  /** For an action: telephone numbers, accounts, addresses and links in its texts that stand in nothing that the agent who wrote them was given, and "Mr" or "Ms" where it has only guessed (docs/agents/unfinished-letters.md). */
  nowhere?: readonly UnfinishedText[]
  /** For an action that a step asks for: the fields of its input in which something stands that a model has given, such as the customer whom an agent has chosen. */
  chosenByAi?: readonly string[]
  /** For an action of an agent that has not heard yet out of which papers of a scan its values are: it hears that before a person is asked. */
  hearsPapers?: true
  /** The agent that asks; null: a step of the workflow asks itself. */
  agentId: string | null
  /**
   * The id of the access key with which an agent of another kit asked (`packages/agent-runtime/src/open-door`). The record names it with
   * each event of the request. Never without `agentId`.
   */
  accessKey?: string
  /** The person in whose name and with whose rights it happens; null: the agent acts as itself, with its own account. */
  forPerson: string | null
  /** The observations that the request rests on (`Observations`). Empty for a request that rests on nothing that was read. */
  observationIds: string[]
  /**
   * Who has seen which of them, when it was not one alone: by the number of the observation a name, the same for all that was seen together,
   * such as the reads of one agent. What is not in it was read by whoever asks, who has seen the others too. A later answer takes the place of
   * an earlier one for whoever has seen both, and for everybody when the run itself has changed something between them.
   */
  seenBy?: SeenBy
  /** What the work is about, for a read of documents that hold for some cases only: the input of the step. Not there: `input` says it. */
  about?: JsonObject
  /**
   * The answer of the agent to what an agent of another platform has asked back about this read. `question`: the number that stood in the
   * refusal `asks_back`. The other agent goes on with the same task then.
   */
  answersQuestion?: { question: string; text: string }
  /** The approval that an earlier `waiting` named, once it is given. */
  approvalId?: string
  /** For an action of an agent: the addresses and telephone numbers in its input that stand in nothing that the agent was told. Of the numbers only those count that reach a telephone. */
  unread?: UnreadAddress[]
  /** The agent has heard what is odd about these addresses, and sends them once more as they are. Then a person is asked, and it is not told again. */
  insists?: true
  /** The same for the language of its text: whoever gets it writes in another one (docs/agents/their-language.md). */
  keepsLanguage?: true
  /** Only in a try of a draft: what these reads give, by their ids, without the system being asked (FLW-10). */
  pinned?: Readonly<Record<string, Json>>
  /**
   * For a step of the workflow itself: how often a person had let a failed step of the run go again (`DurableContext.retries`). When people
   * said no before that, or nobody answered, they are asked anew. Leave it out for an agent: it gets the same no however often it asks.
   */
  retries?: number
  /**
   * How long the run waits for a person; null: for ever. Whoever is asked can say yes for a later time before that. Left out: whoever asks does not
   * wait so long, and the yes is for now.
   */
  waitsUntil?: string | null
  /**
   * Whoever asks waits for the end of a pause of this tool or its connection that is over before this time, and asks again then; null: of every one
   * that has an end. So it is no refusal, and the record has none. Left out: nobody waits for it.
   */
  waitsForPause?: string | null
  /**
   * Whoever asks waits when it may not go out at this hour, and asks again when it may (`until` of the refusal), if that is before this time; null: whenever
   * it is. Then it is no refusal, and the record says until when it waits. Left out: nobody waits for it.
   */
  waitsForHour?: string | null
  /** Which try of its step this is, from the second one on. The record says then how each of them has failed, and not the first one alone. */
  nth?: number
}

export interface PauseWithEnd {
  covers: Stop['covers']
  id: string | null
  until: Time
}
/** Whether who asks waits for its end, as `ActionRequest.waitsForPause` says. A pause of the run itself or of all its work holds it in any case. */
export const isWaitedFor = ({ covers, until }: PauseWithEnd, before: ActionRequest['waitsForPause']): boolean =>
  before !== undefined && (covers === 'tool' || covers === 'connection') && (before === null || new Date(until) < new Date(before))

/** Whether who asks waits until something may go out, as `ActionRequest.waitsForHour` says. */
export const waitsUntilThen = (until: Time, before: ActionRequest['waitsForHour']): boolean => before !== undefined && (before === null || new Date(until) < new Date(before))

/** Who has said no, and the words. A model reads them as data. */
export interface OthersWords {
  by: 'system' | 'person'
  words: string
}

export type ActionResult =
  /**
   * It happened, and the system says so. For an action, `receipt` is the number of the attempt in the ledger; for a read, of the observation.
   * `notes`: what the reader has to know about the answer, in plain words and without a value of it, such as "A limit cut it." or "A rule of
   * the system changed the field "priority"." Not there when there is nothing to say.
   * `documents`: what a read of documents has found, also what it may not use. No model gets it: it is for people and for our own checks.
   * `papers`: for an action of an agent with values out of the scan of a pile: what of the pile nothing was done with yet.
   */
  | { kind: 'done'; output: Json; receipt: string; notes?: string[]; documents?: SourceDocument[]; papers?: PapersLeft }
  /**
   * The gateway or the business system said no. Nothing happened. `message` helps an agent to go on and does not quote the policy.
   * `changed`: with `data_changed`, the observations that do not hold any more.
   * `isAway`: with `unavailable`, something that the gateway needs for its checks is away, such as the object store or a key service. That
   * passes by itself: ask again with the same request until then.
   * `isSilent`: with `unavailable`, a check asked the business system, and nobody answered there. The same request can have an answer later,
   * and whoever asks decides for how long to try. Without the two, a check failed in a way that nobody expects to pass.
   * `pause`: with `stopped`, a pause of this tool, its connection or the area that ends by itself. Whoever has the time waits for it and asks again with the same request.
   * `until`: with `not_at_this_hour`, when it may go out: it would make a telephone ring at night (docs/agents/night-rest.md). Ask again then with the same request.
   * `hears`: what the agent hears with this refusal before a person is asked, when it is that: all that is odd about the action at once, each with what the record keeps of it.
   * `said`: `message` begins with these words, and they can quote somebody else: the system that said no, or the person. What stands behind them is
   * ours. Not there when all of it is ours.
   */
  | { kind: 'refused'; code: string; message: string; changed?: string[]; isAway?: true; isSilent?: true; pause?: PauseWithEnd; until?: Time; hears?: Array<Omit<ToldFirst, 'message'>>; said?: OthersWords }
  /** A person has to approve it first. The answer comes as the signal `approvalSignal(approvalId)`; then ask again with `approvalId`. */
  | { kind: 'waiting'; approvalId: string }
  /**
   * A person has to do something first, and was asked: to connect their own account of the system, or, after a restore from a backup, to say
   * whether this was done already. `isAsked`: to answer what the system itself has asked before it does the work. When the signal `questionSignal(questionId)` came, ask again with the same request.
   */
  | { kind: 'needs_access'; questionId: string; isAsked?: true }
  /**
   * The system is a function of the customer, and no action worker is there that can do it now. Nothing happened. When the signal
   * `workerSignal(waitId)` came, ask again with the same request. The operators hear of it when it takes long.
   * `isAtWork`: an agent of another platform has taken the work, and is not done yet (OPN-3). The signal comes when its task goes on.
   * `broken`: the system refuses the sign-in of this connection, or the settings do not have it (CNX-1). The signal comes when somebody has repaired it.
   * `attemptId`: with `broken`, the call had left before, and nobody can look now what became of it.
   */
  | { kind: 'needs_worker'; waitId: string; isAtWork?: true; broken?: string; attemptId?: string }
  /** Proven: nothing happened. */
  | { kind: 'failed'; code: string; message: string }
  /** Nobody can say whether it happened. A person has to look. Never ask again by yourself. */
  | { kind: 'unknown'; attemptId: string }

/**
 * The only way to a business system (GTW-1). A refusal is a result, never an exception: `act` rejects only when it is canceled, or when the
 * request itself is not one (a mistake of our code). When the policy, the ledger or the database cannot be asked, the answer is a refusal.
 */
export interface ActionGateway {
  /**
   * Checks the request in the order of GTW-1 and does it.
   *
   * - Repeat: an action with the same key (the fields that its package names) and the same input is not done again: the first result comes
   *   back, or `waiting` or `unknown` as long as that is how it stands. The same key with another input is refused as `key_reused`. A read
   *   is read again.
   * - Restart: send the same request again. If it was at the business system when the process stopped, the ledger decides what is known.
   *   The refusal `unavailable` only says that nothing was done now, and not what an earlier try of the same request did: ask again.
   * - Cancel: before the call to the system it stops, and nothing happens. After the call it is not cut off: it ends as `done`, `failed`
   *   or `unknown`, and only then the promise rejects with the reason of `signal`.
   *
   * `enough`: whoever asked does not want the answer any more. A read ends then, in the system too where that is possible, and is `failed` with
   * `canceled` in the record. An action does not hear it.
   */
  act(request: ActionRequest, signal?: AbortSignal, enough?: AbortSignal): Promise<ActionResult>
  /**
   * Which texts of an action that a later step asks for whoever gets it should not get like this: in another language than theirs, or with something in them
   * that is for colleagues, or, of the kind `of_another`, something of a customer for whom whoever gets it only speaks, or with an
   * amount that is another one than it says, also where it moves that money. `chosenByAi`: its fields into which the later step puts
   * something of that answer. Nothing is done and nothing is written down:
   * the agent that has just written them can write them anew. Left out, or nobody can tell: an empty list.
   *
   * - Repeat: asks the same again, and can find something else when people have decided something meanwhile.
   * - Restart: nothing is kept, so it is asked again.
   * - Cancel: it reads only, and is short. Nothing has to be taken back.
   */
  wrongForReader?(request: Pick<ActionRequest, 'scope' | 'tool' | 'input' | 'agentId' | 'observationIds' | 'chosenByAi'>): Promise<UnfinishedText[]>
  /**
   * What `act` would tell an agent about this action before a person is asked, for whoever has found something in it already and sends it back to the agent
   * without asking here: that it takes one record of several with the same name, names something of another customer, goes to an address that nobody has read.
   * Nothing is done and nothing is written down. Left out, nothing to tell, or nobody can look now: an empty list. The agent hears it when it asks for the action.
   *
   * - Repeat: asks the same again, and can find something else when more was read meanwhile.
   * - Restart: nothing is kept, so it is asked again.
   * - Cancel: it reads only, and is short. Nothing has to be taken back.
   */
  heardFirst?(request: ActionRequest): Promise<ToldFirst[]>
}

/** One thing that an agent hears about its action before a person is asked. `details` is for the record. */
export interface ToldFirst {
  code: string
  message: string
  details?: JsonObject
}

/** The codes with which the gateway refuses, by the step that refuses. A connector or a check may bring others. */
export const REFUSALS = {
  stopped: 'A stop covers it',
  not_valid: 'The agent, its release or the person behind it is not valid any more',
  no_person: 'It is done for a person, and nobody is named',
  person_unknown: 'It has to say something of the person for whom it is done that is not known here',
  not_named: 'The file of the agent does not name this tool',
  needs_proof: 'Whoever asks has no account, and has not proven that the answer is about them',
  no_access: 'The area does not let this agent or workflow use the connection of the tool, or the person behind it does not give it their access',
  not_for_class: 'The class of the case, such as PROTECTED, does not let anything of it go to this system',
  not_at_this_hour: 'It would make a telephone ring at night, or on a day on which the area lets none ring',
  said_no: 'It is about somebody who has said no to what agents do with them',
  address_not_read: 'It goes to an address that the agent has read nowhere',
  odd_phone: 'It reaches a telephone whose number the agent has read nowhere or has changed, or a text message goes to a landline',
  phone_not_allowed: 'It would reach a telephone that costs more than an ordinary call, or one in a country that the area has not named',
  other_language: 'The text is in another language than the one of whoever gets it',
  strangers: 'People who do not know each other would read the addresses of one another',
  not_approved: 'The entry of the business map is not approved',
  outdated: 'The entry of the business map is outdated, or outside of its valid dates',
  bad_input: 'The input does not fit',
  content: 'A check of the content refuses it',
  not_allowed: 'No policy allows it',
  not_the_writer: 'Another agent holds the right to change this object in this case',
  key_reused: 'The same key was used with another input',
  approval_refused: 'The approval was refused, is over, or belongs to something else',
  not_true: 'The text of the action says that something was done or will be done, and nothing shows it',
  not_finished: 'The text of the action is not finished: it has a gap, speaks of an attachment that is not there, says something to whoever works with the agent, names a telephone number or a link that the agent has read nowhere, addresses somebody as Mr or Ms without having read it, or has worked out a sum or a day of the week wrongly',
  not_complete: 'The text of the action is for whoever asked, and leaves out something that they asked for',
  mixed_papers: 'The values of the action stand in several documents that lie one behind the other in the same file, such as invoices in one scan',
  not_answered: 'The business system asked something before it did the work, and nobody answered',
  data_changed: 'What the decision rests on has changed since it was read',
  odd_time: 'Something else stands in the calendar at this time, or the time is over, or nobody works then',
  another_day: 'It takes something from a document that holds on other days than the one that the case is of',
  nobody_reads: 'Whoever waits for the answer does not read it at this address',
  came_earlier: 'It says another day than the one on which something came in',
  days_moved: 'It goes out on another day than it was written, and a word of its text such as "tomorrow" means another day by then',
  one_of_several: 'Several records fit just as well, and nothing in the case says which one is meant',
  of_somebody_else: 'Something in its text belongs to somebody who does not get it',
  for_colleagues: 'Something in its text is for colleagues, and somebody outside gets it',
  wrong_amount: 'An amount in it is without the tax, in cents or in another currency where it was read, and it does not say so',
  only_claimed: 'It follows from something of which only somebody outside says that it is so',
  stands_otherwise: 'It says how something stands, and the record that was read says otherwise',
  only_promised: 'The amount stands only where somebody writes that we have promised it, and nothing that we have said ourselves names it',
  changed_since: 'The same was done here before, and it was changed since then',
  confirms_promise: 'The text of the action tells somebody that we have promised them something, and only they say so',
  speaks_for: 'Somebody writes for a customer, and nothing says that they may',
  nobody_allowed: 'The text of the action gives somebody something at the cost of the company, and nothing of the company allows it',
  asked_otherwise: 'Whoever it reaches has written that they want to be reached in another way',
  letter_waits: 'A letter of whoever it reaches still waits for its answer in other work',
  not_attached: 'The text of the action speaks of something as if it were here, and it did not come with the letter that says so',
  arrives_otherwise: 'Its text has signs that nobody turns into anything there, or goes out as more text messages than it has to',
  would_be_cut: 'The business system keeps only the beginning of such a text, as the last times have shown',
  over_limit: 'The limit does not leave this amount',
  many_messages: 'Somebody who would get it has had enough messages from agents within 24 hours',
  unavailable: 'A check could not be made, so nothing is allowed',
  cannot_undo: 'This action cannot be taken back',
} as const
export type Refusal = keyof typeof REFUSALS

/** The request key of the undo of an action. No step of a run has such a key, because the id of a step has no colon. */
export const undoKey = (attemptId: string): string => `undo:${attemptId}`
/** A person takes something back. That is allowed after the run is over, and an approval for it does not end with the run. */
export const isUndoKey = (requestKey: string): boolean => requestKey.startsWith('undo:')

/** The name of the signal that brings the decision about an approval to its run. */
export const approvalSignal = (approvalId: string): string => `approval:${approvalId}`
/** The name of the signal that brings the answer to a question to its run. */
export const questionSignal = (questionId: string): string => `question:${questionId}`
/** The name of the signal by which a run hears that its call of a function has ended, or that a worker for it is free (ADK-4). */
export const workerSignal = (callId: string): string => `worker:${callId}`
/** Before the key of the request in the name of the signal for a run that waits until something may go out. */
export const FOR_MORNING = 'morning:'
/** The name of the signal by which such a run hears that the rule of the area has changed. */
export const morningSignal = (requestKey: string): string => `${FOR_MORNING}${requestKey}`
/** Before the code and the key of the request in the name of the wait of an agent's call that its system takes later, such as `in_use`. No signal ends it: the page of the run reads it. */
export const TRIES_AGAIN = 'again:'
export const againSignal = (code: string, requestKey: string): string => `${TRIES_AGAIN}${code}:${requestKey}`
/** The key of the event which says that somebody did not want this action to wait for the morning. */
export const letOutKey = (requestKey: string): string => `${requestKey}/let_out`
/** The name of the signal that a run gets when others have read the pages of its file (`recognition/waits.ts`). */
export const pagesSignal = (waitId: string): string => `pages:${waitId}`
