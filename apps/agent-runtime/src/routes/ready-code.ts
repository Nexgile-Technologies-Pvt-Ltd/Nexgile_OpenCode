/** Ready code for the workflow or the agent that is open (TLK-3): what an example has to know, and each of them as a tool over MCP. docs/agents/ready-code.md */
import { MOST_BODY_BYTES } from '@nexgile/agent-runtime/ready-tool'
import { z } from 'zod'
import { personOf as personWithId } from '../asked/who.ts'
import { type Caller, isProgramKey, notForThisKey, type PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { choicesForForm, FormChoices } from './connection-choices.ts'
import { factsFor, packageFor, type ReadyName } from '../ready-code/facts.ts'
import { mayTalk } from '../ready-code/grant.ts'
import { serverOfAgent, serverOfWorkflow } from '../ready-code/tool.ts'
import { rolesOf } from '../runs/may-see.ts'

const FEATURE = { feature: 'programs' } as const
const PartId = z.string().min(1).max(200)
const Shape = z.record(z.string(), z.unknown())
const nothing = (): HttpError => new HttpError('not_found', 'There is no such agent and no such workflow here, or it is not for you.')

const TOOL_ANSWER = {
  own: 'A message of the Model Context Protocol: one JSON body, or for a client of the older version one event of a stream that ends at once.', type: ['application/json', 'text/event-stream'],
  or: {
    202: 'Nothing: the message was a notification, and a notification gets no answer', 400: 'An error of JSON-RPC: no message, or a version of the protocol that nobody knows', 406: 'An error of JSON-RPC: the client does not take the form of the answer',
    413: `An error of JSON-RPC: the message has more than ${MOST_BODY_BYTES} bytes`, 415: 'An error of JSON-RPC: the message is not JSON',
  },
} as const

type ToolContext = RouteContext<{ area: string; package: string; name: string }>
function assertOpen({ runtime }: Pick<ToolContext, 'runtime'>): void {
  // else the caller would get the answer of a program that is about to go
  if (runtime.stopping) throw new HttpError('unavailable', 'This Runtime ends. Ask again in a moment.', { headers: { 'retry-after': '1' } })
}
/** A key that was made for one example is the tool of that one alone. */
function assertKeyFor(caller: Caller, { kind, package: name, name: id }: ReadyName): void {
  if (isProgramKey(caller) && (caller.program.kind !== kind || caller.program.package !== name || caller.program.name !== id)) throw notForThisKey(caller)
}

/** In whose name something is said to an agent: the person themselves, or whoever made the key for it. */
async function talkerOf({ runtime }: Pick<ToolContext, 'runtime'>, caller: Caller): Promise<PersonCaller> {
  if (caller.kind === 'person') return caller
  if (!isProgramKey(caller)) throw nothing()
  const person = await personWithId(runtime, caller.madeBy)
  if (!person) throw new HttpError('forbidden', 'The person who has made this key does not work here any more. Somebody else makes a new one.')
  return person
}

export const readyCodeRoutes = [
  route({
    id: 'ready_code.get',
    method: 'GET',
    path: '/api/v1/areas/:area/ready-code',
    who: { kind: 'any_role' },
    ...FEATURE,
    summary: 'What an example has to know that calls one workflow or one agent: its fields, its starts, the first question that it asks, where it is over A2A and over MCP, and what the caller may do with it. As the active release has it now, and never a value of a case.',
    query: z.object({ kind: z.enum(['workflow', 'agent']), package: PartId, name: PartId }),
    answer: z.object({
      kind: z.enum(['workflow', 'agent']), package: z.string(), name: z.string(), title: z.string(), description: z.string().nullable(), packageTitle: z.string(),
      /** Of the active release. */
      version: z.string(),
      /** Where this Runtime is for programs. */
      address: z.string(),
      /** The fields as the package has them: docs/agents/package-format.md. Null for an agent, which takes a message and gives an answer. */
      input: Shape.nullable(),
      output: Shape.nullable(),
      /** Two packages have a workflow of this name, so a start has to name its package. */
      isNameTwice: z.boolean(),
      /** The names of the starts of the kind `api`, for programs, and `manual`, for people. */
      starts: z.object({ api: z.array(z.string()), manual: z.array(z.string()) }),
      /** It only works in the name of a person: an access key alone cannot start it. */
      needsPerson: z.boolean(),
      /** The first question that it asks: whom, and the fields of the answer. */
      question: z.object({ title: z.string(), to: z.string(), form: Shape }).nullable(),
      /** Of an agent: the workflows in which it works, those that programs can start first. */
      workflows: z.array(z.object({ name: z.string(), title: z.string() })),
      a2a: z.object({
        /** The area has the part `a2a`. */
        isPartOn: z.boolean(),
        /** Others can ask for it now. */
        isOpen: z.boolean(),
        /** Null: nobody has opened it yet. */
        address: z.string().nullable(), card: z.string().nullable(),
        /** What `asked.change` and `asked.switch` want as `seen`, and as `callers`. */
        version: z.int(), areaVersion: z.int(), isAreaOpen: z.boolean(), callers: z.array(z.string()),
      }),
      /** Where it is a tool over MCP. */
      tool: z.string(),
      /** The hosts at which an administrator allows that a run calls an address. Null for whoever only has a role of a package. */
      webhookHosts: z.array(z.string()).nullable(),
      hasFiles: z.boolean(),
      /** People talk with this agent. */
      hasChat: z.boolean(),
      /** What its package gives people to begin a conversation with. */
      examples: z.array(z.string()),
      /** Where the area has several connections under one name: for each name one choice that the caller may use, as a start names it. Empty: there is nothing to choose. */
      connections: z.record(z.string(), z.string()),
      /** What there is to choose, for whoever wants another one in the example. */
      choices: z.array(FormChoices),
      may: z.object({ start: z.boolean(), /** The start by hand that is for a person who asks. Null: there is none. */ startWith: z.string().nullable(), talk: z.boolean(), makeKey: z.boolean() }),
      /** The names of at most five administrators, for whoever is none. */
      administrators: z.array(z.string()),
    }),
    async handle({ runtime, area, caller, query }) {
      const facts = await factsFor(runtime, area, query, caller)
      if (!facts) throw nothing()
      const { input, output, question, examples, choices, ...others } = facts
      return { ...others, choices: await choicesForForm(runtime, caller, area, choices), examples: [...examples], input: input && { ...input }, output: output && { ...output }, question: question && { ...question, form: { ...question.form } } }
    },
  }),
  route({
    id: 'ready_tool.workflow',
    method: 'POST',
    path: '/api/v1/areas/:area/workflows/:package/:name/mcp',
    who: { kind: 'any_role', programKey: ['tool'] },
    ...FEATURE,
    summary: 'The workflow as a tool, a server of the Model Context Protocol over Streamable HTTP for the versions 2026-07-28 and 2025-11-25, without a session. A call begins a run by the rules of `runs.start` and gives its result, or says after 20 seconds how it stands; a second tool says it later.',
    params: z.object({ area: z.string(), package: PartId, name: PartId }),
    errorsAs: 'json-rpc',
    reads: 'One message of the Model Context Protocol, an object of JSON-RPC 2.0',
    answer: TOOL_ANSWER,
    errors: ['unavailable'],
    async handle(ctx) {
      const { runtime, request, area, caller, params } = ctx
      assertOpen(ctx)
      const of: ReadyName = { kind: 'workflow', package: params.package, name: params.name }
      assertKeyFor(caller, of)
      const pkg = isProgramKey(caller) ? await runtime.releases.active(area, of.package) : await packageFor(runtime, area, of, caller)
      if (caller.kind === 'nobody' || !pkg || !Object.hasOwn(pkg.workflows, of.name)) throw nothing()
      return await runtime.readyTool.fetch(request, serverOfWorkflow({ runtime, request, area }, caller, { pkg, id: of.name }))
    },
  }),
  route({
    id: 'ready_tool.agent',
    method: 'POST',
    path: '/api/v1/areas/:area/agents/:package/:name/mcp',
    who: { kind: 'any_role', people: true, programKey: ['tool'] },
    ...FEATURE,
    summary: 'The agent as a tool, in the same way: a call says something to it in the name of the person who asks, or who has made the access key for it, and gives its answer. The conversation is one of this person in the Console too.',
    params: z.object({ area: z.string(), package: PartId, name: PartId }),
    errorsAs: 'json-rpc',
    reads: 'One message of the Model Context Protocol, an object of JSON-RPC 2.0',
    answer: TOOL_ANSWER,
    errors: ['conflict', 'unavailable'],
    async handle(ctx) {
      const { runtime, request, area, caller, params } = ctx
      assertOpen(ctx)
      const of: ReadyName = { kind: 'agent', package: params.package, name: params.name }
      assertKeyFor(caller, of)
      const person = await talkerOf(ctx, caller)
      const pkg = await packageFor(runtime, area, of, person)
      const agent = pkg?.agents[of.name]
      if (!pkg || !agent) throw nothing()
      if (!agent.chat || !runtime.settings.areas.some(({ id }) => id === area)) throw new HttpError('conflict', 'Nobody talks with this agent. Use the workflow in which it works.', { reason: 'no_chat' })
      if (!mayTalk(rolesOf(person, area), pkg, of.name)) throw new HttpError('forbidden', `${caller.kind === 'person' ? 'You' : 'The person who has made this key'} may not talk with this agent.`)
      return await runtime.readyTool.fetch(request, serverOfAgent({ runtime, request, area }, { person, throughKey: caller.kind === 'access_key' ? caller.id : null }, { pkg, id: of.name }))
    },
  }),
]
