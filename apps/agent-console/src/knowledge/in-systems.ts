/** What the systems have of a thing in the facts of a base (USE-7, docs/agents/knowledge-facts.md, "From a thing to its records"): how the page says it. Pure. */
import type { Fields } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type InSystems = Answer<'knowledge_facts.records'>
export type FoundThing = InSystems['found'][number]
export type OfSystem = FoundThing['sources'][number]
type Column = OfSystem['columns'][number]

const STATES: Record<Exclude<OfSystem['state'], 'there'>, TextKey> = {
  none: 'bases.facts.systems.state.none', away: 'bases.facts.systems.state.away', stopped: 'bases.facts.systems.state.stopped', not_connected: 'bases.facts.systems.state.account',
}
/** Why a system shows nothing. Null: it has something. */
export const whyNothing = (state: OfSystem['state']): TextKey | null => (state === 'there' ? null : STATES[state])

/** How the values of these columns are read and called. */
export function fieldsOfColumns(columns: readonly Column[]): Fields {
  const forms = columns.flatMap(({ name, reads, currency, currencyField }): Array<[string, Fields['forms'][string]]> =>
    reads === 'amount' ? [[name, { format: 'decimal', currency, currencyField }]] : reads === 'moment' ? [[name, { format: 'date-time', currency: null, currencyField: null }]] : [])
  return { titles: Object.fromEntries(columns.map(({ name, title }) => [name, title])), forms: Object.fromEntries(forms) }
}

/** One row, by its fields. A system says true and false as words of its own. */
export const valueOfRow = (columns: readonly Column[], row: readonly (string | null)[]): Record<string, string | boolean | null> =>
  Object.fromEntries(columns.map(({ name, reads }, at) => {
    const text = row[at] ?? null
    return [name, reads === 'flag' && (text === 'true' || text === 'false') ? text === 'true' : text]
  }))

/** So many systems have an entry of it, for whoever only hears the page. */
export const countSystems = ({ found }: InSystems): number => new Set(found.flatMap(({ sources }) => sources.flatMap(({ state, connection }) => (state === 'there' ? [connection] : [])))).size
/** Nobody knows it, and every system that could be asked has answered. */
export const isNowhere = ({ found, closed }: InSystems): boolean => found.length === 0 && closed.length === 0
