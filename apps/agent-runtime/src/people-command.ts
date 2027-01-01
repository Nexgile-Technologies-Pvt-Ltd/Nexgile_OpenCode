/**
 * `people addresses`: everybody in the company gets another email address, and whoever runs the Runtime gives it a list of both before anybody signs in
 * (docs/agents/change-sign-in.md, #2215). It needs the settings, the database and the list, and nothing else.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type NewAddress, readNewAddresses } from '@nexgile/agent-spec/new-addresses'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { addAreaEventIn } from '@nexgile/agent-runtime/record'
import { type AddressState, listAreas, listNewestSettings, type AddressLook, openStore, type Store, takeNewAddresses } from '@nexgile/agent-runtime/store'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'

export const PEOPLE_USAGE = `Usage: people addresses <list>                        what would become of each line, and changes nothing
       people addresses <list> --sure [--by <your name>]   gives these people their new addresses
<list> is a table as text (CSV) with two columns: the address of before and the one of now. With "-" it comes on the standard input.
Each takes --settings <file> too.`

export interface PeopleCommand {
  settings?: string
  list: string
  isSure: boolean
  by: string
}

/** Null: this is no such command, or it does not say clearly what it wants. */
export function readPeopleCommand(args: string[]): PeopleCommand | null {
  const text = { type: 'string' } as const
  try {
    const { values: { settings, sure = false, by = loginName() }, positionals } = parseArgs({ args, options: { settings: text, sure: { type: 'boolean' }, by: text }, allowPositionals: true })
    const [what, list, ...more] = positionals
    if (what !== 'addresses' || !list || more.length > 0 || settings === '' || by.trim() === '') return null
    return { list, isSure: sure, by: by.trim(), ...(settings !== undefined && { settings }) }
  } catch {
    return null
  }
}

/** Runs the command; the answer is the exit code. 1: the list cannot be used, or somebody in it did not get their address. */
export async function peopleCommand(command: PeopleCommand, settings: Settings, output: Output, env: Environment, input: () => Promise<string> = () => Bun.stdin.text()): Promise<number> {
  let text: string
  try {
    text = command.list === '-' ? await input() : new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(command.list))
  } catch (err) {
    output.err(`${command.list} cannot be read: ${err instanceof TypeError ? 'it is no text in UTF-8' : (err as Error).message}. Nothing was changed.`)
    return 1
  }
  const read = readNewAddresses(text)
  if (!read.ok) {
    output.err(`The list cannot be used: ${read.why}. Nothing was changed.`)
    return 1
  }
  const { values: objects } = await objectsForCommand(settings, env)
  const store = await openStore({ url: settings.database.url, objects, connections: Math.min(settings.database.connections, 4) })
  try {
    const looked = await take(store, read.lines, command)
    return say(looked, await placesWith(store, settings, read.lines), command, output)
  } finally {
    await store.close()
  }
}

/** So many people stand in one entry of a record: a company with thousands of them fills no pages, and nobody waits long for the record. */
const IN_ONE_ENTRY = 500

/** All of them or none, with an entry in the record of each area where somebody of them has a role. */
async function take(store: Store, lines: NewAddress[], { isSure, by }: PeopleCommand): Promise<Array<AddressLook<NewAddress>>> {
  return await store.asAdministrator(async (tx) => {
    const looked = await takeNewAddresses(tx, lines, { at: systemClock.now(), write: isSure })
    if (!isSure) return looked
    const given = looked.flatMap(({ state, people }) => (state === 'new' ? people : []))
    // in the order of the areas, as everybody does who writes into several records
    const areas = Map.groupBy(given.flatMap(({ id, areas }) => areas.map((area) => ({ id, area }))), ({ area }) => area)
    for (const area of [...areas.keys()].sort()) {
      const ids = areas.get(area)!.map(({ id }) => id)
      for (let from = 0; from < ids.length; from += IN_ONE_ENTRY) {
        await addAreaEventIn(tx, area, systemClock, { type: 'people.addresses_changed', v: 1, actor: { kind: 'system' }, details: { people: ids.slice(from, from + IN_ONE_ENTRY), by } })
      }
    }
    return looked
  }, 'people.addresses')
}

/** Where the settings still name an address of before. Nobody but the people who wrote them can change them, and a role that hangs on the old address ends with the next sign-in. */
async function placesWith(store: Store, settings: Settings, lines: NewAddress[]): Promise<string[]> {
  const before = new Set(lines.flatMap((one) => (one.before.toLowerCase() === one.now.toLowerCase() ? [] : [one.before.toLowerCase()])))
  const places: string[] = []
  const look = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      if (before.has(value.toLowerCase())) places.push(`${path}: ${value}`)
    } else if (Array.isArray(value)) for (const one of value) look(one, path)
    else if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) look(one, path === '' ? name : `${path}.${name}`)
  }
  for (const { id, ...area } of settings.areas) look(area, `areas.${id}`)
  for (const { id, closedAt } of await store.asAdministrator((tx) => listAreas(tx), 'people.areas')) {
    if (closedAt !== null) continue
    for (const { name, value } of await store.inArea(id, (tx) => listNewestSettings(tx), 'people.settings')) look(value, `in the Console, area ${id}, ${name}`)
  }
  return [...new Set(places)]
}

const number = (value: number): string => value.toLocaleString('en')
const people = (count: number): string => (count === 1 ? '1 person' : `${number(count)} people`)
const WHY: Record<Extract<AddressState, 'several' | 'taken'>, string> = {
  several: 'several accounts here have this address, and nobody can say which of them it is',
  taken: 'somebody else here has the new address already. It can be the same person, who came with it before this list was given: they stay two',
}

function say(looked: Array<AddressLook<NewAddress>>, places: string[], { isSure }: PeopleCommand, { out, err }: Output): number {
  const of = (...states: AddressState[]) => looked.filter(({ state }) => states.includes(state))
  const given = of('new').length
  if (given === 0) out(isSure ? 'No address was changed.' : 'No address would change.')
  else if (given === 1) out(isSure ? '1 person has the new address now.' : '1 person would get the new address.')
  else out(isSure ? `${number(given)} people have their new addresses now.` : `${number(given)} people would get their new addresses.`)
  if (of('has_it').length > 0) out(`${people(of('has_it').length)} ${of('has_it').length === 1 ? 'has' : 'have'} the new address already.`)
  if (of('nobody').length > 0) out(`${people(of('nobody').length)} of the list ${of('nobody').length === 1 ? 'is' : 'are'} not known here.`)
  const not = of('several', 'taken')
  for (const { line, before, state } of not) err(`Line ${line}, ${before}, stays as it is: ${WHY[state as keyof typeof WHY]}.`)
  if (places.length > 0) {
    out('These settings still name an address of before. Write the new one there too: whoever has a role by their address loses it else with the next sign-in.')
    for (const place of places) out(`    ${place}`)
  }
  if (!isSure && given > 0) out('Nothing was changed. To change it, give the same command with --sure.')
  return not.length > 0 ? 1 : 0
}
