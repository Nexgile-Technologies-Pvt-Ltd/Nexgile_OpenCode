/**
 * Conversations of people with agents (CHT-1): docs/agents/conversations.md is the page.
 *
 * What is said is for the person alone. So most of these routes know nothing but the conversations of the caller, and for every other number
 * they answer 404, as if there were none. They also answer a person who has no role in the area any more: what was said stays theirs. Who
 * looks after the area sees that there are conversations and what they cost, and their words only where the settings say so.
 */
import { conversationAsMarkdown, type ConversationView, EXPORT_LANGUAGES, type Follow, type MessagesPage, type MessagesView, type MessageTaken, type TalkFrame, type TalkRefusal, type TalkRefused } from '@nexgile/agent-runtime/conversations'
import { listOwnMarks, namesOfIds, pageOf } from '@nexgile/agent-runtime/store'
import { SheetViewSchema } from '@nexgile/agent-spec/sheet-schemas'
import { z } from 'zod'
import { choicesNow } from '../area-settings/connection-choices.ts'
import { hasFeature } from '../features.ts'
import { type Caller, noSuchArea } from '../http/caller.ts'
import { HttpError, type HttpErrorCode, overBudget } from '../http/errors.ts'
import type { StreamEvent } from '../http/event-streams.ts'
import { BudgetStop, Cursor, cursorOf, Id, Search, Time } from '../http/fields.ts'
import { inForm } from '../http/newer-words.ts'
import { route } from '../http/routes.ts'
import { choicesOfRun, RunChoiceToSee } from '../runs/chosen.ts'
import type { Runtime } from '../runtime.ts'
import { ToolView, toolView } from '../conversations/tool-view.ts'
import { rolesOf } from '../runs/may-see.ts'
import { choicesForForm, FormChoices } from './connection-choices.ts'
import { howTaken, HowTaken } from './how-files-are-taken.ts'
import { assertPerson, personOf } from './people.ts'
import { HeldPart } from './sentences.ts'
import { WholeSheet } from './sheet-views.ts'
import { Connections, idempotencyKey } from './starts.ts'
import { StoppedNow } from './stopped-now.ts'

const CODES: Record<TalkRefusal, HttpErrorCode> = {
  no_such_agent: 'not_found',
  no_such_conversation: 'not_found',
  release_revoked: 'conflict',
  release_unusable: 'conflict',
  ended: 'conflict',
  too_many_messages: 'conflict',
  empty: 'bad_request',
  too_long: 'bad_request',
  content_refused: 'bad_request',
  header_wrong: 'bad_request',
  choice_wrong: 'bad_request',
  files_wrong: 'bad_request',
  files_wait: 'unavailable',
  other_message: 'conflict',
  not_failed: 'conflict',
  result_unknown: 'conflict',
  busy: 'unavailable',
  budget_over: 'too_many',
  runtime_full: 'unavailable',
  no_such_summary: 'not_found',
  summary_changed: 'conflict',
  no_such_sheet: 'not_found',
  sheet_changed: 'conflict',
  sheet_wrong: 'bad_request',
  sheet_full: 'conflict',
  held: 'conflict',
}

const WAIT: Partial<Record<TalkRefusal, string>> = { busy: '1', files_wait: '10' }
export const refusedTalk = ({ reason, message, say, fields, stop, cell }: TalkRefused, field: 'text' | 'title' = 'text'): HttpError =>
  new HttpError(CODES[reason], message, {
    reason, ...(say !== undefined && { say }), ...(CODES[reason] === 'bad_request' && { fields: fields ?? [{ field: cell ? `cells.${cell.line}.${cell.column}` : reason === 'files_wrong' ? 'files' : field, message, code: cell?.why ?? reason }] }), ...(WAIT[reason] && { headers: { 'retry-after': WAIT[reason] } }), ...(stop && overBudget(stop)),
  })

/** Whoever has no role here either is not told that there is such an area. */
export const noSuchConversation = (caller: Caller, area: string): HttpError => (rolesOf(caller, area).size === 0 ? noSuchArea() : new HttpError('not_found', 'There is no such conversation.', { reason: 'no_such_conversation' }))

export const FEATURE = { feature: 'chat' } as const
export const OWN = { kind: 'own' } as const
export const PEOPLE = { kind: 'any_role', people: true } as const

const SheetNumber = z.int().min(1).max(1_000)
const Said = {
  /** At most 100,000 characters. It can be left out when there are files. */
  text: z.string().default(''),
  /** The numbers of files that the caller has handed in with `files.begin`, at most 10. Where the area takes files. */
  files: z.array(Id).optional(),
}
export const ConversationPath = z.object({ area: z.string(), conversation: Id })
const Release = z.object({ version: z.string(), digest: z.string() })

const Conversation = z.object({
  id: Id,
  package: z.string(),
  agent: z.string(),
  /** As the release has it that answers now. */
  agentTitle: z.string(),
  /** `waits`: a person has to decide or to answer something before an answer goes on. */
  state: z.enum(['open', 'waits', 'ended']),
  /** An answer is being made, or waits in the line. */
  isAtWork: z.boolean(),
  /** How many messages the person has sent, and how many they may send. Null: the release cannot be read. */
  turns: z.int(),
  mostTurns: z.int().nullable(),
  /** The one that answers now. `since`: from when on, in this conversation. */
  release: Release.extend({ since: Time }),
  /** Of the models, in US dollars. */
  costUsd: z.string(),
  tokens: z.int(),
  createdAt: Time,
  /** Of the newest message. */
  lastAt: Time,
  endedAt: Time.nullable(),
  /** Then it is deleted, unless there is a new message. */
  until: Time,
})
const Titled = Conversation.extend({
  /** From the first message, until the person gives it another one. Null: nobody can read it any more. */
  title: z.string().nullable(),
  titleBy: z.enum(['program', 'person']),
})

const Source = z.object({
  kind: z.literal('source'), number: z.int(), title: z.string(), tool: z.string(), receipt: z.string(),
  document: z.object({
    page: z.string(), address: z.string(), version: z.string(), changedAt: z.string().nullable(),
    /** Where in it the texts stand that the agent has read, as `Returns > Exceptions` or `Page 4`: a page opens it there. */
    places: z.array(z.string()).optional(),
  }).nullable(),
})
/** `read`, `action`: of the package. The others run inside of the agent: a rule, another agent that helps, a piece of know-how, its memory, and code that it has written. */
const Tool = z.object({ kind: z.enum(['read', 'action', 'rule', 'helper', 'skill', 'memory', 'code', 'file', 'write', 'sheet']), id: z.string() })
/** Which version of what stands beside the chat. */
export const SheetAt = z.object({ sheet: z.int(), version: z.int() })
const WHY_NOT = ['closed', 'not_here', 'not_asked', 'not_yet', 'kept_out'] as const
/** What the inbox shows the caller of it. Null: nothing. */
const Sees = z.enum(['shown', 'not_yet', 'no_right'])
/** Whom an answer waits for, or has waited for. */
const ASKED = {
  id: Id,
  /** The call for which somebody was asked. */
  call: z.string(),
  /** So many characters of the text of the answer were there when it was asked. What the agent says from here on came afterwards. */
  from: z.int(),
  /** The role that is asked. Null: people are asked by name, and `to` has the names. */
  role: z.string().nullable(),
  to: z.array(z.string()),
  /** The role that stands in, once it is asked too. */
  standIn: z.string().nullable(),
  /** The emails about it have reached nobody: it stands in their inbox alone. */
  isUnreached: z.boolean(),
  at: Time,
  /** Until then somebody has to answer, or the stand-in is asked, or it is over. */
  until: Time,
  endedAt: Time.nullable(),
}
/** What others have said. `by`: `user` for the person, or the name of an agent or of whoever wrote it. */
const Heard = z.object({ by: z.string(), at: z.iso.datetime(), text: z.string() })
const Part = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  /** What the person has sent with the message, or what the agent has made for its answer. `files.content` gives it. `type`: what a look into it has found. `isDrawn`: it is a picture that a model has made. */
  z.object({ kind: z.literal('file'), id: Id, name: z.string(), type: z.string(), size: z.int(), isDrawn: z.boolean(), /** Its bytes are not here, and `files.content` does not give them: how people call the system in which it lies. */ staysIn: z.string().optional() }),
  /**
   * The agent has read it beside the message, as data and not as the words of the person. `thread`: what others had written before in the same thread of a
   * chat program. `elsewhere`: what came to the conversation in the memory service of another company, where it goes on too.
   */
  z.object({ kind: z.literal('before'), from: z.enum(['thread', 'elsewhere']), messages: z.array(Heard) }),
  /**
   * What the sign `[source 2]` in the text stands for. `tool`: the read that has found it. `receipt`: its number in the record. `document`: a
   * page of a source of documents, in the version that was read, and when that was written, if the source says it.
   */
  Source,
  /** Whether each sentence of the text has a source. Only when the package of the agent wants that, and when the area has the part `answer_sources`. */
  HeldPart,
  /** What the agent has used for the answer: what it has read, and what it has changed or tried to change. */
  z.object({
    kind: z.literal('tool'),
    /** `conversations.tool` gives what was read or done. Null while it works, and when nothing of it was kept. */
    id: z.string().nullable(),
    /** The same as `call` of an approval or a question for which this waits. Null for a read in an answer of before. */
    call: z.string().nullable(),
    tool: Tool,
    title: z.string(),
    /**
     * - `works`: it has not ended. Perhaps it waits for a person
     * - `read`: something was read, or a rule, a helper or a piece of know-how has answered
     * - `not_done`: it was refused or has failed, and nothing happened
     * - `before`: the action was done already, for something else than this answer, so it was not done again
     * - `claimed`, `sent`: an action is on its way
     * - `done`, `failed`: how an action ended
     * - `unknown`: nobody knows yet whether the action happened. Nobody should do it once more
     */
    state: z.enum(['works', 'read', 'not_done', 'before', 'claimed', 'sent', 'done', 'failed', 'unknown']),
    /** When it began. */
    at: Time,
    /** How long it worked, without the time for which it waited for a person. Null while it works, or when nobody has written it down. */
    ms: z.int().nullable(),
    /** It has answered a question about tables. `conversations.tool` gives the lines, and with `query` how the database was asked. */
    ofTables: z.boolean(),
    /** What it has put beside the conversation, or has read there. `conversations.sheet` gives it. Not there for every other tool. */
    sheet: SheetAt.optional(),
  }),
  /** What a person was asked to approve. `approvals.get` gives the values, and `approvals.decide` takes the answer. */
  z.object({
    kind: z.literal('approval'),
    ...ASKED,
    action: z.string().nullable(),
    title: z.string().nullable(),
    effect: z.enum(['reversible', 'compensated', 'final']),
    /** Null also when the caller may not see it. */
    amount: z.object({ value: z.string(), currency: z.string() }).nullable(),
    /** `used`: it was approved, and the action has begun. */
    state: z.enum(['open', 'given', 'refused', 'over', 'withdrawn', 'used']),
    /** Enough people have said yes for this time. It is `open` until then, and waits for nobody. */
    goesAt: Time.nullable(),
    /** Everybody who has to has decided, and whoever did can take it back until then (`approvals.take_back`). It is `open` until then, and waits for nobody. */
    countsAt: Time.nullable(),
    peopleNeeded: z.int(),
    decisions: z.array(z.object({ person: z.string(), isMine: z.boolean(), answer: z.enum(['yes', 'no']), at: Time })),
    you: z.object({ may: z.boolean(), why: z.enum([...WHY_NOT, 'own', 'wanted', 'said_yes']).nullable(), sees: Sees.nullable() }).nullable(),
  }),
  /** What a person was asked. `questions.get` gives the text and the form, and `questions.answer` takes the answer. */
  z.object({
    kind: z.literal('question'),
    ...ASKED,
    /** Null when the caller may not see it. */
    title: z.string().nullable(),
    state: z.enum(['open', 'answered', 'over', 'withdrawn']),
    /** The approval about which whoever has to approve it has asked back. */
    about: z.string().nullable(),
    answeredBy: z.string().nullable(),
    you: z.object({ may: z.boolean(), why: z.enum(WHY_NOT).nullable(), sees: Sees.nullable() }).nullable(),
  }),
])

const said = {
  /** Its place: 1 is the first message of the person, 2 the answer to it, 3 the second message, and so on. */
  number: z.int(),
  /** Which message of the person it is, or answers. */
  turn: z.int(),
  at: Time,
  /** False: nobody can read its text any more. */
  isReadable: z.boolean(),
  parts: z.array(Part),
}
const Message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('person'), ...said }),
  z.object({
    role: z.literal('agent'),
    ...said,
    /**
     * - `in_line`: an earlier message is answered first, or a budget of the area has nothing free: `waitsFor`
     * - `works`: the answer is being made
     * - `waits`: a person has to decide or to answer something
     * - `held`: somebody has stopped the agent or the area. It goes on when the stop is taken away
     * - `stopped`: somebody has ended it
     * - `failed`: there is no answer, and `problem` says why
     */
    state: z.enum(['in_line', 'works', 'waits', 'held', 'answered', 'stopped', 'failed']),
    problem: z.object({ code: z.string(), message: z.string() }).nullable(),
    /** Of an answer in the line that waits for a budget of the area, and begins by itself. */
    waitsFor: BudgetStop.nullable(),
    /** Of an answer that `works`: a long scan whose pages are read first, and how many of them are. The answer goes on by itself. */
    reads: z.object({ name: z.string(), pages: z.object({ read: z.int(), of: z.int() }) }).nullable(),
    /** `conversations.again` lets it be answered once more. */
    canTryAgain: z.boolean(),
    release: Release,
    /** From this answer on, a newer version of the agent answers than before. */
    isNewer: z.boolean(),
    tokens: z.int(),
    costUsd: z.string(),
    /** The run that makes the answer. `quality.mark` takes what the person thinks of it, once it is over. */
    run: Id,
    /** What the caller has said about it so far. Not there where the area asks nobody (the feature `quality`), and on the pages for others. */
    mark: z.enum(['good', 'bad']).nullable().optional(),
    /**
     * The person went on talking while the answer waited for somebody. From the character `from` of its text on, it came after the message of the
     * person with the `turn` `after`, and stands behind that one as a message of its own. Empty for all other answers.
     */
    later: z.array(z.object({ from: z.int(), after: z.int() })),
  }),
])
/** The older messages of a long conversation, of which the agent hears a summary. */
const Summary = z.object({
  number: z.int(),
  /** So many messages of the person are in it, with their answers. The last of them is `upTo`. */
  messages: z.int(),
  upTo: z.int(),
  /** Who wrote it as it is. */
  by: z.enum(['agent', 'person']),
  /** The person has corrected it, or one that it goes on from. */
  isCorrected: z.boolean(),
  at: Time,
})
const WholeSummary = Summary.extend({
  /** False: nobody can read it any more. */
  isReadable: z.boolean(),
  /** The next answer goes on from it, so it is the one that can be corrected. */
  isNewest: z.boolean(),
  /** One line for each point. Each begins with "- " and ends with the messages that it comes from. */
  text: z.string(),
  /** What a program has copied out of the messages: amounts, numbers, days and the names of files. `turn`: the number of the message. */
  values: z.array(z.object({ turn: z.int(), by: z.enum(['person', 'agent']), values: z.array(z.string()) })),
  /** What became of the actions of the agent, by the record. `input`: in one line; null: it is deleted. */
  acts: z.array(z.object({ turn: z.int(), action: z.string(), title: z.string(), input: z.string().nullable(), state: z.enum(['done', 'failed', 'unknown', 'approved', 'refused', 'over', 'withdrawn', 'open']) })),
  /** Those before it that are still there, the oldest first. */
  earlier: z.array(Summary),
})
const Messages = z.object({
  messages: z.array(Message),
  /** Null: the agent hears every message word for word. `conversations.summary` gives its text. */
  summary: Summary.nullable(),
  /** What came to the conversation in the memory service of another company since its last message. The next message takes it along. With the newest messages, and only for the person themselves. */
  heard: z.array(Heard),
  /** So many messages at the beginning are deleted, because the area keeps none for longer (`conversations.messageDays`). */
  deleted: z.int(),
  hasEarlier: z.boolean(),
  hasLater: z.boolean(),
  /** The number of the last event that is in these messages. `conversations.events` goes on behind it. */
  events: z.int(),
})
const messagesOf = ({ messages, ...more }: MessagesView): z.input<typeof Messages> => ({ ...more, messages: messages.map(messageOf) })
const messageOf = (one: MessagesView['messages'][number]): z.input<typeof Message> => {
  const parts = one.parts.map((part) => (part.kind === 'source' ? { ...part, document: part.document ?? null } : part))
  if (one.role === 'person') return { ...one, parts }
  const { runId, ...answer } = one
  return { ...answer, parts, run: runId }
}

const NUMBERED = {
  /** Each event of a conversation has a higher one than those before it. Some are left out. */
  number: z.int(),
  /** Which message of the person is answered. */
  turn: z.int(),
}
const CALL = { /** The same for all events of one call of a tool. */ call: z.string(), tool: Tool, title: z.string() }
const WAITS = { state: z.enum(['open', 'over']), after: z.int().optional() }
/** What a page hears while an answer is made. */
const TalkEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('turn.began'), ...NUMBERED }),
  /** From the character `from` on, the answer is `text`. What stood there before gives way. */
  z.object({ type: z.literal('text'), ...NUMBERED, from: z.int(), text: z.string() }),
  z.object({ type: z.literal('source'), ...NUMBERED, source: Source.omit({ kind: true }) }),
  z.object({ type: z.literal('tool.began'), ...NUMBERED, ...CALL }),
  /** `id`: the number with which the tool stands in the messages. `ms`: how long it worked. `ofTables`: it has answered a question about tables. */
  z.object({ type: z.literal('tool.ended'), ...NUMBERED, ...CALL, state: z.enum(['done', 'not_done', 'unknown']), id: z.string().nullable(), ms: z.int().optional(), ofTables: z.literal(true).optional(), sheet: SheetAt.optional() }),
  /**
   * `open`: a person has to approve it before it is done, and `id` is the number of the approval. `over`: the answer goes on, behind the message of
   * the person with the `turn` `after`, which is a later one when they went on talking.
   */
  z.object({ type: z.literal('approval'), ...NUMBERED, ...CALL, id: z.string(), ...WAITS }),
  /** The same for an answer that waits until somebody has answered a question. */
  z.object({ type: z.literal('question'), ...NUMBERED, call: z.string(), id: z.string(), ...WAITS }),
  z.object({ type: z.literal('turn.ended'), ...NUMBERED, state: z.enum(['answered', 'stopped']) }),
  z.object({ type: z.literal('turn.failed'), ...NUMBERED, problem: z.object({ code: z.string(), message: z.string() }), canTryAgain: z.boolean() }),
  /** How an answer stands now that is not there yet. It has no number, and comes again after a cut. */
  z.object({
    type: z.literal('state'), turn: z.int(), state: z.enum(['in_line', 'works', 'waits', 'held']),
    /** What it waits for. It comes once more when somebody has said something about one of them: read the message again then. */
    asks: z.array(z.object({ kind: z.enum(['approval', 'question']), id: z.string(), role: z.string().nullable(), said: z.int(), isStandInAsked: z.boolean(), isUnreached: z.boolean() })),
  }),
  /** What came before this number is not here any more: read the messages again. */
  z.object({ type: z.literal('again'), number: z.int() }),
])
const eventOf = (frame: TalkFrame): z.output<typeof TalkEvent> => TalkEvent.parse(frame.type === 'source' ? { ...frame, source: { ...frame.source, document: frame.source.document ?? null } } : frame)
const streamed = (frame: TalkFrame): StreamEvent => ({ ...('number' in frame && { id: frame.number }), type: frame.type, data: eventOf(frame) })
/** What a browser sends when it comes back after a cut: the number of the last event that it has seen. */
function lastSeen(request: Request): number | undefined {
  const sent = request.headers.get('last-event-id') ?? ''
  return /^\d{1,15}$/.test(sent) ? Number(sent) : undefined
}

const TalkFile = z.object({
  format: z.literal('nexgile.conversation/v1'), conversation: Titled,
  /** So many messages at the beginning are deleted. Left out: none. */
  deleted: z.int().optional(),
  messages: z.array(Message),
  /** Every version of what stands beside it. Left out: nothing does. */
  sheets: z.array(WholeSheet).optional(),
  /** What came to it in the memory service of another company since the last message. Left out: nothing. */
  heard: z.array(Heard).optional(),
  /** What the agent hears of the older messages. Left out: it hears every message word for word. */
  summary: WholeSummary.omit({ earlier: true, isNewest: true }).optional(),
})

const PAGE = {
  /** The messages behind this one of the person, by its `turn`. */
  after: z.coerce.number().int().min(0).max(1_000_000).optional(),
  /** Those before this one. Without both, the newest. */
  before: z.coerce.number().int().min(1).max(1_000_000).optional(),
  /** So many messages of the person, each with its answer. */
  limit: z.coerce.number().int().min(1).max(100).default(50),
}
const ONE_WAY = 'Take "after" or "before", and not both'
const Page = z.object(PAGE).refine(({ after, before }) => after === undefined || before === undefined, { error: ONE_WAY, path: ['before'] })
const partAsked = ({ after, before, limit }: z.output<typeof Page>): MessagesPage => (after === undefined ? { before, limit } : { after, limit })

const LIST = {
  package: Id.optional(),
  agent: Id.optional(),
  /** `next` of the page before. */
  before: Cursor.transform(({ at, id }) => ({ lastAt: at, id })).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}

const Taken = z.object({
  conversation: Id,
  /** Which message of the person this is. The answer to it has the same number. */
  turn: z.int(),
  /** The run that makes the answer. */
  run: Id,
  /** False: the same message came before, and its answer is the answer. */
  isNew: z.boolean(),
})
const TAKEN = { own: '201: the message is written down, and its answer is on the way. 200: the same message came before.', json: { 200: Taken, 201: Taken } }
const takenAs = ({ conversation, turn, runId, isNew }: MessageTaken): Response => Response.json(Taken.parse({ conversation, turn, run: runId, isNew }), { status: isNew ? 201 : 200 })

const talkerOf = (caller: Caller, area: string) => ({ id: personOf(caller).id, roles: rolesOf(caller, area) })

/** Those of the person; and whoever has neither a role nor a conversation here is not told that there is such an area. */
async function mineOf({ conversations }: Runtime, area: string, caller: Caller, filter: Parameters<Runtime['conversations']['mine']>[2]): Promise<ConversationView[]> {
  const mine = await conversations.mine(area, personOf(caller).id, filter)
  if (mine.length === 0 && rolesOf(caller, area).size === 0) throw noSuchArea()
  return mine
}

const EXAMPLE = '0198b3c2-7f10-7a44-9d1e-3b1f0c5a2e11'
const EXAMPLE_RUN = '0198b3c2-7f11-7c02-8a37-51d6e0f4b9aa'
const EXAMPLE_RELEASE = { version: '1.4.0', digest: 'sha256:9f2c5d0c6b1f4e7a8d3b2c1a0f9e8d7c6b5a49382716f5e4d3c2b1a09f8e7d6c' }
const EXAMPLE_CONVERSATION = {
  id: EXAMPLE, package: 'helpdesk', agent: 'helper', agentTitle: 'Help desk', title: 'Where is my new laptop?', titleBy: 'program', state: 'open', isAtWork: false, turns: 2, mostTurns: 100,
  release: { ...EXAMPLE_RELEASE, since: '2027-01-04T08:00:00.000Z' }, costUsd: '0.0123', tokens: 4120, createdAt: '2027-01-04T08:00:00.000Z', lastAt: '2027-01-04T08:02:10.000Z', endedAt: null, until: '2027-02-03T08:02:10.000Z',
} as const
const EXAMPLE_TAKEN = { conversation: EXAMPLE, turn: 1, run: EXAMPLE_RUN, isNew: true }
const EXAMPLE_MESSAGES = {
  messages: [
    { role: 'person', number: 1, turn: 1, at: '2027-01-04T08:00:00.000Z', isReadable: true, parts: [{ kind: 'text', text: 'Where is my new laptop?' }] },
    {
      role: 'agent', number: 2, turn: 1, at: '2027-01-04T08:00:07.000Z', isReadable: true, state: 'answered', problem: null, waitsFor: null, reads: null, canTryAgain: false, release: EXAMPLE_RELEASE, isNewer: false, tokens: 2050, costUsd: '0.0061', run: EXAMPLE_RUN,
      parts: [
        { kind: 'tool', id: '0198b3c2-8c01-7d10-b6a3-0a4d9e1c7f55', call: 'call_1', tool: { kind: 'read', id: 'find-orders' }, title: 'Find orders', state: 'read', at: '2027-01-04T08:00:04.000Z', ms: 420, ofTables: false },
        { kind: 'text', text: 'It was sent on 2 January and arrives tomorrow [source 1].' },
        { kind: 'source', number: 1, title: 'Find orders', tool: 'read:find-orders', receipt: '0198b3c2-8c01-7d10-b6a3-0a4d9e1c7f55', document: null },
      ],
      later: [],
    },
  ],
  summary: null, heard: [], deleted: 0, hasEarlier: false, hasLater: false, events: 14,
} as const
const EXAMPLE_TOOL = {
  id: '0198b3c2-8c01-7d10-b6a3-0a4d9e1c7f55', tool: { kind: 'read', id: 'find-orders' }, title: 'Find orders', at: '2027-01-04T08:00:04.000Z', values: 'shown',
  question: { person: 'mia.member@acme.test' }, questionFields: { titles: { person: 'Person' }, forms: {} },
  data: [{ order: 'O-4711', sentAt: '2027-01-02' }], fields: { titles: { order: 'Order', sentAt: 'Sent on' }, forms: {} }, documents: [], query: null,
} as const
const EXAMPLE_SUMMARY = { number: 2, messages: 14, upTo: 14, by: 'agent', isCorrected: false, at: '2027-01-04T09:30:00.000Z' } as const
const EXAMPLE_WHOLE_SUMMARY = {
  ...EXAMPLE_SUMMARY, isReadable: true, isNewest: true, text: '- The invoice INV-2026-118 of Nordwind is about EUR 1,250.00, and the person asks for EUR 350.00 of it back. (messages 2, 3)\n- The refund was refused, because the goods did not come back. (message 5)',
  values: [{ turn: 2, by: 'person', values: ['INV-2026-118', 'EUR 1,250.00'] }], acts: [{ turn: 5, action: 'create-credit-note', title: 'Create a credit note', input: 'invoice: INV-2026-118; amount: 350', state: 'refused' }],
  earlier: [{ number: 1, messages: 4, upTo: 4, by: 'agent', isCorrected: false, at: '2027-01-04T08:40:00.000Z' }],
} as const
const SummaryQuery = z.object({ /** One from before, by its number. Without it, the newest. */ number: z.coerce.number().int().min(1).max(1_000_000).optional() })
const noSuchSummary = (): HttpError => new HttpError('not_found', 'The agent hears every message of this conversation word for word, so there is no summary, or it is deleted.', { reason: 'no_such_summary' })

export const conversationRoutes = [
  route({
    id: 'conversations.agents',
    method: 'GET',
    path: '/api/v1/areas/:area/chat-agents',
    who: PEOPLE,
    ...FEATURE,
    summary: 'The agents with which the caller can talk: those whose file has "chat" and opens it to a role of theirs.',
    answer: z.object({ agents: z.array(z.object({ package: z.string(), agent: z.string(), title: z.string(), description: z.string().nullable(),
      /** Questions with which people can begin, as its file has them, at most three. */
      examples: z.array(z.string()),
      /** How long a conversation with it is kept after its last message, in milliseconds. Null: its release cannot be read. */
      keepMs: z.int().nullable(),
      /** What a new conversation has to choose, as `starts.form` has it. Left out: nothing. */
      connections: z.array(FormChoices).optional(),
      /** Something holds this agent now: itself, its release or the area. Null: nothing does. */
      stopped: StoppedNow,
    })),
      /** How a message takes files along (`files` of a message, handed in with `files.begin`). `most`: the largest one, in bytes. `ofArea`: the largest one that this area takes in a field that asks for it. `together`: so many bytes all files of one message may have, or null when nobody counts them. `lookedBy`: the program that looks for viruses in them, or null when nobody does. Null: the area takes none. */
      files: HowTaken.nullable(),
    }),
    example: { answer: { agents: [{ package: 'helpdesk', agent: 'helper', title: 'Help desk', description: 'Answers questions about orders and devices.', examples: ['Where is my new laptop?'], keepMs: 2_592_000_000, stopped: null }], files: { most: 26_214_400, ofArea: 52_428_800, together: null, lookedBy: null, links: [] } } },
    async handle({ runtime, area, caller }) {
      await runtime.areaSettings.look()
      return {
        agents: await Promise.all((await runtime.conversations.agents(area, talkerOf(caller, area))).map(async ({ connections, ...one }) => ({
          ...one, examples: [...one.examples], ...(connections.length > 0 && { connections: await choicesForForm(runtime, caller, area, connections) }),
        }))),
        files: runtime.files.isOn(area) ? howTaken(runtime.files, area) : null,
      }
    },
  }),
  route({
    id: 'conversations.begin',
    method: 'POST',
    path: '/api/v1/areas/:area/conversations',
    who: PEOPLE,
    ...FEATURE,
    summary: 'Begins a conversation with its first message, and answers before the agent does. With the header Idempotency-Key, the same request can be sent again and is one message.',
    body: z.strictObject({
      package: Id, agent: Id, ...Said,
      /** With which connection of the area the conversation works, where the area has several under one name: `{ "supplier": "south" }`. It holds for every answer. */
      connections: Connections.optional(),
    }),
    example: { body: { package: 'helpdesk', agent: 'helper', text: 'Where is my new laptop?' }, answer: EXAMPLE_TAKEN },
    answer: TAKEN,
    errors: ['conflict', 'too_many', 'unavailable'],
    async handle({ runtime, request, area, caller, body }) {
      const result = await runtime.conversations.begin({ areaId: area, person: talkerOf(caller, area), ...body, key: idempotencyKey(request), headers: request.headers })
      if (result.kind === 'refused') throw refusedTalk(result)
      return takenAs(result)
    },
  }),
  route({
    id: 'conversations.list',
    asks: true,
    method: 'GET',
    path: '/api/v1/areas/:area/conversations',
    who: OWN,
    ...FEATURE,
    summary: 'The conversations of the caller, the one with the newest message first. With "search", those in which all of its words stand, in the title or in what was said. Such an answer can have few or none and still a "next": there are older ones in which nobody has looked yet.',
    query: z.object({ ...LIST, /** Words in any order, in small or capital letters, with or without their accents. */ search: Search.optional() }),
    answer: z.object({ conversations: z.array(Titled.extend({ /** With "search": some words around the first place. Null: the title has them all. */ excerpt: z.string().nullable().optional() })), next: z.string().nullable() }),
    example: { answer: { conversations: [EXAMPLE_CONVERSATION], next: null } },
    async handle({ runtime, area, caller, query: { search, ...query } }) {
      if (search !== undefined) {
        const { found, next } = await runtime.conversations.find(area, personOf(caller).id, search, query)
        if (found.length === 0) await mineOf(runtime, area, caller, { limit: 1 })
        return { conversations: found, next: next && cursorOf(next.lastAt, next.id) }
      }
      const { page: conversations, last } = pageOf(await mineOf(runtime, area, caller, { ...query, limit: query.limit + 1 }), query.limit)
      return { conversations, next: last ? cursorOf(last.lastAt, last.id) : null }
    },
  }),
  route({
    id: 'conversations.get',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation',
    who: OWN,
    ...FEATURE,
    summary: 'One conversation of the caller, without its messages.',
    params: ConversationPath,
    answer: Titled.extend({
      /** Where a copy of it stands too, so that an agent over there can go on with it: what the service is called, the address of the conversation in it, and the name of the person there, which says nothing about them. Null: nowhere. */
      outside: z.object({ service: z.string(), address: z.string(), person: z.string() }).nullable(),
      /** Which of several connections of the area it works with, as it was chosen when it began. It never changes. Left out: there was nothing to choose. */
      connections: z.array(RunChoiceToSee).optional(),
    }),
    example: { answer: { ...EXAMPLE_CONVERSATION, outside: null } },
    async handle({ runtime, area, caller, params }) {
      const found = await runtime.conversations.get(area, personOf(caller).id, params.conversation)
      if (!found) throw noSuchConversation(caller, area)
      const { connections = null, ...one } = found
      const chosen = connections ? choicesOfRun(choicesNow(runtime.settings, runtime.areaSettings)(area), { package: one.package, connections }) : []
      return { ...one, outside: one.outside ?? null, ...(chosen.length > 0 && { connections: chosen }) }
    },
  }),
  route({
    id: 'conversations.rename',
    method: 'PATCH',
    path: '/api/v1/areas/:area/conversations/:conversation',
    who: OWN,
    ...FEATURE,
    summary: 'Gives a conversation another title. The first one comes from the first message.',
    params: ConversationPath,
    body: z.strictObject({ /** At most 200 characters. */ title: z.string() }),
    example: { body: { title: 'My new laptop' } },
    answer: null,
    async handle({ runtime, area, caller, params, body }) {
      const done = await runtime.conversations.rename(area, personOf(caller).id, params.conversation, body.title)
      if (done === false) throw noSuchConversation(caller, area)
      if (done !== true) throw refusedTalk(done, 'title')
    },
  }),
  route({
    id: 'conversations.delete',
    method: 'DELETE',
    path: '/api/v1/areas/:area/conversations/:conversation',
    who: OWN,
    ...FEATURE,
    summary: 'Deletes what was said, for everybody and for ever, and stops an answer that is on its way. The record keeps that there was a conversation, what it changed in other systems, and that it was deleted. One that has to stay for a legal case is not deleted: `409` with the reason `held`.',
    params: ConversationPath,
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params }) {
      const { id } = personOf(caller)
      const done = await runtime.conversations.remove(area, id, params.conversation)
      if (done === false) throw noSuchConversation(caller, area)
      if (done !== true) throw refusedTalk(done)
      runtime.log.info('conversation_deleted', { area, conversation: params.conversation, by: id })
    },
  }),
  route({
    id: 'conversations.end',
    method: 'POST',
    path: '/api/v1/areas/:area/conversations/:conversation/end',
    who: OWN,
    ...FEATURE,
    summary: 'Ends a conversation: from now on it takes no message, and it can still be read. An answer that is on its way still comes.',
    params: ConversationPath,
    answer: null,
    async handle({ runtime, area, caller, params }) {
      if (!(await runtime.conversations.end(area, personOf(caller).id, params.conversation))) throw noSuchConversation(caller, area)
    },
  }),
  route({
    id: 'conversations.tool',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/tools/:tool',
    who: OWN,
    ...FEATURE,
    summary: 'What an agent has read or done for an answer: what it asked, the documents that it found, and what the system said, for whoever may see that.',
    params: ConversationPath.extend({ /** `id` of a part of an answer. */ tool: z.string().min(1).max(200) }),
    answer: ToolView,
    example: { answer: EXAMPLE_TOOL },
    async handle({ runtime, area, caller, params }) {
      const found = await runtime.conversations.tool(area, personOf(caller).id, params.conversation, params.tool)
      const view = found && (await toolView(runtime, area, caller, found))
      if (!view) throw noSuchConversation(caller, area)
      return view
    },
  }),
  route({
    id: 'conversations.messages',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/messages',
    who: OWN,
    ...FEATURE,
    summary: 'What was said, the oldest first: the newest messages, or a page before or after one of them. Each message of the person comes with its answer, or with the state of it.',
    params: ConversationPath,
    query: Page,
    answer: Messages,
    example: { answer: EXAMPLE_MESSAGES },
    async handle({ runtime, area, caller, params, query }) {
      const found = await runtime.conversations.messages(area, personOf(caller).id, params.conversation, partAsked(query))
      if (!found) throw noSuchConversation(caller, area)
      const { messages, ...page } = messagesOf(found)
      if (!hasFeature(runtime.settings, area, 'quality')) return { messages, ...page }
      const marks = await runtime.store.inArea(area, (tx) => listOwnMarks(tx, personOf(caller).id, messages.flatMap((one) => (one.role === 'agent' ? [one.run] : []))), 'conversations.messages')
      return { ...page, messages: messages.map((one) => (one.role === 'agent' ? { ...one, mark: marks.get(one.run) ?? null } : one)) }
    },
  }),
  route({
    id: 'conversations.send',
    method: 'POST',
    path: '/api/v1/areas/:area/conversations/:conversation/messages',
    who: OWN,
    ...FEATURE,
    summary: 'Sends the next message, and answers before the agent does. While an earlier one is still being answered, it waits. With the header Idempotency-Key, the same request can be sent again and is one message.',
    params: ConversationPath,
    body: z.strictObject({
      ...Said,
      /** What the person has open beside the conversation while they write, and how they have filtered or sorted it. The agent hears of it. One that is not there counts for nothing. */
      sheet: z.strictObject({ sheet: SheetNumber, version: SheetNumber, view: SheetViewSchema.optional() }).optional(),
    }),
    example: { body: { text: 'And the screen?' }, answer: { ...EXAMPLE_TAKEN, turn: 2 } },
    answer: TAKEN,
    errors: ['conflict', 'too_many', 'unavailable'],
    async handle({ runtime, request, area, caller, params, body }) {
      const result = await runtime.conversations.send({ areaId: area, person: talkerOf(caller, area), conversation: params.conversation, ...body, key: idempotencyKey(request), headers: request.headers })
      if (result.kind === 'refused') throw refusedNow(result, caller, area)
      return takenAs(result)
    },
  }),
  route({
    id: 'conversations.summary',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/summary',
    who: OWN,
    ...FEATURE,
    summary: 'What the agent hears in the place of the older messages, when a conversation is long: a summary that a model has written, and the numbers, amounts and days that a program has copied out of them. 404 with "no_such_summary": there is none, because it hears every message word for word.',
    params: ConversationPath,
    query: SummaryQuery,
    answer: WholeSummary,
    example: { answer: EXAMPLE_WHOLE_SUMMARY },
    async handle({ runtime, area, caller, params, query }) {
      const { id } = personOf(caller)
      const found = await runtime.conversations.summary(area, id, params.conversation, query.number)
      if (found) return found
      throw (await runtime.conversations.get(area, id, params.conversation)) ? noSuchSummary() : noSuchConversation(caller, area)
    },
  }),
  route({
    id: 'conversations.correct_summary',
    method: 'PUT',
    path: '/api/v1/areas/:area/conversations/:conversation/summary',
    who: OWN,
    ...FEATURE,
    summary: 'The person writes the summary anew, and the agent goes on from theirs with the next message. The one before stays, and the record names both. "instead": the number of the summary that is corrected. When a newer one has come in between, 409 with "summary_changed".',
    params: ConversationPath,
    body: z.strictObject({ /** One line for each point, at most about 8,000 characters. A line can end with the messages that it comes from: "(message 3)". */ text: z.string(), instead: z.int().min(1) }),
    errors: ['conflict'],
    answer: Summary,
    example: { body: { text: '- The invoice is INV-2026-119, and not INV-2026-118. (message 2)', instead: 2 }, answer: { ...EXAMPLE_SUMMARY, number: 3, by: 'person', isCorrected: true } },
    async handle({ runtime, area, caller, params, body }) {
      const done = await runtime.conversations.correctSummary(area, personOf(caller).id, params.conversation, body)
      if ('kind' in done) throw refusedNow(done, caller, area)
      return done
    },
  }),
  route({
    id: 'conversations.events',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/events',
    who: OWN,
    ...FEATURE,
    summary: 'What happens in a conversation, while it happens: the words of an answer as the model writes them, its tools, its sources, and its end.',
    params: ConversationPath,
    query: z.object({
      /** The number of the last event that the page has seen: `events` of the messages. The header Last-Event-ID counts before it. Without both, it begins with the answers that are on their way. */
      after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
      /** `stream`: an answer that stays open. `list`: what there is now, for a page that asks again and again because something on its way holds streams back. */
      as: z.enum(['stream', 'list']).default('stream'),
    }),
    answer: {
      own: 'As "stream", a text/event-stream that stays open for some minutes: each event has the "type" as its name, the "number" as its id, and as its data the JSON of one of the "events" below. An event "alive" comes at once and every 15 seconds. As "list", the JSON below.', type: 'text/event-stream',
      json: { 200: z.object({ events: z.array(TalkEvent), /** For `after` of the next request. */ last: z.int() }) },
    },
    example: { answer: { events: [{ type: 'turn.began', number: 1, turn: 1 }, { type: 'text', number: 2, turn: 1, from: 0, text: 'It was sent on 2 January' }, { type: 'text', number: 3, turn: 1, from: 24, text: ' and arrives tomorrow.' }, { type: 'turn.ended', number: 4, turn: 1, state: 'answered' }], last: 4 } },
    errors: ['too_many'],
    async handle({ runtime, request, area, caller, params, query }) {
      assertPerson(caller)
      const after = lastSeen(request) ?? query.after
      const follow: Follow = { areaId: area, personId: caller.id, conversation: params.conversation, ...(after !== undefined && { after }) }
      if (query.as === 'list') {
        const news = await runtime.live.since(follow)
        if (!news) throw noSuchConversation(caller, area)
        return Response.json({ events: news.frames.map(eventOf), last: news.last })
      }
      const stream = await runtime.streams.answer(request, caller, (out) => runtime.live.follow(follow, { send: (frames) => out.send(frames.map(streamed)), end: () => out.end() }), { isOn: () => hasFeature(runtime.settings, area, FEATURE.feature) })
      if (!stream) throw noSuchConversation(caller, area)
      return stream
    },
  }),
  route({
    id: 'conversations.stop',
    method: 'POST',
    path: '/api/v1/areas/:area/conversations/:conversation/stop',
    who: OWN,
    ...FEATURE,
    summary: 'Stops the answers that are on their way or wait in the line. What was shown of them stays. An action that has begun in another system comes to its end.',
    params: ConversationPath,
    body: z.strictObject({ /** Only the answer to this message of the person, by its `turn`. */ turn: z.int().min(1).max(1_000_000).optional() }),
    answer: z.object({ /** The answers that this has stopped. */ turns: z.array(z.int()) }),
    example: { body: {}, answer: { turns: [2] } },
    async handle({ runtime, area, caller, params, body }) {
      const turns = await runtime.conversations.stop(area, personOf(caller).id, params.conversation, body.turn)
      if (!turns) throw noSuchConversation(caller, area)
      return { turns }
    },
  }),
  route({
    id: 'conversations.again',
    method: 'POST',
    path: '/api/v1/areas/:area/conversations/:conversation/again',
    who: OWN,
    ...FEATURE,
    summary: 'Lets the last message be answered once more, when its answer has failed. What was done before is not done again.',
    params: ConversationPath,
    answer: Taken,
    example: { answer: { ...EXAMPLE_TAKEN, isNew: false } },
    errors: ['conflict'],
    async handle({ runtime, area, caller, params }) {
      const result = await runtime.conversations.again(area, talkerOf(caller, area), params.conversation)
      if (result.kind === 'refused') throw refusedNow(result, caller, area)
      return { conversation: result.conversation, turn: result.turn, run: result.runId, isNew: result.isNew }
    },
  }),
  route({
    id: 'conversations.export',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/export',
    who: OWN,
    ...FEATURE,
    summary: 'The whole conversation as a file, to take along: as JSON for programs, or as Markdown to read.',
    params: ConversationPath,
    query: z.object({ format: z.enum(['json', 'markdown']).default('json'), /** Of the words around the text in Markdown. */ language: z.enum(EXPORT_LANGUAGES).default('en') }),
    answer: { own: 'A file: JSON as below, or in Markdown a text with a heading for each message and its sources below it.', type: 'text/markdown', json: { 200: TalkFile } },
    example: { answer: { format: 'nexgile.conversation/v1', conversation: EXAMPLE_CONVERSATION, messages: EXAMPLE_MESSAGES.messages } },
    async handle({ runtime, requestId, area, caller, params, query }) {
      const found = await runtime.conversations.whole(area, personOf(caller).id, params.conversation)
      if (!found) throw noSuchConversation(caller, area)
      const file = (type: string, ending: string): Record<string, string> => ({ 'content-type': type, 'content-disposition': `attachment; filename="conversation-${params.conversation.replace(/[^\w.-]/g, '_')}.${ending}"` })
      if (query.format === 'markdown') {
        const { timeZone } = runtime.settings.areas.find(({ id }) => id === area)!
        return new Response(conversationAsMarkdown(found, { language: query.language, timeZone }), { headers: file('text/markdown; charset=utf-8', 'md') })
      }
      const talk = await inForm(TalkFile, { format: 'nexgile.conversation/v1', conversation: found.conversation, ...(found.deleted > 0 && { deleted: found.deleted }), messages: found.messages.map(messageOf), ...(found.heard.length > 0 && { heard: found.heard }), ...(found.sheets.length > 0 && { sheets: found.sheets }), ...(found.summary && { summary: found.summary }) }, runtime, { route: 'conversations.export', request: requestId })
      return new Response(`${JSON.stringify(talk, null, 2)}\n`, { headers: file('application/json', 'json') })
    },
  }),
  route({
    id: 'conversations.all',
    method: 'GET',
    path: '/api/v1/areas/:area/all-conversations',
    who: { kind: 'roles', roles: ['operator', 'auditor'] },
    ...FEATURE,
    summary: 'The conversations of everybody in the area, the one with the newest message first: who talks with which agent, in which state it is and what it costs, and nothing of what is said.',
    query: z.object({ ...LIST, /** The id of a person. */ person: Id.optional() }),
    answer: z.object({ conversations: z.array(Conversation.extend({ person: z.object({ id: z.string(), name: z.string().nullable() }) })), next: z.string().nullable(), /** The caller may read what is said, with `conversations.read`. */ mayRead: z.boolean() }),
    example: { answer: { conversations: [{ ...withoutTitle(EXAMPLE_CONVERSATION), person: { id: '0198a001-12aa-7b34-8c55-6d0e7f8a9b0c', name: 'Mia' } }], next: null, mayRead: false } },
    async handle({ runtime, area, caller, query: { person, ...filter } }) {
      const { page: all, last } = pageOf(await runtime.conversations.all(area, { ...filter, limit: filter.limit + 1, personId: person }), filter.limit)
      const names = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set(all.map(({ personId }) => personId))] }), 'conversations.names')
      return { conversations: all.map((one) => ({ ...one, person: { id: one.personId, name: names.people[one.personId] ?? null } })), next: last ? cursorOf(last.lastAt, last.id) : null, mayRead: mayReadTexts(runtime, area, caller) }
    },
  }),
  route({
    id: 'conversations.read',
    method: 'GET',
    path: '/api/v1/areas/:area/all-conversations/:conversation/messages',
    who: PEOPLE,
    ...FEATURE,
    summary: 'What was said in the conversation of somebody else, where the settings of the area allow it to a role of the caller ("conversations.textsFor"). Each look stands in the record of the area. What the area hides stays hidden.',
    params: ConversationPath,
    query: Page,
    answer: Messages,
    example: { answer: EXAMPLE_MESSAGES },
    async handle({ runtime, area, caller, params, query }) {
      assertMayRead(runtime, area, caller)
      const found = await runtime.conversations.messagesFor(area, personOf(caller), params.conversation, partAsked(query))
      if (!found) throw noSuchConversation(caller, area)
      return messagesOf(found)
    },
  }),
  route({
    id: 'conversations.read_summary',
    method: 'GET',
    path: '/api/v1/areas/:area/all-conversations/:conversation/summary',
    who: PEOPLE,
    ...FEATURE,
    summary: 'The summary of the older messages in the conversation of somebody else, by the same rules as their messages ("conversations.textsFor"). Each look stands in the record of the area. What the area hides stays hidden.',
    params: ConversationPath,
    query: SummaryQuery,
    answer: WholeSummary,
    example: { answer: EXAMPLE_WHOLE_SUMMARY },
    async handle({ runtime, area, caller, params, query }) {
      assertMayRead(runtime, area, caller)
      const found = await runtime.conversations.summaryFor(area, personOf(caller), params.conversation, query.number)
      if (found) return found
      throw (await runtime.conversations.all(area, { id: params.conversation })).length > 0 ? noSuchSummary() : noSuchConversation(caller, area)
    },
  }),
]

/** In a conversation that is there: that its agent does not talk with this person any more is no 404. */
export function refusedNow(refused: TalkRefused, caller: Caller, area: string): HttpError {
  if (refused.reason === 'no_such_conversation' && rolesOf(caller, area).size === 0) return noSuchArea()
  return refused.reason === 'no_such_agent' ? new HttpError('forbidden', refused.message, { reason: 'no_such_agent' }) : refusedTalk(refused)
}

function mayReadTexts({ settings }: Pick<Runtime, 'settings'>, area: string, caller: Caller): boolean {
  const roles = rolesOf(caller, area)
  return caller.kind === 'person' && (settings.areas.find(({ id }) => id === area)?.conversations.textsFor.some((role) => roles.has(role)) ?? false)
}

export function assertMayRead(runtime: Runtime, area: string, caller: Caller): void {
  if (!mayReadTexts(runtime, area, caller)) throw new HttpError('forbidden', 'What people and agents say to each other in this area is for these people alone, unless its settings name a role that may read it ("conversations.textsFor").')
}

function withoutTitle<T extends { title: unknown; titleBy: unknown }>({ title: _, titleBy: __, ...rest }: T): Omit<T, 'title' | 'titleBy'> {
  return rest
}
