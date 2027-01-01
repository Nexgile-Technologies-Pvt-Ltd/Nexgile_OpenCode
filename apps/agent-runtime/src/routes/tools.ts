/**
 * Tools and prompts of MCP servers, and skills of agents of other platforms, that are not what a person approved any more (docs/agents/mcp.md,
 * other-agents.md). The entry of the package that uses one is refused in every run, until its owner has read the new text beside the old one
 * and confirmed it.
 */
import { type ConnectionChoices, choicesOf } from '@nexgile/agent-runtime/connection-choices'
import { namesOf } from '@nexgile/agent-runtime/people'
import { skillKey } from '@nexgile/agent-spec/a2a'
import { getOpenToolChange, getPersonInArea, listOpenToolChanges, type AreaTx, type OpenToolChange } from '@nexgile/agent-runtime/store'
import { confirmTool } from '@nexgile/agent-runtime/watch'
import { promptText } from '@nexgile/agent-spec/mcp'
import { z } from 'zod'
import { choicesNow } from '../area-settings/connection-choices.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { RunChoiceToSee } from '../runs/chosen.ts'
import type { Runtime } from '../runtime.ts'
import { personOf } from './people.ts'

const MOST = 100

const Change = z.object({
  package: z.string(),
  entry: z.object({ kind: z.enum(['read', 'action']), id: z.string() }),
  /** `gone`: the server does not offer it any more. `twice`: it offers two different ones. `unusable`: the new one cannot be called from here. */
  what: z.enum(['changed', 'gone', 'twice', 'unusable']),
  connection: z.string(),
  /** A prompt, and a skill on the card of an agent of another platform, is approved like a tool, and its owner confirms another one in the same way. */
  thing: z.enum(['tool', 'prompt', 'skill']),
  /** Its name. For a prompt also the values with which the package asks for it. */
  tool: z.string(),
  /** A role, or `person:` and an id or an address. */
  owner: z.string(),
  seenAt: Time,
  /** Whether the caller is the owner, and there is something to confirm. */
  mayConfirm: z.boolean(),
  /** Of one of several connections under this name (docs/agents/connection-choices.md): the connection of the area behind it, and the choices that lead there. Only runs with one of these wait. Null: the area has no choices for it. */
  choice: z.object({ account: z.string(), keys: z.array(RunChoiceToSee.pick({ key: true, title: true })) }).nullable(),
})

/** What a server says about its tool. All of it comes from outside. */
const Text = z.object({
  title: z.string().nullable(),
  description: z.string().nullable(),
  /** JSON, as the other two. For a prompt: its values. For a skill: its words, examples and kinds of content. */
  input: z.string(),
  /** For a prompt: its text, as it comes into the instructions. For a skill: what the card says about the agent. */
  output: z.string().nullable(),
  hints: z.string().nullable(),
})
/** With what the watch marks what is no tool. */
const MARKS = { prompt: 'prompt:', skill: skillKey('') } as const
const isOf = (mark: keyof typeof MARKS, tool: string): boolean => tool.startsWith(MARKS[mark])
function thingOf(tool: string): Pick<z.input<typeof Change>, 'thing' | 'tool'> {
  for (const thing of ['prompt', 'skill'] as const) if (isOf(thing, tool)) return { thing, tool: tool.slice(MARKS[thing].length) }
  return { thing: 'tool', tool }
}

async function namesNow(tx: AreaTx, caller: Caller): Promise<string[]> {
  const person = caller.kind === 'person' ? await getPersonInArea(tx, caller.id) : null
  return person?.active ? namesOf(person) : []
}

function choiceOf(all: ConnectionChoices, { package: name, connection, account }: Pick<OpenToolChange, 'package' | 'connection' | 'account'>): z.input<typeof Change>['choice'] {
  if (account === null) return null
  const those = Object.entries(choicesOf(all, name).get(connection)?.choices ?? {}).filter(([, one]) => one.connection === account)
  return { account, keys: those.map(([key, { title }]) => ({ key, title: title ?? null })) }
}

function asAnswer({ package: name, entry, kind: what, connection, tool, owner, seenAt, account }: OpenToolChange, names: readonly string[], choices: ConnectionChoices): z.input<typeof Change> {
  const at = entry.indexOf('/')
  return { package: name, entry: { kind: entry.slice(0, at) as 'read' | 'action', id: entry.slice(at + 1) }, what, connection, ...thingOf(tool), owner, seenAt, mayConfirm: what === 'changed' && names.includes(owner), choice: choiceOf(choices, { package: name, connection, account }) }
}

const json = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value, null, 2))
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
/** The watch keeps a prompt in the form of a tool (`besideTools` of the connector). */
function asPrompt({ title, description, inputSchema, outputSchema }: Record<string, unknown>): z.input<typeof Text> {
  const { parts } = z.object({ text: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() })) }).transform(({ text }) => ({ parts: text })).parse(outputSchema)
  return { title: text(title), description: text(description), input: json((inputSchema as { values?: unknown }).values) ?? '[]', output: promptText(parts, {}), hints: null }
}
const asText = (definition: Record<string, unknown> | null, isPrompt: boolean): z.input<typeof Text> | null =>
  definition && isPrompt ? asPrompt(definition) : definition && { title: text(definition.title), description: text(definition.description), input: json(definition.inputSchema) ?? '{}', output: json(definition.outputSchema), hints: json(definition.hints) }

const params = z.object({ area: z.string(), package: Id, kind: z.enum(['read', 'action']), entry: Id })
/** `choice.account` of the list. Left out: the package reaches this server without a choice. */
const account = z.string().min(1).max(63).optional()
const choicesIn = (runtime: Runtime, area: string): ConnectionChoices => choicesNow(runtime.settings, runtime.areaSettings)(area)
const NOT_THERE = 'This tool is right, or there is no such entry. Read the list again.'

export const toolRoutes = [
  route({
    id: 'tools.list_changes',
    method: 'GET',
    path: '/api/v1/areas/:area/tool-changes',
    who: { kind: 'any_role' },
    summary: `The reads and actions whose tool, prompt or skill is not the approved one any more, the newest first, ${MOST} at most. None of them is used until its owner confirms the new one.`,
    answer: z.object({ changes: z.array(Change), more: z.boolean() }),
    handle: ({ runtime, area, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const names = await namesNow(tx, caller)
        const changes = await listOpenToolChanges(tx, { limit: MOST + 1 })
        return { changes: changes.slice(0, MOST).map((change) => asAnswer(change, names, choicesIn(runtime, area))), more: changes.length > MOST }
      }, 'tools.list_changes'),
  }),
  route({
    id: 'tools.get_change',
    method: 'GET',
    path: '/api/v1/areas/:area/tool-changes/:package/:kind/:entry',
    who: { kind: 'any_role' },
    summary: 'What the server, or the card of the other agent, said about the approved tool, prompt or skill, and what it says now.',
    params,
    query: z.object({ account }),
    answer: Change.extend({
      /** Null: this program has never seen the approved tool, and knows only its digest. */
      before: Text.nullable(),
      /** Null: there is nothing to confirm. */
      after: Text.nullable(),
      /** Of the new tool: a confirmation names it, so that nobody confirms a text that they have not read. */
      digest: z.string().nullable(),
    }),
    handle: ({ runtime, area, params: { package: name, kind, entry }, query, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const change = await getOpenToolChange(tx, { package: name, entry: `${kind}/${entry}`, account: query.account })
        if (!change) throw new HttpError('not_found', NOT_THERE)
        const isPrompt = isOf('prompt', change.tool)
        return { ...asAnswer(change, await namesNow(tx, caller), choicesIn(runtime, area)), before: asText(change.before, isPrompt), after: asText(change.after, isPrompt), digest: change.seenDigest }
      }, 'tools.get_change'),
  }),
  route({
    id: 'tools.confirm_change',
    method: 'POST',
    path: '/api/v1/areas/:area/tool-changes/:package/:kind/:entry/confirm',
    who: { kind: 'any_role', people: true },
    summary: 'The owner of the read or the action takes the new tool, prompt or skill. From then on it is used again. The record of the area names the person.',
    params,
    body: z.strictObject({ digest: z.string().regex(/^sha256:[0-9a-f]{64}$/, 'is not the digest of a tool'), account }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params: { package: name, kind, entry }, body, caller }) {
      const { id: personId } = personOf(caller)
      const did = await confirmTool(runtime, area, { package: name, entry: `${kind}/${entry}`, account: body.account, digest: body.digest, personId })
      if (did === 'not_there') throw new HttpError('not_found', NOT_THERE)
      if (did === 'not_owner') throw new HttpError('forbidden', 'Only the owner of this entry can confirm its new tool.')
      if (did === 'changed_again') throw new HttpError('conflict', 'The server has changed the tool again. Read the new text first.', { reason: 'changed_again' })
      runtime.log.info('tool_confirmed', { area, package: name, entry: `${kind}/${entry}`, by: personId })
    },
  }),
]
