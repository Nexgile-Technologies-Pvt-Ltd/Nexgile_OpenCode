/**
 * What stands still when a part of an area is turned off (RDY-1): what works now, what its administrators have set for it, and the packages that
 * use it. Nothing of it is deleted, and all of it goes on when the part is on again. So whoever turns a part off reads this first.
 */
import type { StoredSetting } from '@nexgile/agent-runtime/area-settings'
import { featuresOf } from '@nexgile/agent-runtime/releases'
import { type AreaTx, countOpenRunsOf, countWorkOfParts, type WorkOfParts } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { partsOver } from '@nexgile/agent-spec/parts'
import type { SettingOfPages } from '../area-settings/names.ts'
import type { AreaFeature } from '../features.ts'

/** What is counted in the tables of each part. */
const WORK: Readonly<Partial<Record<AreaFeature, readonly WorkOfParts[]>>> = {
  a2a: ['tasksOfOthers'],
  channels: ['talks'],
  chat: ['conversations'],
  computers: ['computers'],
  flows: ['askedOutside'],
  knowledge: ['bases', 'sources'],
  knowledge_facts: ['basesWithFacts', 'graphsOutside'],
  outside_index: ['basesOutside'],
  programs: ['webhooks'],
  workbench: ['workbenches'],
}

/** `looserRules`: settings of the Console that are stricter than what holds without the part. `parts`: others that stand on it. `releases`: packages that use it, by name. `runs`: of these packages, not over yet. A setting of the Console has its own name, and all of them together are `settings`. */
export type StopKind = WorkOfParts | 'looserRules' | 'parts' | 'releases' | 'runs' | 'settings' | SettingOfPages

export interface Stopping {
  what: StopKind
  count: number
  /** Of parts, packages and settings: the first of them. */
  names: string[]
}

const MOST_NAMES = 5
const stopping = (what: StopKind, names: readonly string[]): Stopping[] => (names.length === 0 ? [] : [{ what, count: names.length, names: names.slice(0, MOST_NAMES) }])

export interface AroundStops {
  /** The parts that the area has now. */
  on(areaId: string): readonly AreaFeature[]
  /** What of the area is set in the Console. */
  stored(areaId: string): ReadonlyMap<string, StoredSetting>
  /** The names of the settings that still hold when the area has only these parts. */
  stillHold(areaId: string, parts: readonly AreaFeature[], stored: ReadonlyMap<string, StoredSetting>): ReadonlySet<string>
  /** Of those that do not hold then: the names where what holds in their place allows more, so that no administrator loosens them alone in this way. */
  looser(areaId: string, parts: readonly AreaFeature[], stored: ReadonlyMap<string, StoredSetting>): readonly string[]
  inUse(areaId: string): Promise<ReadonlyArray<{ digest: string; pkg: AgentPackage; isActive: boolean }>>
}

const goingOff = (now: readonly AreaFeature[], part: AreaFeature): readonly AreaFeature[] => [part, ...partsOver(part).filter((name) => now.includes(name))]

/** The rules that become looser when this part goes off: a second administrator agrees to that, as to every other way to loosen them. */
export const rulesOver = ({ on, stored, looser }: Pick<AroundStops, 'on' | 'stored' | 'looser'>) => (areaId: string, part: AreaFeature): readonly string[] => {
  const off = goingOff(on(areaId), part)
  return looser(areaId, on(areaId).filter((name) => !off.includes(name)), stored(areaId))
}

/** Asked in two steps: the packages are opened before the transaction, because whoever holds a connection to the database never waits for a second one. */
export function whatStops({ on, stored, stillHold, looser, inUse }: AroundStops) {
  const rules = rulesOver({ on, stored, looser })
  return async (areaId: string): Promise<(tx: AreaTx, part: AreaFeature, now: Date) => Promise<Stopping[]>> => {
    const releases = await inUse(areaId)
    return async (tx, part, now) => {
      const off = goingOff(on(areaId), part)
      const using = releases.filter(({ pkg }) => featuresOf(pkg).some((name) => (off as readonly string[]).includes(name)))
      const work = off.flatMap((name) => WORK[name] ?? [])
      const counts = await countWorkOfParts(tx, work, now)
      const runs = await countOpenRunsOf(tx, using.map(({ digest }) => digest))
      const all = stored(areaId)
      const still = stillHold(areaId, on(areaId).filter((name) => !off.includes(name)), all)
      const gone = [...all].flatMap(([name, { kind, not, row }]) => (kind && kind.id !== 'parts' && not === null && row.value !== null && !still.has(name) ? [{ id: kind.id as SettingOfPages, key: kind.key ?? name }] : []))
      return [
        ...stopping('looserRules', rules(areaId, part)),
        ...stopping('parts', off.slice(1)),
        ...work.flatMap((what) => (counts[what] > 0 ? [{ what, count: counts[what], names: [] }] : [])),
        ...(runs > 0 ? [{ what: 'runs' as const, count: runs, names: [] }] : []),
        ...stopping('releases', [...new Set(using.filter(({ isActive }) => isActive).map(({ pkg }) => pkg.manifest.name))].sort()),
        // with the part "settings" all of them go, whatever they are about
        ...(part === 'settings'
          ? stopping('settings', gone.map(({ id, key }) => (id === key ? id : `${id}.${key}`)).sort())
          : [...Map.groupBy(gone, ({ id }) => id)].flatMap(([id, ones]) => stopping(id, ones.map(({ key }) => key).sort()))),
      ]
    }
  }
}

const WORDS: Partial<Record<StopKind, [one: string, more: string]>> = {
  alerts: ['alert is set', 'alerts are set'],
  askedOutside: ['person outside was asked and has not answered', 'people outside were asked and have not answered'],
  bases: ['knowledge base is there', 'knowledge bases are there'],
  basesOutside: ['knowledge base is searched in an index outside', 'knowledge bases are searched in an index outside'],
  basesWithFacts: ['knowledge base keeps facts', 'knowledge bases keep facts'],
  budgets: ['budget is set', 'budgets are set'],
  channels: ['chat program is set up', 'chat programs are set up'],
  computers: ['computer is at work', 'computers are at work'],
  connectionChoices: ['connection has several choices', 'connections have several choices'],
  connections: ['connection is set up', 'connections are set up'],
  conversations: ['conversation is open', 'conversations are open'],
  eventAddresses: ['address for events is set up', 'addresses for events are set up'],
  graphsOutside: ['knowledge base has its facts in a graph outside, too', 'knowledge bases have their facts in a graph outside, too'],
  linkPlaces: ['place gives links to files', 'places give links to files'],
  looserRules: ['rule becomes looser without it, so a second administrator has to agree', 'rules become looser without it, so a second administrator has to agree'],
  memoryServices: ['memory service is set up', 'memory services are set up'],
  modelConnections: ['connection to a model is set up', 'connections to models are set up'],
  outsidePlaces: ['place outside of this network is connected', 'places outside of this network are connected'],
  pageServices: ['service that reads pages is connected', 'services that read pages are connected'],
  parts: ['other part stands on it', 'other parts stand on it'],
  releases: ['package uses it', 'packages use it'],
  reports: ['report goes out by itself', 'reports go out by themselves'],
  runs: ['run of these packages is not over', 'runs of these packages are not over'],
  schedules: ['schedule is set', 'schedules are set'],
  sources: ['source is read again and again', 'sources are read again and again'],
  talks: ['conversation is open in a chat program', 'conversations are open in chat programs'],
  tasksOfOthers: ['task of another agent is not over', 'tasks of other agents are not over'],
  webhooks: ['address is called when a run is over', 'addresses are called when a run is over'],
  workbenches: ['workbench is at work', 'workbenches are at work'],
}

/** For whoever asks without the Console, and for the record: `2 conversations are open.` */
export function sayStopping({ what, count, names }: Stopping): string {
  const words = WORDS[what] ?? ['setting of the Console holds only with it', 'settings of the Console hold only with it']
  return `${count} ${words[count === 1 ? 0 : 1]}${names.length === 0 ? '' : ` (${names.join(', ')}${count > names.length ? ', …' : ''})`}.`
}

/** By which a person says that they know: `stops_conversations`. */
export const stopCode = ({ what }: Pick<Stopping, 'what'>): string => `stops_${what.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`
