/**
 * Tools of MCP servers that are not what a person approved any more (docs/agents/mcp.md). The entry of the package that uses one is
 * refused in every run, until its owner has read the new text beside the old one and confirmed it.
 */
import { namesOf } from '@nexgile/agent-runtime/people'
import { getOpenToolChange, getPersonInArea, listOpenToolChanges, type AreaTx, type OpenToolChange } from '@nexgile/agent-runtime/store'
import { confirmTool } from '@nexgile/agent-runtime/watch'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const MOST = 100

const Change = z.object({
  package: z.string(),
  entry: z.object({ kind: z.enum(['read', 'action']), id: z.string() }),
  /** `gone`: the server does not offer it any more. `twice`: it offers two different ones. `unusable`: the new one cannot be called from here. */
  what: z.enum(['changed', 'gone', 'twice', 'unusable']),
  connection: z.string(),
  tool: z.string(),
  /** A role, or `person:` and an id or an address. */
  owner: z.string(),
  seenAt: Time,
  /** Whether the caller is the owner, and there is something to confirm. */
  mayConfirm: z.boolean(),
})

/** What a server says about its tool. All of it comes from outside. */
const Text = z.object({ title: z.string().nullable(), description: z.string().nullable(), /** JSON, as the other two. */ input: z.string(), output: z.string().nullable(), hints: z.string().nullable() })

async function namesNow(tx: AreaTx, caller: Caller): Promise<string[]> {
  const person = caller.kind === 'person' ? await getPersonInArea(tx, caller.id) : null
  return person?.active ? namesOf(person) : []
}

function asAnswer({ package: name, entry, kind: what, connection, tool, owner, seenAt }: OpenToolChange, names: readonly string[]): z.input<typeof Change> {
  const at = entry.indexOf('/')
  return { package: name, entry: { kind: entry.slice(0, at) as 'read' | 'action', id: entry.slice(at + 1) }, what, connection, tool, owner, seenAt, mayConfirm: what === 'changed' && names.includes(owner) }
}

const json = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value, null, 2))
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const asText = (definition: Record<string, unknown> | null): z.input<typeof Text> | null =>
  definition && { title: text(definition.title), description: text(definition.description), input: json(definition.inputSchema) ?? '{}', output: json(definition.outputSchema), hints: json(definition.hints) }

const params = z.object({ area: z.string(), package: Id, kind: z.enum(['read', 'action']), entry: Id })
const NOT_THERE = 'This tool is right, or there is no such entry. Read the list again.'

export const toolRoutes = [
  route({
    id: 'tools.list_changes',
    method: 'GET',
    path: '/api/v1/areas/:area/tool-changes',
    who: { kind: 'any_role' },
    summary: `The reads and actions whose tool is not the approved one any more, the newest first, ${MOST} at most. None of them is used until its owner confirms the new tool.`,
    answer: z.object({ changes: z.array(Change), more: z.boolean() }),
    handle: ({ runtime, area, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const names = await namesNow(tx, caller)
        const changes = await listOpenToolChanges(tx, { limit: MOST + 1 })
        return { changes: changes.slice(0, MOST).map((change) => asAnswer(change, names)), more: changes.length > MOST }
      }, 'tools.list_changes'),
  }),
  route({
    id: 'tools.get_change',
    method: 'GET',
    path: '/api/v1/areas/:area/tool-changes/:package/:kind/:entry',
    who: { kind: 'any_role' },
    summary: 'What the server said about the approved tool, and what it says now.',
    params,
    answer: Change.extend({
      /** Null: this program has never seen the approved tool, and knows only its digest. */
      before: Text.nullable(),
      /** Null: there is nothing to confirm. */
      after: Text.nullable(),
      /** Of the new tool: a confirmation names it, so that nobody confirms a text that they have not read. */
      digest: z.string().nullable(),
    }),
    handle: ({ runtime, area, params: { package: name, kind, entry }, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const change = await getOpenToolChange(tx, { package: name, entry: `${kind}/${entry}` })
        if (!change) throw new HttpError('not_found', NOT_THERE)
        return { ...asAnswer(change, await namesNow(tx, caller)), before: asText(change.before), after: asText(change.after), digest: change.seenDigest }
      }, 'tools.get_change'),
  }),
  route({
    id: 'tools.confirm_change',
    method: 'POST',
    path: '/api/v1/areas/:area/tool-changes/:package/:kind/:entry/confirm',
    who: { kind: 'any_role', people: true },
    summary: 'The owner of the read or the action takes the new tool. From then on it is used again. The record of the area names the person.',
    params,
    body: z.strictObject({ digest: z.string().regex(/^sha256:[0-9a-f]{64}$/, 'is not the digest of a tool') }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params: { package: name, kind, entry }, body, caller }) {
      const { id: personId } = personOf(caller)
      const did = await confirmTool(runtime, area, { package: name, entry: `${kind}/${entry}`, digest: body.digest, personId })
      if (did === 'not_there') throw new HttpError('not_found', NOT_THERE)
      if (did === 'not_owner') throw new HttpError('forbidden', 'Only the owner of this entry can confirm its new tool.')
      if (did === 'changed_again') throw new HttpError('conflict', 'The server has changed the tool again. Read the new text first.')
      runtime.log.info('tool_confirmed', { area, package: name, entry: `${kind}/${entry}`, by: personId })
    },
  }),
]
