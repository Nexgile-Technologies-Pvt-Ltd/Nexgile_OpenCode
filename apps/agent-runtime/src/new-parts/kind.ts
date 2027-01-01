/**
 * The parts of an area as settings `parts.<name>` (RDY-1, #2127): an administrator turns one on or off in the Console, with a reason, and every
 * copy of the program has it a moment later. The rules stand here and not on the page, so they hold for whoever asks the routes of the settings, too:
 *
 * - what the settings file names under `features` stays with the file, and what the area began with goes off like a part that somebody turned on
 * - a part goes on only when the parts under it are on, and what it cannot work without is there
 * - whoever turns one off says first that they know what stands still
 * - a second administrator agrees where a rule becomes looser without the part, as wherever else somebody loosens it
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { AreaTx } from '@nexgile/agent-runtime/store'
import { AREA_PARTS, partsUnder } from '@nexgile/agent-spec/parts'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import type { NeedNow } from './needs.ts'
import type { PartsNow } from './now.ts'
import { sayStopping, stopCode, type Stopping } from './stops.ts'

export interface AroundParts {
  needs(areaId: string, parts: readonly AreaFeature[]): Promise<ReadonlyMap<AreaFeature, readonly NeedNow[]>>
  /** The rules that become looser without this part. */
  rulesOver(areaId: string, part: AreaFeature): readonly string[]
  stops(areaId: string): Promise<(tx: AreaTx, part: AreaFeature, now: Date) => Promise<Stopping[]>>
}

const NEEDS_WORDS: Readonly<Record<NeedNow['kind'], string>> = {
  model: 'a model for this work',
  box: 'the service of the sealed boxes ("boxes" in the settings file)',
  browser_box: 'boxes with a browser from the service of the sealed boxes',
  computer_box: 'computers that stay open from the service of the sealed boxes',
  workbench_box: 'workbenches with a shell from the service of the sealed boxes',
  studio: 'the connection of this Runtime with Studio ("studio" in the settings file)',
  mail: 'a server for emails ("mail" in the settings file)',
  office: 'the service that opens old Office files ("office" in the settings file)',
  closed_process: 'the closed process that comes with the Runtime',
}
const sayNeed = ({ kind, roles, why }: NeedNow): SettingProblem => ({
  path: [],
  message: `needs ${NEEDS_WORDS[kind]}${kind === 'model' ? `: ${roles.map((role) => `"models.${role}"`).join(' or ')}` : ''}${why === null ? '' : `. ${why}`}`,
})

export function partsKind(parts: PartsNow, clock: Pick<Clock, 'now'>, around?: AroundParts): KeyedKind<boolean> {
  const without = new Map<string, Readonly<Record<string, boolean>>>()
  const ofFile = (areaId: string): Readonly<Record<string, boolean>> => {
    if (!without.has(areaId)) without.set(areaId, Object.fromEntries([...parts.inFile(areaId), ...parts.fromStart(areaId)].map((name) => [name, true])))
    return without.get(areaId)!
  }
  return keyedKind<boolean>({
    key: new RegExp(`^(?:${AREA_FEATURES.join('|')})$`),
    console: { how: 'beside' },
    second: 'never',
    forRuns: 'at_once',
    ofFile,
    isInFile: (areaId, name) => parts.inFile(areaId).includes(name as AreaFeature),
    read: (_id, value) => (typeof value === 'boolean' ? { ok: true, value } : { ok: false, problems: [{ path: [], message: 'must be true for on or false for off' }] }),
    write: (value) => value,
    needs(_id, would, _now, key) {
      if (would[key] !== true) return []
      return partsUnder(key as AreaFeature).filter((name) => would[name] !== true).map((name) => ({ path: [], message: `needs the part "${name}" (${AREA_PARTS[name].title.en}), which is off in this area. Turn that one on first, or both together` }))
    },
    async look(areaId, value, key) {
      if (!value || !around) return []
      const needs = (await around.needs(areaId, [key as AreaFeature])).get(key as AreaFeature) ?? []
      return needs.filter(({ must, isThere }) => must && !isThere).map(sayNeed)
    },
    ...(around && {
      async users(areaId) {
        const stops = await around.stops(areaId)
        return {
          // what begins in this moment stands still a moment later, as what the person has read about
          hold: async () => {},
          problems: async () => [],
          async doubts(tx, { key, before, after }) {
            if (before !== true || after === true) return []
            return (await stops(tx, key as AreaFeature, clock.now())).map((one) => ({ code: stopCode(one), message: sayStopping(one) }))
          },
          asksTwo: ({ key, before, after }) => before === true && after !== true && around.rulesOver(areaId, key as AreaFeature).length > 0,
        }
      },
    }),
  })
}
