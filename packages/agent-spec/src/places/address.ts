/** The values that stand in the address of a text of an MCP server (docs/agents/mcp.md#texts). One that can never be made is found before the first run. */
import { sayType, typeOfData } from '../expr/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import { addressFields } from '../mcp/resource.ts'
import type { Read } from '../schema/reads.ts'
import type { PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }

export function checkAddress({ call, input }: Pick<Read, 'call' | 'input'>): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  if (!('resource' in call)) return { errors, warnings }
  const type = typeOfData(input)
  const fields = type.kind === 'object' ? type.fields : {}
  for (const [part, sign, names] of call.resource.matchAll(/\{([+#./;?&]?)([^{}]*)\}/g)) {
    for (const name of new Set(addressFields(`{${names!}}`))) {
      const from = call.resource.indexOf(part)
      const say = (to: Problem[], code: ExprProblem['code'], message: string) => to.push({ code, message, from, to: from + part.length, path: ['call', 'resource'] })
      const field = Object.hasOwn(fields, name) ? fields[name]! : undefined
      if (!field) say(errors, 'unknown_reference', `There is no field "${name}" in the input of this read.`)
      else if (field.type.kind === 'list' || field.type.kind === 'object') say(errors, 'wrong_type', `"{${name}}" is a part of the address. It has to be one value, and it is ${sayType(field.type)}.`)
      // what stands behind "?" may be left out
      else if (field.optional && !'?&;'.includes(sign || ' ')) say(warnings, 'may_be_missing', `\${input.${name}} may be missing, and it is a part of the address: then nothing is read, and this stops the run.`)
    }
  }
  return { errors, warnings }
}
