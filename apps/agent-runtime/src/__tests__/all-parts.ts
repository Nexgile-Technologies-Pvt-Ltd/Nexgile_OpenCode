/**
 * The mode "all on" (RDY-2, docs/agents/new-parts.md): with `NEXGILE_TEST_PARTS=all` every new part is on in every area of a test installation, as at a
 * customer who has turned all of them on. So each test also shows that what it is about works beside all other parts, and CI runs both modes. The area
 * `sales` stays as the settings write it: a second area beside the first one, mostly with none. A test that says what another area is like without a part
 * names what is off there, and has all the others on.
 */
import { partsOver } from '@nexgile/agent-spec/parts'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import type { Settings } from '../settings.ts'

export const ALL_ON = process.env.NEXGILE_TEST_PARTS === 'all'

/** The second area of the settings of most tests (sound-settings.ts). */
const AS_WRITTEN = 'sales'

/** What is off also in the mode "all on": parts in every area that is not `sales`, or by area. `as-written`: the test is about the switches themselves, and has them as its settings say. */
export type Off = 'as-written' | readonly AreaFeature[] | Readonly<Record<string, readonly AreaFeature[] | 'as-written'>>

const isByArea = (off: Off): off is Extract<Off, Readonly<Record<string, unknown>>> => typeof off === 'object' && !Array.isArray(off)
const offIn = (off: Off, area: string): readonly AreaFeature[] | 'as-written' => {
  if (isByArea(off)) return off[area] ?? (area === AS_WRITTEN ? 'as-written' : [])
  return area === AS_WRITTEN ? 'as-written' : off
}

/** The parts of an area in this mode. What stands on a part that is off is off with it. */
export function partsHere(area: string, written: readonly AreaFeature[], off: Off = {}, isAllOn = ALL_ON): AreaFeature[] {
  const without = offIn(off, area)
  if (!isAllOn || without === 'as-written') return [...written]
  const gone = new Set(without.flatMap((name) => [name, ...partsOver(name)]))
  const wrong = written.filter((name) => gone.has(name))
  if (wrong.length > 0) throw new Error(`The settings of this test turn ${wrong.join(', ')} on in "${area}", and it says that they are off there`)
  return AREA_FEATURES.filter((name) => !gone.has(name))
}

export const withPartsHere = (settings: Settings, off: Off = {}): Settings => ({ ...settings, areas: settings.areas.map((area) => ({ ...area, features: partsHere(area.id, area.features, off) })) })

/** The same in the text of a settings file, for a program of its own. */
export function textWithPartsHere(text: string, off: Off = {}, isAllOn = ALL_ON): string {
  if (!isAllOn) return text
  const file = parseDocument(text)
  const areas = file.get('areas')
  if (!isMap(areas)) return text
  for (const { key, value } of areas.items) {
    if (!isMap(value)) continue
    const id = String(isScalar(key) ? key.value : key)
    const written = value.get('features')
    value.set('features', partsHere(id, isSeq(written) ? (written.toJSON() as AreaFeature[]) : [], off, isAllOn))
  }
  return file.toString({ lineWidth: 0 })
}
