/** Two versions of a worker can be there at once, and say other things about the shape of the same function. A call goes only to one that fits. */
import { checkData, type DataSchema, fitData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { FunctionName, OfferedFunction } from '../store/index.ts'

export const offers = (offered: FunctionName, asked: FunctionName): boolean => offered.name === asked.name && offered.version === asked.version && offered.kind === asked.kind

/** Whether a function that gives `offered` gives everything that `needed` asks for. How long a text or how large an amount is, only the answer itself shows. */
export function gives(offered: DataSchema, needed: DataSchema): boolean {
  if (offered.type !== needed.type || (offered.nullable === true && needed.nullable !== true)) return false
  if (offered.type === 'string' && needed.type === 'string') return needed.format === undefined || offered.format === needed.format
  if (offered.type === 'array' && needed.type === 'array') return gives(offered.items, needed.items)
  if (offered.type !== 'object' || needed.type !== 'object') return true
  return Object.entries(needed.properties).every(([name, field]) => {
    const isNeeded = needed.required?.includes(name) ?? false
    if (!Object.hasOwn(offered.properties, name)) return !isNeeded
    return (!isNeeded || (offered.required?.includes(name) ?? false)) && gives(offered.properties[name]!, field)
  })
}

export const outputFits = (offered: OfferedFunction, outputSchema: JsonObject | null): boolean => !offered.output || !outputSchema || gives(offered.output as unknown as DataSchema, outputSchema as unknown as DataSchema)

export function inputFits(offered: OfferedFunction, input: Json): boolean {
  if (!offered.input) return true
  const schema = offered.input as unknown as DataSchema
  // an amount that the package sends as a number is one for `fitData` alone, and a field that nobody knows is one for `checkData` alone
  return fitData(schema, input).ok && checkData(schema, input).every(({ code }) => code !== 'unknown_field')
}
