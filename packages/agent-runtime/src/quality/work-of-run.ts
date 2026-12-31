/**
 * What an agent has done in a run that is over, for those who judge it (QUA-2): what it was given, what it wrote, what its tools said, and which
 * models worked for it. Of a single call of a tool, the same with the call that is judged (EVA-3). All of it is read from the record and the steps,
 * with the signs of what the area hides. The run hears nothing of it.
 */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { type AgentPackage, agentOfStep, walkSteps } from '@nexgile/agent-spec/schema'
import { factsOf, type SeenMessage, titleOfCall } from '@nexgile/agent-spec/judges'
import { textOfSummary, withoutSigns } from '../agent-step/index.ts'
import { type CaseFiles, filesOf } from '../agent-step/input-files.ts'
import type { ContentChecks, Json, JsonObject, RunEvent } from '../contracts/index.ts'
import type { StoredChatTurns } from '../conversations/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { answerIn, evidenceOf, filesOpened, type SeenRun, type SeenStep, textsOf, withoutAttempt } from '../evals/evidence.ts'
import type { Evidence, GivenFiles } from '../evals/index.ts'
import { eventsOf, lineOfStep, type Lines, tookOf, tookOfCall } from '../evals/work.ts'
import type { ChatTurn } from '../interpreter/index.ts'
import { readCaseKey, type RuntimeKeys, type StoredRunRecord } from '../record/index.ts'
import { getRun, getSummary, getTurnOfRun, isRunDeleted, type Kept, listSteps, type RunRow, type Store, type TurnOfRun, type WorkToJudge } from '../store/index.ts'

export interface WorkOptions {
  store: Store
  keys: RuntimeKeys
  record: Pick<StoredRunRecord, 'each'>
  files: CaseFiles
  chats: Pick<StoredChatTurns, 'before' | 'words'>
  content: Pick<ContentChecks, 'reveal'>
}

/** With `shown`, a model and a person may read it. `real` has the true values, for a judge that is a program. */
export interface Sides {
  shown: { input: Json; output: Json; /** The input without what the agent said itself before, in a conversation. */ given?: Json; /** Of a whole conversation: what the agent alone said. */ said?: Json; /** What a program looks at, where that is not the output. */ checked?: Json; /** Judged is this call alone: its number among all of them, beginning with 1. */ call?: number }
  output: Json
}
export interface WorkOfAgent {
  /** What this agent was given, and what it wrote. */
  agent: Sides
  /** The same of the whole workflow. Null in a conversation, where it is the same, and of a single call. */
  workflow: Sides | null
  /** Of this agent, with its helpers. The steps are those of the whole run. */
  evidence: Evidence
  files: GivenFiles
}

/** A run as it is in the store, with its values and its record. */
export interface ReadRun {
  run: RunRow
  key: Uint8Array
  /** What a person wrote and what the agent answered, when the run is the answer to a message. */
  turn: TurnOfRun | null
  steps: SeenStep[]
  events: RunEvent[]
  lines: Lines
}
/** Null: its data is deleted. */
export async function readRun(pkg: AgentPackage, { runId, caseId, workflow }: Pick<WorkToJudge, 'runId' | 'caseId' | 'workflow'>, areaId: string, { store, keys, record }: WorkOptions): Promise<ReadRun | null> {
  const read = await store.inArea(areaId, async (tx) => ({ isDeleted: await isRunDeleted(tx, runId), run: await getRun(tx, runId), steps: await listSteps(tx, runId), key: await readCaseKey(keys, tx, { areaId, caseId }), turn: chatAgentOf(workflow) === null ? null : await getTurnOfRun(tx, runId) }), 'quality.work')
  const { isDeleted, run, key, turn } = read
  if (isDeleted || !run || key === null) return null
  const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : await store.load(areaId, kept))

  const agents = new Map<string, string>()
  if (Object.hasOwn(pkg.workflows, workflow)) walkSteps(pkg.workflows[workflow]!, (step) => void (agentOfStep(step) !== null && agents.set(step.id, agentOfStep(step)!)))
  // a step that a person let go again has a row for each attempt, and the last one counts
  const last = new Map(read.steps.map((step) => [step.key, step]))
  const steps = await Promise.all([...last.values()].map(async ({ key, step, kind, state, input, output }): Promise<SeenStep> => {
    const loaded = await load(output)
    const answer = answerIn(kind, loaded)
    return { key, agent: answer && (agents.get(step) ?? step), isDone: state === 'done', input: await load(input), output: answer ? answer.answer : loaded }
  }))
  return { run, key, turn, steps, ...(await eventsOf(record.each({ areaId, runId }))) }
}

/** One piece of work of an agent: the step in which it worked. */
type Piece = Pick<Evidence['agents'][number], 'step' | 'agent' | 'input' | 'output'>
/** The piece in which this was asked, also when it failed later: the step of the agent, of a helper or of a planner whose worker asked. */
function pieceOf({ steps, events }: Pick<ReadRun, 'steps' | 'events'>, asked: string): Piece | null {
  const at = withoutAttempt(asked)
  const helpers = events.flatMap((event): Piece[] => (event.type === 'helper.asked' ? [{ step: event.step, agent: event.helper, input: event.input, output: null }] : []))
  const all = [...steps.flatMap(({ key, agent, input, output }): Piece[] => (agent === null ? [] : [{ step: withoutAttempt(key), agent, input, output }])), ...helpers].filter(({ step }) => at === step || at.startsWith(`${step}/`))
  return all.length === 0 ? null : all.reduce((longest, one) => (one.step.length >= longest.step.length ? one : longest))
}

/** Null: there is nothing to judge, because the data of the run is deleted, or the agent has written nothing in it. `event`: judged is the call that was asked at this line of the record. */
export async function workOfAgent(pkg: AgentPackage, { runId, caseId, workflow, agent, releaseDigest, package: packageName, event: line }: Pick<WorkToJudge, 'runId' | 'caseId' | 'workflow' | 'agent' | 'releaseDigest' | 'package' | 'event'>, areaId: string, options: WorkOptions, signal: AbortSignal): Promise<WorkOfAgent | null> {
  const { store, content } = options
  const scope = { areaId, caseId, runId, releaseDigest, package: packageName, workflow }
  const read = await readRun(pkg, { runId, caseId, workflow }, areaId, options)
  if (!read) return null
  const { run, key, turn, steps, events, lines } = read
  const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : await store.load(areaId, kept))
  const reveal = async (value: Json): Promise<Json> => (await content.reveal({ areaId, caseId, value })).value

  const asked = line === null ? null : events.find((event) => event.type === 'action.asked' && lines.get(event)?.number === line)
  if (line !== null && asked?.type !== 'action.asked') return null
  const all = evidenceOf([{ id: runId, lines, steps, events }])
  // it can have worked several times, for each letter of a list for example: the last one stands for them
  const work = asked?.type === 'action.asked' ? pieceOf(read, asked.step) : all.agents.findLast((one) => one.agent === agent)
  if (!work) return null
  const isOfIt = (step: string): boolean => {
    const at = withoutAttempt(step)
    return at === work.step || at.startsWith(`${work.step}/`)
  }
  const ofIt: SeenRun = { id: runId, lines, steps: steps.filter((step) => isOfIt(step.key)), events: events.filter((event) => !('step' in event) || typeof event.step !== 'string' || isOfIt(event.step)) }
  const { tookMs: ofRun, ...own } = evidenceOf([ofIt], pkg)
  // in a workflow, the time of this agent alone
  const tookMs = asked?.type === 'action.asked' ? tookOfCall({ events, lines }, asked.requestKey) : turn ? ofRun : tookOf(ofIt, work.step)
  const evidence: Evidence = { ...own, ...(tookMs !== undefined && { tookMs }), ...(all.ended && { ended: all.ended }), steps: all.steps, agents: [work], files: await filesOpened(own, [{ caseId, events }], areaId, options.files, signal) }
  // of one call, a program looks at what the agent gave to the tool
  const number = line === null ? 0 : (own.calls ?? []).findIndex((call) => call.event === line) + 1
  if (line !== null && number === 0) return null
  const sidesOf = async (shown: Sides['shown']): Promise<Sides> => {
    if (number === 0) return { shown, output: await reveal(shown.output) }
    const { input } = own.calls![number - 1]!
    return { shown: { ...shown, checked: input, call: number }, output: await reveal(input) }
  }

  if (turn) {
    const place = { areaId, runId }
    const answer = turn.answered && (await new TalkTexts(store.objects).openAnswer(place, key, turn.answered))
    // the area has answered it by itself, or nobody can read the words any more. A call was made all the same when there was no answer
    if (answer ? (answer as { by?: 'area' }).by === 'area' : line === null || turn.answered) return null
    const ref = (await load(run.input)) as unknown as ChatTurn
    // what the agent has heard, and not what an answer today would hear: the summary of the older messages has grown since then
    const heard = events.findLast((event) => event.type === 'conversation.heard')
    const history = { last: ref.turn - (heard?.from ?? 1), older: 'left_out' as const }
    const words = await options.chats.words(scope, ref, await options.chats.before(scope, ref, history), { history, key: 'quality' })
    if (!words) return null
    const { message } = words
    const summary = heard?.summary?.number ? await summaryOf(options, scope, key, ref.conversation, heard.summary.number) : null
    const inputWith = (history: typeof message.history): JsonObject => ({ message: message.text, ...(summary !== null && { summary_of_earlier_messages: summary }), ...(heard?.leftOut && { not_heard: `Of the messages ${heard.leftOut.from} to ${heard.leftOut.to} the agent has heard nothing, or their numbers alone.` }), ...(history.length > 0 && { before: history.map(({ by, text }) => ({ by, text })) }) })
    // on what an earlier answer rested, when somebody looked: it is a source of this one too
    const earlier = (message.shown ?? []).flatMap(({ passages, sources }): Json[] => passages.map(({ source, place, quote }) => ({ source: sources[source]!.title, ...(place !== '' && { place }), text: quote })))
    const input = inputWith(message.history)
    const given = { ...inputWith(message.history.filter(({ by }) => by === 'person')), ...(earlier.length > 0 && { read_for_earlier_answers: earlier }) }
    // the agent has heard the last messages word for word, and whoever asks what it still knows looks at all of them
    const all = heard && heard.from > 1 ? { last: ref.turn - 1, older: 'left_out' as const } : null
    const whole = all && (await options.chats.words(scope, ref, await options.chats.before(scope, ref, all), { history: all, key: 'quality' }))
    const said = (whole ?? words).message.history
    const did = [...new Set((own.calls ?? []).map(titleOfCall))]
    const talk: SeenMessage[] = [...said.map(({ by, text }) => ({ by, text: withoutSigns(text) })), { by: 'person', text: message.text }, { by: 'agent', text: answer ? withoutSigns(answer.text) : NO_ANSWER, ...(did.length > 0 && { did }), ...lineOfStep(ofIt, work.step) }]
    const calls = (own.calls ?? []).map((call) => ({ ...call, message: said.length + 1 }))
    const output = answer ? answer.text : null
    return { agent: await sidesOf({ input, given, output }), workflow: null, evidence: { ...evidence, talk, calls, agents: [{ ...work, input, output }] }, files: await textsOf(words.files, scope, options.files, signal) }
  }
  const shown = { input: await load(run.input), output: await load(run.output) }
  return {
    agent: await sidesOf({ input: work.input, output: work.output }),
    workflow: line === null ? { shown, output: await reveal(shown.output) } : null,
    // an agent in the middle gets a part of the case, and the rest is known all the same
    evidence: { ...evidence, facts: factsOf(shown.input, []) },
    files: await textsOf(filesOf(Object.hasOwn(pkg.agents, agent) ? pkg.agents[agent]!.input : undefined, work.input), scope, options.files, signal),
  }
}

/** What a judge reads in the place of an answer that is not there. */
export const NO_ANSWER = '(There was no answer.)'

/** What stood in the place of the older messages of a long conversation (CHT-5). Null: it is deleted. */
async function summaryOf({ store }: WorkOptions, { areaId }: { areaId: string }, key: Uint8Array, conversation: string, number: number): Promise<string | null> {
  const row = await store.inArea(areaId, (tx) => getSummary(tx, conversation, number), 'quality.summary')
  const holds = row && (await new TalkTexts(store.objects).openSummary({ areaId, runId: row.runId }, key, row.body))
  return holds && textOfSummary(holds)
}
