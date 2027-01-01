/** What something says about its connections that starts when nobody is there: a schedule, or an address for events. docs/agents/connection-choices.md */
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { type Chosen, type FormChoices, missingIn, usualOf } from './chosen.ts'

/** Of something that starts when nobody is there, such as a schedule: what it says itself, and the usual ones for the rest. */
export const withUsual = (all: readonly FormChoices[], chosen: Chosen): Chosen => ({ ...usualOf(all), ...chosen })
/** What is wrong with what it says, by the name of the connection. */
export const problemsOfChosen = (all: readonly FormChoices[], chosen: Chosen): ReadonlyArray<readonly [name: string, text: TextKey]> =>
  missingIn(all, withUsual(all, chosen)).map(({ name }) => [name, chosen[name] === undefined ? 'starts.form.choice.missing' : 'starts.form.choice.wrong'])
const under = (part: string) => (name: string): string => `${part}.${name}`
/**
 * `connections.supplier`: where a form keeps what is wrong with one of them, as the Runtime calls the field. Written in two parts, because a text that begins
 * so stands on the page Connections, and whoever counts what a page loads (scripts/size-budget.ts) would count the texts of that page too.
 */
export const fieldOfChoice = under('connections')
/** Names that it says and that the workflow does not have any more. */
export const lostNames = (all: readonly FormChoices[], chosen: Readonly<Record<string, unknown>>): string[] => Object.keys(chosen).filter((name) => !all.some((one) => one.name === name))

/** `works with south as supplier`, of the setting of a schedule or an address: the keys, as they stand there. Null: it says nothing about it. */
export function saidWords({ t }: Pick<Texts, 't'>, connections: unknown): string | null {
  if (typeof connections !== 'object' || connections === null) return null
  const all = Object.entries(connections as Record<string, unknown>).map(([name, said]) => {
    const { key, from, keys } = (typeof said === 'string' ? { key: said } : (said ?? {})) as { key?: string; from?: string; keys?: Record<string, string> }
    return key !== undefined ? t('chosen.said.key', { name: visible(name), key: visible(key) }) : t('chosen.said.from', { name: visible(name), place: visible(from ?? ''), count: Object.keys(keys ?? {}).length })
  })
  return all.length === 0 ? null : all.join('; ')
}
