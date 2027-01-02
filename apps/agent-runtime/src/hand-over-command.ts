/** `recovery hand-over`: the last step before a copy of the Runtime goes to another company, for whoever may use the server. docs/agents/part-of-a-company.md is the guide. */
import { systemClock } from '@nexgile/agent-runtime/clock'
import { handOver, lookOver } from '@nexgile/agent-runtime/recovery'
import type { HandedOver, Store } from '@nexgile/agent-runtime/store'
import type { Output } from './main.ts'
import { type Settings, SettingsError } from './settings.ts'

export type HandOverCommand = { what: 'hand-over'; isSure: boolean; by: string; ownerOnInput: boolean }

const plural = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : more}`
const say = ({ designs, rules, trust }: { designs: number; rules: number; trust: number }): string =>
  `${plural(designs, 'design')} of emails, ${plural(rules, 'change')} of the rules of the organization, ${plural(trust, 'decision')} about Studio and its keys`

/** The answer is the exit code. 1: it was refused, and nothing was changed. */
export async function handOverCommand(store: Store, settings: Settings, { isSure, by, ownerOnInput }: HandOverCommand, { out, err }: Output, input: () => Promise<string>): Promise<number> {
  const no = (why: string): number => (err(`${why} Nothing was changed.`), 1)
  const areas = settings.areas.map(({ id }) => id)
  const options = { store, clock: systemClock, keys: settings.encryptionKeys, areas }
  const found = await lookOver(options)
  switch (found.kind) {
    case 'not_apart':
      return no('This Runtime is not a copy that was set apart, so it goes to nobody. Make a copy, and give "recovery apart" in it first.')
    case 'areas_left':
      return no(`The settings do not name ${found.areas.map((area) => `"${area}"`).join(', ')}, and the rows are still there. Delete each of them first: areas delete <area> --sure.`)
    case 'key_of_first':
      return no(`${found.isFirst ? `"${found.key}" is a key of the first Runtime, and this one still encrypts with it.` : `"${found.key}" is a key of the first Runtime, and something here opens only with it.`} Put a new key in front of it under "encryptionKeys", and give "keys renew".`)
  }
  out(`It goes along: ${found.areas.map((area) => `"${area}"`).join(', ')}, with ${plural(found.people, 'person', 'people')} who stand here with their name.`)
  out(`It belongs to no area: ${say(found)}.`)
  if (!isSure) return out('Nothing was changed. To delete for good what belongs to no area, and everybody whom none of these areas names, say it once more with --sure.'), 0

  const ownerUrl = ownerOnInput ? (await input()).trim() : settings.database.ownerUrl
  if (!ownerUrl) throw new SettingsError([{ field: 'database.ownerUrl', message: 'is missing: only the owner of the tables can delete a rule of the organization. With --owner-on-input it comes on the standard input' }])
  const done = await handOver({ ...options, by, from: found.from, ownerUrl, onLook: () => out('Looking for a quarter of a minute whether a Runtime works here …') })
  if (done.kind !== 'handed_over') return no(REFUSED[done.kind])
  out(`Deleted: ${say(done)}, and ${plural(done.people, 'person', 'people')} whom none of these areas names. The record of each area has it.`)
  for (const key of found.keyOfFirst) out(`Signed lists of before can be checked only with the key "${key}" of the first Runtime. Keep it, and write into the settings that go along: { id: ${key}, lost: true }.`)
  return 0
}

const REFUSED: Record<Exclude<HandedOver['kind'], 'handed_over'> | 'still_works', string> = {
  still_works: 'A Runtime works with this database at this moment. Stop it first.',
  not_the_owner: 'This is not the login of the owner of the tables.',
  another_database: 'The login of the owner leads to another database than the one of the settings.',
  not_apart: 'This Runtime is not a copy that was set apart.',
}
