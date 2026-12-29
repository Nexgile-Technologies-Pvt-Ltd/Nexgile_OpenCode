/**
 * `stops list`, `stops set` and `stops lift`: the switches for whoever may use the server, when the sign-in service, Studio, a model or the
 * Runtime itself is down. They need the settings and the database and nothing else: whether a stop goes by a name that is there, they say after it
 * is set, as far as they can look. Only they stop the whole Runtime.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { StoredReleases } from '@nexgile/agent-runtime/releases'
import { coveredBy, goesByName, type NewStop, type OpenStop, StopSwitches } from '@nexgile/agent-runtime/stops'
import { listAreas, openStore, type Store } from '@nexgile/agent-runtime/store'
import { createAreaSettings } from './area-settings-part.ts'
import { reason as reasonField } from './http/fields.ts'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'
import { coveredNow } from './stop-names.ts'
import { createStudioTrust } from './studio-trust-part.ts'

export const STOPS_USAGE = `Usage: stops list [--area <area>]
       stops set --everything --form pause|end --reason <why>
       stops set --area <area> --form pause|end --reason <why>
                 [--run <id> | --agent <id> | --workflow <id> | --release <id> | --tool <id> | --connection <id> | --model <id>]
                 [--allows-reserve]    of a model or a connection: the reserve model answers in its place
       stops lift --stop <id> --reason <why>
Each takes --by <your name> for the record, and --settings <file>. Without --by, the record has the login on this machine.`

const text = { type: 'string' } as const
const yes = { type: 'boolean' } as const
const TARGETS = ['run', 'agent', 'workflow', 'release', 'tool', 'connection', 'model'] as const
const COMMON = { settings: text, by: text }
const OPTIONS = {
  list: { ...COMMON, area: text },
  set: { ...COMMON, area: text, everything: yes, form: text, reason: text, 'allows-reserve': yes, run: text, agent: text, workflow: text, release: text, tool: text, connection: text, model: text },
  lift: { ...COMMON, stop: text, reason: text },
} as const

export type StopsCommand = { settings?: string; by: string } & (
  | { what: 'list'; area?: string }
  | { what: 'set'; everything: true; form: NewStop['form']; reason: string }
  | { what: 'set'; everything: false; area: string; stop: NewStop }
  | { what: 'lift'; stop: string; reason: string }
)

/** Null: this is no such command. A stop that is not said clearly is refused, and nothing is guessed. */
export function readStopsCommand(args: string[]): StopsCommand | null {
  const [what, ...rest] = args
  if (what === undefined || !Object.hasOwn(OPTIONS, what)) return null
  let values: Record<string, string | boolean | undefined>
  try {
    values = parseArgs({ args: rest, options: OPTIONS[what as keyof typeof OPTIONS], allowPositionals: false }).values as typeof values
  } catch {
    return null
  }
  if (Object.values(values).includes('')) return null
  const { settings, area, everything = false, form, stop } = values as { settings?: string; area?: string; everything?: boolean; form?: string; stop?: string }
  const common = { by: (values.by as string | undefined) ?? loginName(), ...(settings !== undefined && { settings }) }
  if (what === 'list') return { what, ...common, ...(area !== undefined && { area }) }

  const { success, data: reason } = reasonField('is missing').safeParse(values.reason)
  if (!success) return null
  if (what === 'lift') return stop === undefined ? null : { what, stop, reason, ...common }

  if (form !== 'pause' && form !== 'end') return null
  const named = TARGETS.filter((name) => values[name] !== undefined)
  const allowsReserve = values['allows-reserve'] === true
  if (everything) return area !== undefined || named.length > 0 || allowsReserve ? null : { what: 'set', everything, form, reason, ...common }
  if (area === undefined || named.length > 1) return null
  const [covers = 'area' as const] = named
  return { what: 'set', everything, area, stop: { covers, id: covers === 'area' ? null : (values[covers] as string), form, allowsReserve, reason }, ...common }
}

const runs = (count: number): string => `${count.toLocaleString('en')} ${count === 1 ? 'run' : 'runs'}`
const describe = ({ covers, id, form }: Pick<OpenStop, 'covers' | 'id' | 'form'>): string => `${form === 'pause' ? 'pauses' : 'ends'} ${covers === 'runtime' ? 'everything' : covers === 'area' ? 'the whole area' : `the ${covers} ${id}`}`

/** Runs the command; the answer is the exit code. 1: it was refused, or there is nothing of that name. */
export async function stopsCommand(command: StopsCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const store = await openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, env)).values, connections: Math.min(settings.database.connections, 2) })
  try {
    const switches = new StopSwitches({ store, clock: systemClock })
    const areas = (await store.asAdministrator(listAreas, 'stops.areas')).map(({ id }) => id)
    const named = 'area' in command ? command.area : undefined
    if (named !== undefined && !areas.includes(named)) {
      output.err(`There is no area ${JSON.stringify(named)}. There are: ${areas.join(', ')}`)
      return 1
    }
    switch (command.what) {
      case 'list':
        return await list(switches, named === undefined ? areas : [named], output)
      case 'set':
        return await set(switches, command, output, (area, stop) => sayName(settings, store, area, stop))
      case 'lift':
        return await lift(switches, areas, command, output)
    }
  } finally {
    await store.close()
  }
}

async function list(switches: StopSwitches, areas: string[], output: Output): Promise<number> {
  let found = 0
  for (const area of areas) {
    for (const stop of await switches.list(area)) {
      found++
      output.out(`${stop.stopId}  ${area}: ${describe(stop)}. Since ${stop.at}, by ${stop.byName ?? stop.by}: ${JSON.stringify(stop.reason)}. ${stop.waitingRuns === 0 ? 'No run waits' : `${runs(stop.waitingRuns)} ${stop.waitingRuns === 1 ? 'waits' : 'wait'}`} at it.`)
    }
  }
  if (found === 0) output.out('Nothing is stopped.')
  return 0
}

async function set(switches: StopSwitches, command: Extract<StopsCommand, { what: 'set' }>, output: Output, aboutName: (area: string, stop: NewStop) => Promise<string | null>): Promise<number> {
  const result = command.everything
    ? { kind: 'set' as const, stop: await switches.setForAll(command, command.by) }
    : await switches.set(command.area, command.stop, { kind: 'server', name: command.by })
  if (result.kind === 'refused') {
    output.err(result.message)
    return 1
  }
  output.out(`The stop ${result.stop.stopId} holds now: it ${describe(result.stop)}.`)
  if (result.stop.form === 'end') output.out('A Runtime that runs ends the runs that it covers in the next seconds. One that does not ends them when it starts.')
  output.out(`To let it go on: stops lift --stop ${result.stop.stopId} --reason <why>`)
  const about = command.everything ? null : await aboutName(command.area, command.stop)
  if (about !== null) output.out(about)
  return 0
}

const NO_LOG = { info: () => {}, warn: () => {}, error: () => {} }
/** What there is to say about the name of a stop, or null. The Runtime does not have to run for it. */
async function sayName(settings: Settings, store: Store, area: string, stop: NewStop): Promise<string | null> {
  if (!goesByName(stop.covers)) return null
  const areaSettings = await createAreaSettings({ settings, store, clock: systemClock, log: NO_LOG }).then((made) => made.areaSettings, () => null)
  const { studioTrust: pageKeys } = await createStudioTrust({ settings, store, clock: systemClock, log: NO_LOG })
  const releases = new StoredReleases({ store, clock: systemClock, keys: settings.releases.keys, pageKeys, models: () => ({}), isForTests: (id) => settings.areas.find((one) => one.id === id)?.forTests ?? false })
  return (areaSettings ? await coveredNow({ releases, areaSettings, log: NO_LOG }, area, stop) : coveredBy(stop, null)).message
}

async function lift(switches: StopSwitches, areas: string[], { stop, reason, by }: Extract<StopsCommand, { what: 'lift' }>, output: Output): Promise<number> {
  for (const area of areas) {
    let end = await switches.lift(area, stop, reason, { kind: 'server', name: by })
    if (end === 'not_found') continue
    if (end === 'of_the_runtime') end = (await switches.liftForAll(stop, reason, by)) ? 'lifted' : 'over'
    if (end === 'over') {
      output.err('This stop is over already.')
      return 1
    }
    output.out('The stop is over. What waited goes on by itself, unless another stop covers it: see stops list.')
    return 0
  }
  output.err(`There is no stop ${JSON.stringify(stop)}`)
  return 1
}
