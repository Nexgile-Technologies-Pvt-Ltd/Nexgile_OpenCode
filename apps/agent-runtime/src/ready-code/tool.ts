/**
 * What a workflow or an agent does as a tool over MCP (TLK-3). A call begins a run by the same way as a start over REST, or says something in a conversation as
 * its person does in the Console, so the limits, the approvals, the checks of the content and the record are the same. docs/agents/ready-code.md
 */
import { CHOICES_HEADER, choicesInHeader, type NamedChoices, NO_CHOICES_IN_HEADER } from '@nexgile/agent-runtime/connection-choices'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type ReadyServer, type ReadyTool, type ToolAnswer } from '@nexgile/agent-runtime/ready-tool'
import { listEndsOfRuns, type RunSummary } from '@nexgile/agent-runtime/store'
import { type AgentPackage, jsonSchemaOf } from '@nexgile/agent-spec/schema'
import { answerIn, partsOf, WAITS_FOR, waitsOf } from '../asked/tasks.ts'
import type { Caller, KeyCaller, PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { RouteContext } from '../http/routes.ts'
import { beginRun, idempotencyKey } from '../routes/starts.ts'
import { readEnd } from '../runs/end-of-run.ts'
import { isOver } from '../runs/follow.ts'
import { whenEnough } from '../runs/following.ts'
import { rolesOf, runsOf } from '../runs/may-see.ts'
import { placeOfWork } from '../runs/work-of.ts'
import { startByHand } from './grant.ts'

/** The tools beside the one that does the work. An id of a package has no underscore, so no workflow and no agent is called like this. */
export const RUN_TOOL = 'state_of_run'
export const ANSWER_TOOL = 'state_of_answer'
/** So long a call waits for the end. It is below the time after which the server of the tools answers by itself. */
const WAIT_MS = 20_000
/** A longer result is for the interface for programs. */
const LARGEST_RESULT = 1_000_000

type Context = Pick<RouteContext, 'runtime' | 'request' | 'area'>
export interface ToolPlace {
  pkg: AgentPackage
  /** The id of the workflow or of the agent. */
  id: string
}

const done = (answer: JsonObject): ToolAnswer => ({ answer, isError: false })
const refused = (code: string, message: string, more: JsonObject = {}): ToolAnswer => ({ answer: { state: 'refused', code, message, ...more }, isError: true })
/** What a route answers with an error, a tool says in its result: a model reads only that. */
const orRefused = (work: () => Promise<ToolAnswer>): Promise<ToolAnswer> => work().catch((error: unknown) => {
  if (!(error instanceof HttpError)) throw error
  const { fields, reason } = error.more
  return refused(reason ?? error.code, error.message, fields ? { fields: fields.map(({ field, message }) => ({ field, message })) } : {})
})
const textIn = (input: JsonObject, name: string): string => (typeof input[name] === 'string' ? input[name] : '')
const wordsOf = (own: string | undefined, pkg: AgentPackage): string => (own ?? pkg.manifest.description).trim()

// ── a workflow ────────────────────────────────────────────────────────────

/** `number`: of the run that they have asked for. `run`: the one that does its work now. */
interface Seen {
  number: string
  run: RunSummary
  waits: string | null
}

/** The run as this caller sees it. Null: it is none of theirs. */
async function lookAt({ runtime, area }: Context, caller: Caller, { pkg, id }: ToolPlace, run: string): Promise<Seen | null> {
  // after a stop, another run can go on with its work: whoever asks has this number, and no other
  const found = (await runtime.store.inArea(area, (tx) => placeOfWork(tx, run, 'all', runsOf(caller, area)), 'ready_tool.run'))?.run
  if (!found || found.package !== pkg.manifest.name || found.workflow !== id) return null
  const [first] = isOver(found.state) ? [] : ((await waitsOf(runtime, area, [{ worksIn: found.id, state: found.state }])).get(found.id) ?? [])
  return { number: run, run: found, waits: first ? WAITS_FOR[first.about] : null }
}

async function saidOfRun(ctx: Context, caller: Caller, { number, run, waits }: Seen): Promise<ToolAnswer> {
  const { runtime, area } = ctx
  const { id, state, error } = run
  if (!isOver(state)) {
    return done({ state: 'working', run: number, ...(waits !== null && { waitsFor: waits }), message: `This is not done yet${waits === null ? '' : `: it waits ${waits}`}. Ask with ${RUN_TOOL} later, not more often than once a minute, and do not begin it again.` })
  }
  const end = (await runtime.store.inArea(area, (tx) => listEndsOfRuns(tx, [id]), 'ready_tool.end')).get(id)
  // it is a run of this caller: a program reads of it what a caller over A2A reads of its task
  const reader: Caller = caller.kind === 'access_key' ? ({ ...caller, role: 'operator', program: null } satisfies KeyCaller) : caller
  const read = end && (await readEnd(runtime, { area, run: id, end, reader, mostBytes: LARGEST_RESULT }))
  const said = read?.said ?? null
  if (state !== 'done') return { answer: { state: state === 'canceled' ? 'canceled' : 'failed', run: number, ...(error && { code: error.code }), message: said?.message ?? 'The work ended without a result. The people who look after it here can see why.' }, isError: true }
  return done({
    state: 'done', run: number, ...(said && { result: said.result, ...(said.message !== null && { message: said.message }) }),
    ...(read?.values === 'shown' ? { output: read.output } : read?.hasOutput && { withoutOutput: read.values }),
  })
}

/** Never a field of the tool: the program around the agent chooses, and the agent does not (docs/agents/connection-choices.md). */
function chosenIn({ headers }: Request): NamedChoices | undefined {
  const chosen = choicesInHeader(headers.get(CHOICES_HEADER))
  if (chosen === null) throw new HttpError('bad_request', NO_CHOICES_IN_HEADER, { reason: 'choice_wrong' })
  return chosen
}

/** A tool has no field for it, so it takes the first start that is for this caller, as over A2A. Undefined: there is none, and the start says why. */
function startFor(caller: Caller, area: string, { pkg, id }: ToolPlace): string | undefined {
  return caller.kind === 'person' ? startByHand(rolesOf(caller, area), pkg, id) : pkg.workflows[id]!.triggers.find(({ kind }) => kind === 'api')?.id
}

function toolsOfWorkflow(ctx: Context, caller: Exclude<Caller, { kind: 'nobody' }>, place: ToolPlace): ReadyTool[] {
  const { runtime, request, area } = ctx
  const { title, description, input } = place.pkg.workflows[place.id]!
  const wait = (run: string) => whenEnough(runtime, { area, run }, { look: () => lookAt(ctx, caller, place, run), isEnough: (seen) => seen === null || isOver(seen.run.state) || seen.waits !== null, longestMs: WAIT_MS, signal: request.signal })
  const noRun = (): ToolAnswer => refused('not_found', 'There is no such run, or it is not one of yours.')
  return [
    {
      name: place.id, title, isReadOnly: false,
      description: `${wordsOf(description, place.pkg)} It begins the work and gives the result, or says that a person has to do something first.`,
      input: jsonSchemaOf(input),
      call: (given) => orRefused(async () => {
        const { runId } = await beginRun({ runtime, request, caller, area, params: { workflow: place.id } }, { input: given, connections: chosenIn(request), package: place.pkg.manifest.name, trigger: startFor(caller, area, place), ...(caller.kind === 'person' && { inMyName: true }) })
        const seen = await wait(runId)
        return seen ? await saidOfRun(ctx, caller, seen) : noRun()
      }),
    },
    {
      name: RUN_TOOL, title: 'How a run stands', isReadOnly: true,
      description: `Says how a run stands that an earlier answer of "${place.id}" named, and gives its result when it is done. Ask at most once a minute.`,
      input: { type: 'object', properties: { run: { type: 'string', description: 'The "run" of the earlier answer.' } }, required: ['run'], additionalProperties: false },
      call: async (given) => {
        const seen = await lookAt(ctx, caller, place, textIn(given, 'run'))
        return seen ? await saidOfRun(ctx, caller, seen) : noRun()
      },
    },
  ]
}

// ── an agent with which people talk ───────────────────────────────────────

export interface Speaker {
  person: PersonCaller
  /** The key that speaks for them. Null: they do it themselves. */
  throughKey: string | null
}

async function saidInTalk({ runtime, area }: Context, { person, conversation, turn }: { person: PersonCaller; conversation: string; turn: number }): Promise<{ isEnough: boolean; answer: ToolAnswer }> {
  const place = { conversation, turn }
  const said = await answerIn(runtime, area, { person: person.id, ...place })
  if (said === null) return { isEnough: true, answer: refused('not_found', 'There is no such answer, or it is not in a conversation of yours.') }
  if (said.state === 'answered') {
    const { text, data } = partsOf(said)
    return { isEnough: true, answer: done({ state: 'answered', ...place, text, ...(data !== null && data) }) }
  }
  if (said.state === 'failed' || said.state === 'stopped') return { isEnough: true, answer: { answer: { state: said.state, ...place, message: said.problem?.message ?? 'This answer was stopped.' }, isError: true } }
  const isAsked = said.state === 'waits' || said.state === 'held'
  const message = isAsked ? `The agent waits for a person here. Ask with ${ANSWER_TOOL} later, not more often than once a minute.` : `The agent still writes. Ask with ${ANSWER_TOOL} in a moment, and do not send the message again.`
  return { isEnough: isAsked, answer: done({ state: 'working', ...place, message }) }
}

function toolsOfAgent(ctx: Context, { person, throughKey }: Speaker, { pkg, id }: ToolPlace): ReadyTool[] {
  const { runtime, request, area } = ctx
  const { title, description } = pkg.agents[id]!
  return [
    {
      name: id, title, isReadOnly: false,
      description: `${wordsOf(description, pkg)} Send it one message and it answers. To go on with what was said, give the "conversation" of its last answer.`,
      input: {
        type: 'object', required: ['message'], additionalProperties: false,
        properties: { message: { type: 'string', description: 'What to say to the agent.' }, conversation: { type: 'string', description: 'The "conversation" of an earlier answer. Leave it out to begin a new one.' } },
      },
      call: async (given) => {
        const conversation = textIn(given, 'conversation')
        const common = { areaId: area, person: { id: person.id, roles: rolesOf(person, area) }, text: textIn(given, 'message'), key: idempotencyKey(request), headers: request.headers, ...(throughKey !== null && { throughKey }) }
        // a conversation with another agent is not one of this tool
        const known = conversation === '' ? null : await runtime.conversations.get(area, person.id, conversation)
        if (conversation !== '' && (known?.package !== pkg.manifest.name || known.agent !== id)) return refused('no_such_conversation', 'There is no such conversation with this agent. Leave "conversation" out to begin a new one.')
        const taken = await (known === null ? runtime.conversations.begin({ ...common, package: pkg.manifest.name, agent: id, connections: chosenIn(request) }) : runtime.conversations.send({ ...common, conversation }))
        if (taken.kind === 'refused') return refused(taken.reason, taken.say ?? taken.message)
        const place = { person, conversation: taken.conversation, turn: taken.turn }
        return (await whenEnough(runtime, { area, run: taken.runId }, { look: () => saidInTalk(ctx, place), isEnough: (seen) => seen.isEnough, longestMs: WAIT_MS, signal: request.signal })).answer
      },
    },
    {
      name: ANSWER_TOOL, title: 'How an answer stands', isReadOnly: true,
      description: `Gives an answer of "${id}" that was not ready when it was asked. Ask at most once a minute.`,
      input: {
        type: 'object', required: ['conversation', 'turn'], additionalProperties: false,
        properties: { conversation: { type: 'string', description: 'The "conversation" of the earlier answer.' }, turn: { type: 'integer', description: 'The "turn" of the earlier answer.' } },
      },
      call: async ({ conversation, turn }) => {
        if (typeof conversation !== 'string' || typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 1) return refused('bad_input', 'Give the "conversation" and the "turn" of the earlier answer.')
        const known = await runtime.conversations.get(area, person.id, conversation)
        if (known?.package !== pkg.manifest.name || known.agent !== id) return refused('not_found', 'There is no such answer, or it is not in a conversation of yours.')
        return (await saidInTalk(ctx, { person, conversation, turn })).answer
      },
    },
  ]
}

const INSTRUCTIONS = [
  'Every answer has a "state". "done" or "answered": here is the result. "working": it has begun, and somebody or something has to come first; "message" says what. "refused": nothing was done, and "message" says why.',
  '"failed": it began and gave no result. "not_known_yet": nobody could say it now. Do not do the same in another way when it was refused.',
].join(' ')

export const serverOfWorkflow = (ctx: Context, caller: Exclude<Caller, { kind: 'nobody' }>, place: ToolPlace): ReadyServer => ({ name: `nexgile-${place.id}`, instructions: INSTRUCTIONS, tools: toolsOfWorkflow(ctx, caller, place) })
export const serverOfAgent = (ctx: Context, speaker: Speaker, place: ToolPlace): ReadyServer => ({ name: `nexgile-${place.id}`, instructions: INSTRUCTIONS, tools: toolsOfAgent(ctx, speaker, place) })

