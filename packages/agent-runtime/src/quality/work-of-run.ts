/**
 * What an agent has done in a run that is over, for those who judge it (QUA-2): what it was given, what it wrote, what its tools said, and which
 * models worked for it. All of it is read from the record and the steps, with the signs of what the area hides. The run hears nothing of it.
 */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { type AgentPackage, agentOfStep, walkSteps } from '@nexgile/agent-spec/schema'
import { textOfSummary } from '../agent-step/index.ts'
import { type CaseFiles, filesOf } from '../agent-step/input-files.ts'
import type { ContentChecks, Json, JsonObject, RunEvent } from '../contracts/index.ts'
import type { StoredChatTurns } from '../conversations/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { answerIn, evidenceOf, filesOpened, type SeenStep, textsOf, withoutAttempt } from '../evals/evidence.ts'
import type { Evidence, GivenFiles } from '../evals/index.ts'
import type { ChatTurn } from '../interpreter/index.ts'
import { readCaseKey, type RuntimeKeys, type StoredRunRecord } from '../record/index.ts'
import { getRun, getSummary, getTurnOfRun, isRunDeleted, type Kept, listSteps, type RunToJudgeRow, type Store } from '../store/index.ts'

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
  shown: { input: Json; output: Json; /** The input without what the agent said itself before, in a conversation. */ given?: Json }
  output: Json
}
export interface WorkOfAgent {
  /** What this agent was given, and what it wrote. */
  agent: Sides
  /** The same of the whole workflow. Null in a conversation: there it is the same. */
  workflow: Sides | null
  /** Of this agent, with its helpers. The steps are those of the whole run. */
  evidence: Evidence
  files: GivenFiles
}

/** Null: there is nothing to judge, because the data of the run is deleted, or the agent has written nothing in it. */
export async function workOfAgent(pkg: AgentPackage, { runId, caseId, workflow, agent, releaseDigest, package: packageName }: RunToJudgeRow, areaId: string, options: WorkOptions, signal: AbortSignal): Promise<WorkOfAgent | null> {
  const { store, keys, record, content } = options
  const scope = { areaId, caseId, runId, releaseDigest, package: packageName, workflow }
  const read = await store.inArea(areaId, async (tx) => ({ isDeleted: await isRunDeleted(tx, runId), run: await getRun(tx, runId), steps: await listSteps(tx, runId), key: await readCaseKey(keys, tx, { areaId, caseId }), turn: chatAgentOf(workflow) === null ? null : await getTurnOfRun(tx, runId) }), 'quality.work')
  const { isDeleted, run, key, turn } = read
  if (isDeleted || !run || key === null) return null
  const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : await store.load(areaId, kept))
  const reveal = async (value: Json): Promise<Json> => (await content.reveal({ areaId, caseId, value })).value

  const agents = new Map<string, string>()
  if (Object.hasOwn(pkg.workflows, workflow)) walkSteps(pkg.workflows[workflow]!, (step) => void (agentOfStep(step) !== null && agents.set(step.id, agentOfStep(step)!)))
  // a step that a person let go again has a row for each attempt, and the last one counts
  const last = new Map(read.steps.map((step) => [step.key, step]))
  const steps = await Promise.all([...last.values()].map(async ({ key, step, kind, state, input, output }): Promise<SeenStep> => {
    const loaded = await load(output)
    const answer = answerIn(kind, loaded)
    return { key, agent: answer && (agents.get(step) ?? step), isDone: state === 'done', input: await load(input), output: answer ? answer.answer : loaded }
  }))
  const events: RunEvent[] = []
  for await (const { event } of record.each({ areaId, runId })) if (event.type !== 'newer') events.push(event)
  const all = evidenceOf([{ steps, events }])
  // it can have worked several times, for each letter of a list for example: the last one stands for them
  const work = all.agents.findLast((one) => one.agent === agent)
  if (!work) return null
  const isOfIt = (step: string): boolean => {
    const at = withoutAttempt(step)
    return at === work.step || at.startsWith(`${work.step}/`)
  }
  const own = evidenceOf([{ steps: steps.filter((step) => isOfIt(step.key)), events: events.filter((event) => !('step' in event) || typeof event.step !== 'string' || isOfIt(event.step)) }])
  const evidence: Evidence = { ...own, steps: all.steps, agents: [work], files: await filesOpened(own, [{ caseId, events }], areaId, options.files, signal) }

  if (turn) {
    const place = { areaId, runId }
    const answer = turn.answered && (await new TalkTexts(store.objects).openAnswer(place, key, turn.answered))
    // the area has answered it by itself, or nobody can read the words any more
    if (!answer || (answer as { by?: 'area' }).by === 'area') return null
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
    return { agent: { shown: { input, given, output: answer.text }, output: await reveal(answer.text) }, workflow: null, evidence: { ...evidence, agents: [{ ...work, input, output: answer.text }] }, files: await textsOf(words.files, scope, options.files, signal) }
  }
  const shown = { input: await load(run.input), output: await load(run.output) }
  return {
    agent: { shown: { input: work.input, output: work.output }, output: await reveal(work.output) },
    workflow: { shown, output: await reveal(shown.output) },
    evidence,
    files: await textsOf(filesOf(Object.hasOwn(pkg.agents, agent) ? pkg.agents[agent]!.input : undefined, work.input), scope, options.files, signal),
  }
}

/** What stood in the place of the older messages of a long conversation (CHT-5). Null: it is deleted. */
async function summaryOf({ store }: WorkOptions, { areaId }: { areaId: string }, key: Uint8Array, conversation: string, number: number): Promise<string | null> {
  const row = await store.inArea(areaId, (tx) => getSummary(tx, conversation, number), 'quality.summary')
  const holds = row && (await new TalkTexts(store.objects).openSummary({ areaId, runId: row.runId }, key, row.body))
  return holds && textOfSummary(holds)
}
