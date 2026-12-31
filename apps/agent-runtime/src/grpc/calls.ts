/**
 * The calls of the gRPC interface (BLD-11), and the route behind each of them. A call does nothing by itself: `server.ts` makes the request of its
 * route out of it, and that goes the whole way of any other request. So there are no rights, limits or rules here that REST does not have.
 *
 * `scripts/proto.ts` writes `sdks/proto/nexgile/runtime/v1/runtime.proto` out of this table and the schemas of the routes. The messages of a call have
 * the fields of its route with the same names, as `caseKey` in JSON is `case_key` there.
 */

/** How a call goes on. `one`: a question and an answer. The others say in `server.ts` what they do. */
export type CallKind = 'one' | 'wait' | 'follow' | 'talk' | 'give' | 'take'

export interface Call {
  service: string
  name: string
  /** For whoever reads the .proto file. */
  says: string
  kind: CallKind
  /** `id` in the table of routes. */
  route: string
  /** The other routes that it asks on its way. What it takes and answers does not depend on them, unless `kind` says so. */
  also?: readonly string[]
  /** What it takes, as a message. Left out: `<name>Request`. */
  request?: string
  /** What it answers, as a message. */
  answer: string
  /** Takes `key`, and is one piece of work however often it is sent: the header Idempotency-Key of REST. */
  hasKey?: true
  /** Of the body, what this call always says. */
  fixed?: Readonly<Record<string, string>>
  /** Of the body, what means nothing for this call. */
  without?: readonly string[]
  /** Fields of the route that have another name here, because this call is about one kind of thing only. */
  named?: Readonly<Record<string, string>>
}

/** Fields that only a call has, and no route. */
export const OWN_FIELDS = {
  key: 'Your own name for this piece of work, such as "letter-104". When the answer got lost, send the same again with the same key: it is done once.',
  stop_with_call: 'Stops the run when you cancel this call or its deadline is over. Without it, only this answer ends, and the run goes on. A line that breaks stops nothing.',
  stop_talk_with_call: 'Stops the answer of the agent when you cancel this call or its deadline is over. Without it, the agent goes on, and `Talk` with the same key gives the answer again. A line that breaks stops nothing.',
  file: 'In the first message, in the place of `name`: goes on with this file after a break, together with `received`.',
  received: 'With `file`: how much of it is here already, as `GetFile` says it. `data` begins behind it.',
  no_answer: 'Says that the person does not answer what a business system asks. Then leave `answer` out.',
  data: 'The next bytes, at most 4 MB in a message.',
} as const

export const CALLS: readonly Call[] = [
  { service: 'Runs', name: 'Start', kind: 'one', route: 'runs.start', answer: 'Started', hasKey: true, says: 'Starts a run of a workflow. It answers at once. `run_id` is the number of the run.' },
  { service: 'Runs', name: 'Get', kind: 'one', route: 'runs.get', request: 'GetRunRequest', answer: 'Run', says: 'How a run stands.' },
  { service: 'Runs', name: 'Wait', kind: 'wait', route: 'runs.get', also: ['runs.events'], answer: 'Run', says: 'Waits until a run is over, and says how it ended. When your deadline comes first, the run goes on: call again.' },
  { service: 'Runs', name: 'List', kind: 'one', route: 'runs.list', request: 'ListRunsRequest', answer: 'RunPage', says: 'The runs of an area, the newest first.' },
  { service: 'Runs', name: 'Follow', kind: 'follow', route: 'runs.events', answer: 'Event', says: 'What happens in a run, from its first event to its last one, each once and in its order. After a break, send the `number` of the last one as `after`.' },
  { service: 'Runs', name: 'FollowArea', kind: 'follow', route: 'events.follow', answer: 'Event', says: 'What happens in all runs that you have started, from now on. After a break, send the `place` of the last message as `after`. A message of the type "alive" has only a place: the first one says from where you follow.' },
  { service: 'Runs', name: 'Stop', kind: 'one', route: 'stops.set', fixed: { covers: 'run' }, without: ['allowsReserve'], named: { id: 'run' }, answer: 'Stopped', says: 'Stops a run, as the button in the Console does, with a reason for the record.' },
  { service: 'Runs', name: 'GiveFile', kind: 'give', route: 'files.begin', request: 'FilePart', also: ['files.go_on', 'files.get'], answer: 'File', says: 'Gives a file with which a run will begin, in pieces of up to 4 MB. The first message says what comes, the others have `data`. The answer has the `id` for the input of the start.' },
  { service: 'Runs', name: 'GetFile', kind: 'one', route: 'files.get', answer: 'File', says: 'What a file is, and how much of it is here.' },
  { service: 'Runs', name: 'Files', kind: 'one', route: 'runs.files', request: 'ListFilesRequest', answer: 'RunFiles', says: 'The files of a run: those that were given, and those that it has made.' },
  { service: 'Runs', name: 'TakeFile', kind: 'take', route: 'files.content', answer: 'FileData', says: 'A file itself, in pieces.' },
  { service: 'Decisions', name: 'List', kind: 'one', route: 'inbox.list', request: 'ListDecisionsRequest', answer: 'Inbox', says: 'What waits for you: approvals and questions.' },
  { service: 'Decisions', name: 'GetQuestion', kind: 'one', route: 'questions.get', answer: 'Question', says: 'A question that a run asks a person, with the fields that the answer takes.' },
  { service: 'Decisions', name: 'Answer', kind: 'one', route: 'questions.answer', answer: 'Answered', says: 'Answers a question, in the name of the person whose token came with the call.' },
  { service: 'Decisions', name: 'GiveFile', kind: 'give', route: 'questions.add_file', request: 'AnswerFilePart', answer: 'AnswerFile', says: 'Keeps a file for a field of a question, in pieces. The answer has its `id` for `answer` of `Answer`.' },
  { service: 'Decisions', name: 'GetApproval', kind: 'one', route: 'approvals.get', answer: 'Approval', says: 'What somebody is asked to approve, with everything that they have to see before.' },
  { service: 'Decisions', name: 'Decide', kind: 'one', route: 'approvals.decide', answer: 'Decided', says: 'Says yes or no to an approval, in the name of the person whose token came with the call.' },
  { service: 'Conversations', name: 'Talk', kind: 'talk', route: 'conversations.send', also: ['conversations.begin', 'conversations.events', 'conversations.messages', 'conversations.stop'], hasKey: true, answer: 'TalkPart', says: 'Says something to an agent, and gives the answer while it is written. Without `conversation`, it begins one with `package` and `agent`.' },
  { service: 'Conversations', name: 'Get', kind: 'one', route: 'conversations.get', request: 'GetConversationRequest', answer: 'Conversation', says: 'One of your conversations, without its messages.' },
  { service: 'Conversations', name: 'Stop', kind: 'one', route: 'conversations.stop', request: 'StopTalkRequest', answer: 'TalkStopped', says: 'Stops the answers that are on their way. What was said of them stays.' },
  { service: 'Conversations', name: 'End', kind: 'one', route: 'conversations.end', request: 'EndTalkRequest', answer: 'TalkEnded', says: 'Ends a conversation: it takes no message any more, and can still be read.' },
  { service: 'Knowledge', name: 'List', kind: 'one', route: 'knowledge_bases.list', request: 'ListKnowledgeRequest', answer: 'KnowledgeBases', says: 'The knowledge bases of an area that you may use.' },
  { service: 'Knowledge', name: 'Search', kind: 'one', route: 'knowledge_bases.search', answer: 'Found', says: 'Searches a knowledge base, and shows only what you may read.' },
  { service: 'Knowledge', name: 'SearchGroup', kind: 'one', route: 'knowledge_groups.search', answer: 'GroupFound', says: 'Searches several knowledge bases at once.' },
]

/** What each service is for. */
export const SERVICES: Readonly<Record<string, string>> = {
  Runs: 'Runs of workflows: start one, wait for it, hear what happens in it, stop it, and give it files.',
  Decisions: 'What a person decides or answers. A call comes in the name of a person: with their token of your sign-in service, and never with an access key.',
  Conversations: 'Talks with an agent. A call comes in the name of a person, as with `Decisions`.',
  Knowledge: 'Searches in the knowledge bases of an area.',
}

export const PACKAGE = 'nexgile.runtime.v1'
/** The .proto file, in the folders in which compilers look for it. */
export const PROTO_FILE = 'nexgile/runtime/v1/runtime.proto'
export const methodPath = ({ service, name }: Pick<Call, 'service' | 'name'>): string => `/${PACKAGE}.${service}/${name}`
