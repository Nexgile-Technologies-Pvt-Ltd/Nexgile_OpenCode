/**
 * An agent that is asked about Lumina Lamps (ACR-4, #2459): the right map (`right-map/package`) with one read that may ask all five systems, as files of the package format. It is for tests, for a
 * walk by hand and for pictures. Its tables lie where `installInPostgres` puts them: each system in a schema of one PostgreSQL.
 */
import { parse, stringify } from 'yaml'
import { entriesOf, filesOfRightMap } from './right-map.ts'
import { SCHEMAS, SYSTEMS, type SystemName } from './systems.ts'

export const LAMPS = { package: 'lumina-lamps', agent: 'lamps', read: 'ask-company' } as const
/** The most lines of an answer. */
export const LAMPS_LINES = 1_000

/** Where the table of an object lies in the PostgreSQL that holds all systems. */
export function placedHere<T extends Record<string, unknown>>(object: T): T {
  const { connection } = object.questions as { connection: SystemName }
  return { ...object, table: `${SCHEMAS[connection]}.${String(object.table).split('.').at(-1)!}` }
}
/**
 * The same without the currency of each amount. The queries of `asked.ts` write down the rate of each month themselves, and of amounts that name their currency the language does not take that from
 * anybody: for them there are the numbers of the map.
 */
export const withoutCurrencies = <T extends Record<string, unknown>>(object: T): T =>
  ({ ...object, fields: Object.fromEntries(Object.entries(object.fields as Record<string, Record<string, unknown>>).map(([id, { currency_field: _, ...field }]) => [id, field])) })

const text = (type: 'string' | 'boolean', more: object = {}) => ({ type, ...more })
const ANSWER = {
  type: 'object', required: ['columns', 'rows'],
  properties: {
    columns: { type: 'array', items: { type: 'object', properties: { title: text('string'), kind: text('string'), unit: text('string'), number: text('string'), how: text('string') }, required: ['title', 'kind'] } },
    rows: { type: 'array', items: { type: 'array', items: text('string', { nullable: true }) } },
    more: text('boolean'), facts: { type: 'array', items: text('string') },
  },
}

/**
 * `from`: the first day on which everything counts. `withCurrencies`: with the currency of each amount, and with the numbers of the map, which need it. `systems`: those that the agent may ask, the
 * first one of them for its read. `withMatches`: with the two matches, which find the customers that have no number in Support and in Salesforce. `things`: the things that a question can be about,
 * and without it all of them as soon as there is more than one system.
 */
export function filesOfAgent({ from = '2026-01-01', withCurrencies = true, withMatches = true, systems = ['crm', 'erp', 'support', 'warehouse', 'salesforce'], things = systems.length > 1 ? [...entriesOf('things').keys()] : [] }: { from?: string; withCurrencies?: boolean; withMatches?: boolean; systems?: readonly SystemName[]; things?: readonly string[] } = {}): Map<string, string> {
  const valid = { from, until: null }
  const files = new Map<string, string>()
  for (const [path, content] of filesOfRightMap()) {
    const written = new TextDecoder().decode(content)
    if (!path.startsWith('ontology/')) { files.set(path, written); continue }
    if (!withCurrencies && path.startsWith('ontology/numbers/')) continue
    if (!withMatches && path.startsWith('ontology/matches/')) continue
    const entry = parse(written) as Record<string, unknown>
    const placed = path.startsWith('ontology/objects/') ? placedHere(withCurrencies ? entry : withoutCurrencies(entry)) : entry
    files.set(path, stringify({ ...placed, valid }))
  }
  const [first, ...others] = systems
  const open = [...entriesOf('objects')].filter(([, { questions }]) => systems.includes((questions as { connection: SystemName }).connection)).map(([id]) => id)
  const more: Record<string, object | string> = {
    'models.yaml': { models: { main: { description: 'Puts questions of people into queries, and says what came out.' } } },
    [`ontology/reads/${LAMPS.read}.yaml`]: {
      id: LAMPS.read, title: 'Ask about Lumina Lamps', description: 'Works out figures of the company out of its systems, also out of several for one question.', connection: first,
      call: { question: open, ...(things.length > 0 && { things }), ...(others.length > 0 && { across: others }), limit: LAMPS_LINES },
      input: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 10_000 } }, required: ['query'] }, output: ANSWER,
      state: 'approved', source: { kind: 'person', ref: 'sales-head', place: 'What agents are asked about' }, owner: 'role:sales-head', valid,
    },
    [`agents/${LAMPS.agent}.yaml`]: {
      id: LAMPS.agent, title: 'Figures of Lumina Lamps', description: 'Answers questions over all systems of the company.', role: 'You answer with figures of Lumina Lamps, and you never guess one.',
      instructions: `Every figure in your answer comes from read:${LAMPS.read}, also one that you gave before, when the question is about other rows or other days now.\nBegin with the answer in one sentence.`,
      model: 'main', mode: 'read', tools: [`read:${LAMPS.read}`], output: { type: 'object', properties: { answer: { type: 'string', maxLength: 3000 } }, required: ['answer'] },
      chat: { open_to: ['role:staff'], time_zone: 'Europe/Berlin', keep: '90d', max_turns: 50, budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 400_000 }, examples: ['How much turnover do we make with customers that have an open claim?'] },
      budget: { money: { amount: '0.30', currency: 'EUR' } }, max_model_calls: 8, max_tool_calls: 6,
    },
    [`policies/${LAMPS.agent}.cedar`]:
      `permit (principal == Agent::"${LAMPS.agent}", action == Action::"${LAMPS.read}", resource);\n// in a conversation it works for the person who talks with it, so that person needs the same right\npermit (principal, action == Action::"${LAMPS.read}", resource) when { principal in Role::"staff" };\n`,
  }
  for (const [path, content] of Object.entries(more)) files.set(path, typeof content === 'string' ? content : stringify(content))
  return files
}
/** All of them, for whoever asks the systems by their names. */
export const isSystem = (name: string): name is SystemName => (SYSTEMS as readonly string[]).includes(name)
