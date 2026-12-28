/** Two versions of a worker can be there at once, and say other things about the shape of the same function. A call goes only to one that fits. */
import { checkData, type DataSchema, fitData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { FunctionName, OfferedFunction } from '../store/index.ts'

export const offers = (offered: FunctionName, asked: FunctionName): boolean => offered.name === asked.name && offered.version === asked.version && offered.kind === asked.kind

/** Whether a function that gives `offered` gives everything that `needed` asks for. How long a text or how large an amount is, only the answer itself shows. */
export function gives(offered: DataSchema, needed: DataSchema): boolean {
  if (offered.type !== needed.type || (offered.nullable === true && needed.nullable !== true)) return false
  if (offered.type === 'string' && needed.type === 'string') return needed.format === undefined || (offered.format === needed.format && offered.database === needed.database)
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

/**
 * Why none of these functions can take a call, for the person who looks after the workers. Null: one of them can. `input`: null when nobody
 * knows it yet. `shapes`: what is known of the functions that have its name, version and kind, when `known` says only what they are called.
 */
export function misfit(
  call: FunctionName & { outputSchema: JsonObject | null },
  input: Json,
  known: readonly (FunctionName | OfferedFunction)[],
  { shapes = known.filter((one) => offers(one, call)), who = 'The workers that are there' }: { shapes?: readonly OfferedFunction[]; who?: string } = {},
): string | null {
  const same = known.filter(({ name }) => name === call.name)
  if (same.length === 0) return `${who} do not offer it.`
  const version = same.filter((one) => one.version === call.version)
  if (version.length === 0) return `The workers that are there offer it in ${listed('the version', 'the versions', same.map((one) => one.version))}.`
  if (!version.some(({ kind }) => kind === call.kind)) return `The workers that are there offer it as "${version[0]!.kind}", and the package uses it as "${call.kind}".`
  if (shapes.length === 0) return null
  const fitting = shapes.filter((one) => outputFits(one, call.outputSchema))
  if (fitting.length === 0) return 'The workers that are there say that it gives something else than the release needs. Give the function another version when its output changes.'
  if (input !== null && !fitting.some((one) => inputFits(one, input))) return 'The workers that are there say that it takes another input than the release gives. Give the function another version when its input changes.'
  return null
}

const listed = (one: string, several: string, values: string[]): string => {
  const all = [...new Set(values)].slice(0, 10).map((value) => `"${value}"`)
  return `${all.length === 1 ? one : several} ${all.join(', ')}`
}
