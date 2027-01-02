/**
 * The package of an office that works in Google Workspace (CNX-5), for tests with a whole program and the made-up Google. Its reads and actions are
 * made from the catalogue as Studio and `add` make them, and only what a person has to decide stands here.
 */
import { ALL_FACTS, APPS } from '@nexgile/agent-connectors/all'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'

export const GOOGLE = 'google-workspace'
export const [MIA, EDDIE, ADAM] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test'] as const
const DAY = '2026-01-01'
const OWNED = { state: 'approved', owner: 'role:shop-lead' }

export interface Decided {
  action: string
  title: string
  /** The fields that the package takes. Left out: all. */
  takes?: string[]
  /** The fields that the package wants to know. Left out: all. */
  gives?: string[]
  undo?: string
  /** The fields that the company has added over there. */
  own?: Parameters<typeof entryFromApp>[3]['own']
  /** The most entries of a list. */
  limit?: number
  /** For whom the service account of the area does it. */
  who?: string
  /** Another system than Google, with the connection that has its name. */
  app?: string
  /** Another name of the connection. */
  connection?: string
  /** What is always the same in the call. Whoever uses the action does not give it. */
  values?: Record<string, unknown>
  /** Everything that a person decides about an action. */
  decides?: Record<string, unknown>
}
/** What stands in place of a decision that a test does not look at. */
export const FREE = { limit: { max: 'none', reason: 'The team counts them itself' }, approval: { when: 'never', reason: 'Everybody may do this' } }

export function entry(id: string, { action, title, takes, gives, undo, own, who = MIA, app = GOOGLE, connection = app === GOOGLE ? 'office' : app, values = { person: who }, limit = 20, decides }: Decided): [path: string, text: string] {
  const { part, value } = entryFromApp(ALL_FACTS[app]!, app, action, { connection, title, day: DAY, ...(takes && { takes }), ...(gives && { gives }), ...(undo !== undefined && { undo }), ...(own && { own }), limit })!
  const { call, input, ...rest } = value as { call: object; input: { properties: Record<string, unknown>; required?: string[] } }
  const isGiven = (field: string) => !(field in values)
  const properties = Object.fromEntries(Object.entries(input.properties).filter(([field]) => isGiven(field)))
  return [`ontology/${part}/${id}.yaml`, JSON.stringify({ id, object: 'paper', ...rest, call: { ...call, ...(Object.keys(values).length > 0 && { values }) }, input: { ...input, properties, ...(input.required && { required: input.required.filter(isGiven) }) }, ...decides, ...OWNED })]
}

const workflowWith = (id: string, title: string, key: string, fields: Record<string, unknown>, step: object): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title, time_zone: 'Europe/Berlin', case: { key }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: fields, required: Object.keys(fields) }, steps: [{ id: 'work', title: 'Do it', ...step, on_failure: 'stop' }], deadline: '1d',
})]
/** A workflow with one step for this agent, which gets what the workflow gets. */
export const agentWorkflow = (id: string, agent: string, fields: Record<string, unknown>): [path: string, text: string] =>
  workflowWith(id, `The work of ${agent}`, '${input.case}', { case: { type: 'string', maxLength: 80 }, ...fields }, { kind: 'agent', agent, with: Object.fromEntries(['case', ...Object.keys(fields)].map((name) => [name, `\${input.${name}}`])) })
/** A workflow that does the action of its own name once for each order. `more`: of its step, such as how often it tries again. */
export const actionWorkflow = (id: string, fields: Record<string, unknown>, given: Record<string, unknown>, more: object = {}): [path: string, text: string] => workflowWith(id, `Do ${id}`, '${input.order}', fields, { kind: 'action', action: id, with: given, ...more })
/** `writesTo`: the addresses that it may know without reading them in the case. An address that it has read nowhere is refused once (docs/agents/who-gets-it.md). */
export const agent = (id: string, tools: string[], fields: Record<string, unknown>, writesTo: readonly string[] = []): [path: string, text: string] => [`agents/${id}.yaml`, JSON.stringify({
  id, title: `Agent ${id}`, role: 'You work in the office of a shop.', instructions: ['Do what the case needs, and say what you did.', ...(writesTo.length > 0 ? [`You write to ${writesTo.join(', ')}.`] : [])].join(' '), model: 'main', mode: 'act', tools,
  input: { type: 'object', properties: { case: { type: 'string', maxLength: 80 }, ...fields }, required: ['case', ...Object.keys(fields)] },
  output: { type: 'object', properties: { did: { type: 'string', maxLength: 2_000 } }, required: ['did'] }, budget: { money: { amount: '0.50', currency: 'EUR' } }, max_model_calls: 12,
})]

export const officeFiles = (...own: Array<[path: string, text: string]>): Record<string, string> => filesOfOffice({ office: { kind: 'app', app: GOOGLE, title: 'The Google of the office', access: 'itself' } }, ...own)
export const filesOfOffice = (connections: Record<string, { app: string; [more: string]: string }>, ...own: Array<[path: string, text: string]>): Record<string, string> => ({
  'models.yaml': 'models:\n  main: { description: Works in the office. }\n',
  'connections.yaml': JSON.stringify({ connections }),
  'ontology/objects/paper.yaml': JSON.stringify({ id: 'paper', title: 'Paper', description: 'What lies on a desk.', key: ['number'], fields: { number: { type: 'string' } }, source: { kind: 'service', ref: Object.values(connections)[0]!.app }, valid: { from: DAY, until: null }, ...OWNED }),
  'policies/office.cedar': 'permit (principal is Agent, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Person, action, resource);\n',
  ...Object.fromEntries(own),
})

/** The line of the area for the connection. Its key belongs to a service account that acts for these people. `only`: what fields may hold. */
export const officeLine = ({ url }: Pick<FakeApps, 'url'>, actsFor: readonly string[], only: Record<string, Record<string, string[]>> = {}): string =>
  `      office: { kind: app, settings: { app: ${GOOGLE}, sign_in: { service_account: { acts_for: [${actsFor.join(', ')}] } }, only: ${JSON.stringify(only)}, made_up: "${url}" }, secret: { env: GOOGLE_KEY }, test: true }`
export const officeKey = async (apps: FakeApps): Promise<Record<string, string>> => ({
  GOOGLE_KEY: JSON.stringify(((await apps.do('google', 'service_account', { new_key: true, delegated_scopes: Object.keys(APPS[GOOGLE]!.rights) })) as { file: unknown }).file),
})
