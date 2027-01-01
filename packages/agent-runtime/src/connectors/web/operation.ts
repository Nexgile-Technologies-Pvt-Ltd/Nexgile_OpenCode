/** What the package says about a call of the web. The gateway puts the sites of the package beside it. */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { AskWebReadCallSchema, BrowseReadCallSchema, PageReadCallSchema, SearchReadCallSchema, SiteSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Json, JsonObject, ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'

const sites = z.array(SiteSchema).optional()
const OperationSchema = z.union([z.strictObject({ ...SearchReadCallSchema.shape, sites }), z.strictObject({ ...AskWebReadCallSchema.shape, sites }), z.strictObject({ ...PageReadCallSchema.shape, sites }), z.strictObject({ ...BrowseReadCallSchema.shape, sites })])
export type WebOperation = z.infer<typeof OperationSchema>

export function webOperationOf(operation: JsonObject): WebOperation {
  const result = OperationSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no read of the web: ${result.error.issues[0]!.message}`)
  return result.data
}

type Values = Pick<ToolCall, 'input' | 'person'>

/** What a place of the call holds with this input. Undefined: the input leaves it out. `what`: for the sentence of a failure. */
export function filledOf(what: string, template: string, { input, person }: Values): Json | undefined {
  const filled = fillFromInput(template, input, { person })
  if (filled.ok) return filled.value ?? undefined
  if (filled.code === 'missing' && filled.path.length === 0 && /^\$\{input\.[^}]*\}$/.test(template)) return undefined
  throw new CallFailure('refused', 'bad_input', `${what} cannot be made from this input: ${filled.message}`)
}

export function textOf(what: string, template: string, values: Values): string {
  const value = filledOf(what, template, values)
  if (value === undefined || (typeof value === 'string' && value.trim() === '')) throw new CallFailure('refused', 'bad_input', `${what} is missing.`)
  return typeof value === 'string' ? value : JSON.stringify(value)
}
