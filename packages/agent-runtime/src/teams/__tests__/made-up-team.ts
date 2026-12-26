/** Made-up teams of agents (TMS-1): packages with any helpers, rights and budgets, and a model that does with them whatever a number says. */
import { type Action, type Agent, type AgentPackage, type BusinessObject, emptyPackage, type Read, type Rule, type Workflow } from '@nexgile/agent-spec/schema'
import type { JsonObject, ModelRequest } from '../../contracts/index.ts'
import { type Random, randomFrom, type ScriptedAnswer } from '../../testing/index.ts'

export const OBJECTS = ['customer', 'invoice'] as const
/** From this amount on a person has to say yes. */
export const FREE = 50
/** What one agent may pay in a day. */
export const MOST_OF_AGENT = 260

const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const text = { type: 'string', minLength: 1, maxLength: 80 } as const
const euros = { type: 'string', format: 'decimal', currency: 'EUR' } as const
const head = { title: 'Made up', connection: 'ledgerly', ...stands } as const

const objects = OBJECTS.map((id) => ({ id, title: id, key: ['id'], fields: { id: { type: 'string' } }, ...stands })) as unknown as BusinessObject[]
const reads = [
  { ...head, id: 'look', object: 'customer', call: { method: 'GET', path: '/looks/{tag}' }, input: { type: 'object', properties: { tag: text }, required: ['tag'] }, output: { type: 'object', properties: { seen: text }, required: ['seen'] } },
  ...['note', 'pay'].map((id) => ({ ...head, id: `find-${id}`, call: { method: 'GET', path: `/done/${id}/{tag}` }, input: { type: 'object', properties: { tag: text }, required: ['tag'] }, output: { type: 'object', properties: { status: text }, required: ['status'] } })),
] as unknown as Read[]
const actions = [
  {
    ...head, id: 'note', object: 'customer', call: { method: 'POST', path: '/notes' }, input: { type: 'object', properties: { tag: text }, required: ['tag'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
    effect: 'final', undo: null, key: ['${run.caseId}', '${input.tag}'], key_sent_as: { header: 'Idempotency-Key' }, check: { read: 'find-note', expect: "${output.status} == 'yes'" },
    limit: { count_of: 'actions', max: 6, per: 'case', for: 'agent' }, approval: { when: 'never', reason: 'A note costs nothing.' },
  },
  {
    ...head, id: 'pay', object: 'invoice', call: { method: 'POST', path: '/payments' }, input: { type: 'object', properties: { tag: text, amount: { ...euros, minimum: '0.01' } }, required: ['tag', 'amount'] },
    output: { type: 'object', properties: { id: text }, required: ['id'] }, effect: 'final', undo: null, key: ['${run.caseId}', '${input.tag}'], key_sent_as: { header: 'Idempotency-Key' },
    check: { read: 'find-pay', expect: "${output.status} == 'yes'" }, limit: { sum_of: '${input.amount}', currency: 'EUR', max: `${MOST_OF_AGENT}.00`, per: 'day', for: 'agent' },
    approval: { when: `decimal(\${input.amount}) > ${FREE}`, by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
  },
] as unknown as Action[]
/** Nobody wrote it down exactly, so a person decides. Several helpers can have the same question at the same moment. */
const rules = [{ ...stands, id: 'may', title: 'May it be?', input: { type: 'object', properties: { tag: text }, required: ['tag'] }, output: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] }, decided_by: 'role:finance-lead' }] as unknown as Rule[]
const OBJECT_OF: Readonly<Record<string, string>> = { note: 'customer', pay: 'invoice' }
export const objectOf = (action: string): string => OBJECT_OF[action]!

export interface MadeUpTeam {
  seed: number
  pkg: AgentPackage
  /** What the policies let each agent do. */
  allowed: ReadonlyMap<string, ReadonlySet<string>>
}

const TOOLS = ['read:look', 'read:find-pay', 'action:note', 'action:pay'] as const

/** The names of the agents have the number of the team, so that no two teams share a limit. */
export function madeUpTeam(seed: number): MadeUpTeam {
  const random = randomFrom(seed)
  const chance = (percent: number) => random.below(100) < percent
  const some = <T>(all: readonly T[], percent: number): T[] => all.filter(() => chance(percent))
  const name = (id: string) => `${id}-${seed}`
  const agent = (id: string, more: Partial<Agent>): Agent => ({
    id: name(id), title: id, role: 'You are made up.', instructions: `You are ${name(id)}.`, model: 'main', mode: 'act', tools: [], input: { type: 'object', properties: { tag: text }, required: ['tag'] },
    output: { type: 'object', properties: { said: text }, required: ['said'] }, max_model_calls: 4 + random.below(5), max_tool_calls: 4 + random.below(8), max_answer_tokens: 1000,
    budget: { money: { amount: chance(75) ? '1.00' : `0.0${1 + random.below(3)}`, currency: 'USD' }, ...(chance(10) && { tokens: 8_000 }) }, ...more,
  }) as unknown as Agent

  const helpers: Agent[] = [
    agent('scout', { mode: 'read', tools: ['read:look', 'rule:may'] }), agent('reader', { mode: 'read', tools: ['read:look', 'read:find-pay', 'rule:may'] }),
    agent('writer', { tools: ['read:look', 'action:note'] }), agent('payer', { tools: ['action:pay', ...some(['action:note', 'read:look'] as const, 50)] }),
  ]
  const lead = (id: string): Agent => {
    const tools = some(TOOLS, 40)
    return agent(id, {
      mode: chance(90) ? 'act' : 'read',
      tools,
      team: {
        helpers: random.shuffle(helpers).slice(0, 2 + random.below(3)).map((helper) => {
          const over = some(OBJECTS, helper.mode === 'act' ? 75 : 5)
          return { agent: helper.id, ...(over.length > 0 && { hands_over: over }) }
        }),
        tools: some(TOOLS, 90),
        at_once: 1 + random.below(4),
      },
      ...(chance(30) && { budget: { money: { amount: `0.${20 + random.below(30)}`, currency: 'USD' } } }),
      max_model_calls: 5 + random.below(6), max_tool_calls: 8 + random.below(12),
    } as Partial<Agent>)
  }
  const agents = [lead('boss'), lead('chief'), agent('lonely', { tools: ['read:look', 'action:note', 'action:pay'] }), ...helpers].map((one) =>
    // an agent that only reads names no action
    one.mode === 'read' ? { ...one, tools: one.tools.filter((ref) => !ref.startsWith('action:')) } : one)

  const work = (id: string, by: string, more: object = {}) => ({ id, title: id, kind: 'agent', agent: name(by), with: { tag: `\${input.tag}-${id}` }, ...(chance(50) && { retry: { attempts: 2, wait: '1s', errors: 'any_error' } }), ...more })
  const beside = { after: [] }
  const inner = { id: 'inside', title: 'Inside', kind: 'workflow', workflow: 'inner', with: { tag: '${input.tag}-inside' }, ...beside }
  const each = { id: 'each', title: 'Each', kind: 'each', items: '${input.items}', at_once: 1 + random.below(3), max: 5, steps: [work('of', 'boss', { with: { tag: '${input.tag}-${item}' } })], output: '${steps.of.output.said}' }
  const shapes = [[work('work', 'boss')], [work('work', 'boss')], [work('work', 'boss', beside), work('other', 'chief', beside)], [work('work', 'boss', beside), work('alone', 'lonely', beside)], [work('work', 'boss', beside), inner], [each]]
  const workflow = (id: string, steps: object[]) => ({
    id, title: id, time_zone: 'UTC', deadline: chance(80) ? '10d' : '3h', case: { key: '${input.tag}', keep: '30d' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: { tag: text, items: { type: 'array', maxItems: 5, items: text } }, required: ['tag'] }, steps,
    ...(chance(40) && { budget: { money: { amount: chance(50) ? '1.00' : `0.${10 + random.below(20)}`, currency: 'USD' }, ...(chance(20) && { tokens: 60_000 }) } }),
  }) as unknown as Workflow

  const allowed = new Map(agents.map(({ id }) => [id, new Set(['look', 'find-pay', 'note', 'pay'].filter(() => chance(95)))] as const))
  const byId = <T extends { id: string }>(all: readonly T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))
  const pkg = {
    ...emptyPackage({ format: 'nexgile.agents/v1', name: 'refunds', version: '1.0.0', title: 'Made up', description: 'Made up.', owner: 'role:finance-head' } as AgentPackage['manifest']),
    connections: { connections: { ledgerly: { kind: 'http', access: 'itself' } } },
    agents: byId(agents), workflows: byId([workflow('flow', random.pick(shapes)), workflow('inner', [work('work', random.pick(['chief', 'lonely', 'boss']))])]),
    objects: byId(objects), reads: byId(reads), rules: byId(rules), actions: byId(actions),
    policies: { made: [...allowed].flatMap(([id, tools]) => [...tools].map((tool) => `permit (principal == Agent::"${id}", action == Action::"${tool}", resource);`)).join('\n') },
  } as unknown as AgentPackage
  return { seed, pkg, allowed }
}

/** A number from a text (FNV-1a). */
export function numberOf(words: string): number {
  let hash = 0x811c9dc5
  for (let at = 0; at < words.length; at++) hash = Math.imul(hash ^ words.charCodeAt(at), 0x01000193)
  return hash >>> 0
}

/** What the made-up model answers. `place` names the call, so the same call gets the same answer, also from another program. */
export function answerOf(place: string, request: ModelRequest): ScriptedAnswer {
  const random: Random = randomFrom(numberOf(place))
  const chance = (percent: number) => random.below(100) < percent
  const before = request.messages.filter(({ role }) => role === 'assistant').length
  const said = `${random.below(1_000)}`
  // some give up in the middle of their work, and the agent of a step can begin anew then
  if (before >= 2 && numberOf(place.replace(/\/model-.*$/, '')) % 6 === 0) return { fails: 'bad_request' }
  if (chance(3)) return { fails: random.pick(['bad_request', 'server_error', 'rate_limited', 'broken_answer', 'filtered'] as const) }
  if (chance(2)) return { text: 'What was the question?' }
  if (chance(2)) return { text: JSON.stringify({ said }), cut: true }
  if (request.tools.length === 0 || chance(15 + 20 * before)) return JSON.stringify({ said })
  const names = request.tools.map(({ name }) => name)
  const calls = Array.from({ length: 1 + random.below(before === 0 ? 5 : 3) }, (_, at) => {
    const name = random.pick(names)
    // now and then the same as another agent asks, or something that does not fit
    const tag = chance(name === 'may' ? 60 : 10) ? `same-${place.split(' ')[0]}` : `${numberOf(`${place} ${at}`)}`
    const input: JsonObject = chance(5) ? { tag: 7 } : { tag, ...(name === 'pay' && { amount: `${random.pick([5, 20, 50, 51, 90, 200])}.00` }) }
    return { name, input }
  })
  return { ...(chance(20) && { text: 'Let me see.' }), calls }
}
