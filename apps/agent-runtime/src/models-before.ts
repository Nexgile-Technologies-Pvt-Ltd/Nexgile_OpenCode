/**
 * The models that the roles of an area had before (MDL-4): those of the settings file where a person has saved something else since, and those that a person saved
 * and changed again. Whoever has chosen another model still finds the old one in the catalogue, with its tests and its price, and can go back to it.
 */
import { PartsSince } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { everyModel, type ModelChoice, modelChoice } from '@nexgile/agent-runtime/models'
import type { AreaSettingsNow } from './area-settings/kinds.ts'

export interface ModelBefore {
  role: string
  one: ModelChoice
}

const START = 'models.'
/** What stands in a role about the model itself. How much it thinks there, and when it steps in, belong to the role. */
const OF_MODEL = ['connection', 'model', 'knownAs', 'prices', 'contextTokens', 'maxOutputTokens', 'sees'] as const
const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Each model of a saved value, as one text. */
export function modelsIn(value: Json): string[] {
  if (!isObject(value)) return []
  const { next, levels } = value
  return [value, ...(Array.isArray(next) ? next : []), ...(isObject(levels) ? Object.values(levels) : [])]
    .flatMap((one) => (isObject(one) && typeof one.connection === 'string' && typeof one.model === 'string' ? [JSON.stringify(OF_MODEL.map((name) => one[name] ?? null))] : []))
}

/** Null: this version would refuse it. */
function modelOf(text: string): ModelChoice | null {
  const said = JSON.parse(text) as Json[]
  return modelChoice.safeParse(Object.fromEntries(OF_MODEL.flatMap((name, index) => (said[index] === null ? [] : [[name, said[index]]])))).data ?? null
}

export class ModelsBefore {
  private readonly saved: PartsSince

  constructor(areaSettings: AreaSettingsNow, private readonly ofFile: (area: string) => Readonly<Record<string, ModelChoice>>) {
    this.saved = new PartsSince({ changes: areaSettings, startsWith: START, partsOf: modelsIn, keeps: true })
  }

  /** Of each role the last one first. Those that work there now are among them. */
  async of(area: string): Promise<ModelBefore[]> {
    const ofFile = Object.entries(this.ofFile(area)).flatMap(([role, choice]) => everyModel(choice).map((one) => ({ role, one })))
    const saved = [...(await this.saved.of(area))].flatMap(([name, parts]) => [...parts.keys()].flatMap((text) => {
      const one = modelOf(text)
      return one ? [{ role: name.slice(START.length), one }] : []
    }))
    return [...ofFile, ...saved].toReversed()
  }
}
