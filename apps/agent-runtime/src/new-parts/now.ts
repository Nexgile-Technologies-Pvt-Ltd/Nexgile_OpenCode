/**
 * Which parts an area has at this moment (RDY-1, docs/agents/new-parts.md): those that the settings file names, those that an administrator turned on in
 * the Console, and those that it began with when it was made, until an administrator turns them off (RDY-2). Everything that asks looks at `features` of the area. So the lists of a program that works are its own, and they
 * grow and shrink where they stand when a change comes in: whoever holds one, holds the one of now.
 */
import { partsUnder } from '@nexgile/agent-spec/parts'
import { AREA_FEATURES, type AreaFeature, isFeature } from '../features.ts'

type WithParts = { areas: ReadonlyArray<{ id: string; features: AreaFeature[] }> }

/** The same settings with lists of parts of their own, so that what a program changes in them reaches nobody else. */
export const withOwnParts = <Given extends WithParts>(settings: Given): Given =>
  ({ ...settings, areas: settings.areas.map((area) => ({ ...area, features: [...area.features] })) })

export interface PartsNow {
  /** What the settings file names. No page changes that. */
  inFile(areaId: string): readonly AreaFeature[]
  /** What the area began with when it was made, and the settings file does not name. A page turns it off, and on again. */
  fromStart(areaId: string): readonly AreaFeature[]
  /**
   * Whether an administrator has turned this part off, or one that it stands on. What it has waits then until it goes on again, so nobody takes it for
   * something that the area does not want any more and puts it away. A part that nobody ever turned on, or that left the settings file, does not wait.
   */
  rests(areaId: string, name: AreaFeature): boolean
  /** What holds of the setting `parts` from now on, and which of them somebody has ever turned on or off. */
  take(areaId: string, value: unknown, changed: ReadonlySet<string>): void
}

/** `began`: what each area began with, as the store says it. A name that this version does not know is one of a newer version, and does nothing here. */
export function partsNow({ areas }: WithParts, began: ReadonlyMap<string, readonly string[]> = new Map()): PartsNow {
  const files = new Map(areas.map(({ id, features }) => [id, [...features]] as const))
  const starts = new Map(areas.map(({ id, features }) => [id, (began.get(id) ?? []).filter(isFeature).filter((name) => !features.includes(name)).sort()] as const))
  const turnedOnce = new Map<string, ReadonlySet<string>>()
  return {
    inFile: (areaId) => files.get(areaId) ?? [],
    fromStart: (areaId) => starts.get(areaId) ?? [],
    rests: (areaId, name) => turnedOnce.get(areaId)?.has(name) === true && !areas.some(({ id, features }) => id === areaId && features.includes(name)),
    take(areaId, value, changed) {
      const area = areas.find(({ id }) => id === areaId)
      if (!area) return
      const file = files.get(areaId)!
      const turned = value as Readonly<Partial<Record<AreaFeature, boolean>>>
      turnedOnce.set(areaId, changed)
      const isOn = (name: AreaFeature): boolean => file.includes(name) || turned[name] === true
      // one that stands on a part which is off does nothing, and goes on by itself when that one does
      const added = AREA_FEATURES.filter((name) => !file.includes(name) && isOn(name) && partsUnder(name).every(isOn))
      area.features.splice(0, area.features.length, ...(added.length === 0 ? file : [...file, ...added].toSorted()))
    },
  }
}
