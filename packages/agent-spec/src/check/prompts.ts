/** Prompts of MCP servers: whether their values and what they give fit to where they are used (docs/agents/mcp.md#prompts). */
import { placeOf } from '../mcp/prompt.ts'
import { type DataSchema, filePath, type Read } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** The agent gets the prompt with a sign in place of each value, so its read has to take the sign. */
const takesAnyText = (shape: DataSchema, name: string): boolean =>
  shape.type === 'string' && shape.format === undefined && shape.enum === undefined && (shape.maxLength ?? Infinity) >= placeOf(name).length && (shape.minLength ?? 0) <= placeOf(name).length

const givesText = ({ output }: Read): boolean => output.type === 'object' && output.properties.text?.type === 'string' && (output.required ?? []).every((name) => name === 'text')

export function checkPrompts(known: Known, add: Add): void {
  for (const read of Object.values(known.pkg.reads)) {
    if (!('prompt' in read.call) || givesText(read)) continue
    add({
      code: 'PROMPT_DOES_NOT_FIT', file: filePath('reads', read.id), path: ['output'],
      message: `The read "${read.id}" gives the text of a prompt in the field "text", and its "output" ${output(read)}.`,
      fix: `Write into ${filePath('reads', read.id)}: output: { type: object, properties: { text: { type: string } }, required: [text] }.`,
    })
  }
  for (const agent of Object.values(known.pkg.agents)) {
    const file = filePath('agents', agent.id)
    agent.prompts?.forEach(({ read: id, with: given = {} }, index) => {
      const read = known.read(id)
      if (!read) return
      const path = ['prompts', index]
      if (!('prompt' in read.call)) {
        return add({
          code: 'PROMPT_DOES_NOT_FIT', file, path: [...path, 'read'],
          message: `The read "${id}" gives no prompt: its "call" names none.`,
          fix: `Name a read with "prompt" and "digest" in its "call" ${HERE}, or write "read:${id}" into "tools".`,
        })
      }
      const { properties, required = [] } = read.input
      const missing = required.filter((name) => !Object.hasOwn(given, name))
      if (missing.length > 0) {
        add({
          code: 'PROMPT_DOES_NOT_FIT', file, path: [...path, ...(Object.keys(given).length > 0 ? ['with'] : [])],
          message: `The prompt "${id}" needs a value for ${listed(missing.map((name) => `"${name}"`), 5)}, and there is none.`,
          fix: `Write ${HERE}: with: { ${missing[0]!}: "\${input.${missing[0]!}}" }.`,
        })
      }
      for (const name of Object.keys(given)) {
        const at = [...path, 'with', name]
        const shape = Object.hasOwn(properties, name) ? properties[name]! : undefined
        if (!shape) {
          const names = Object.keys(properties)
          add({
            code: 'PROMPT_DOES_NOT_FIT', file, path: at,
            message: `The prompt "${id}" has no value "${name}".`,
            fix: `${names.length === 0 ? `Take "${name}" out` : `Write one of ${listed(names.map((one) => `"${one}"`), 5).replace(' and ', ' or ')}`} ${HERE}, or add "${name}" to "input" of ${filePath('reads', id)}.`,
          })
        } else if (!takesAnyText(shape, name)) {
          add({
            code: 'PROMPT_DOES_NOT_FIT', file, path: at,
            message: `The read "${id}" does not take every text for "${name}". An agent gets a prompt with a sign in place of each value, and the value beside it.`,
            fix: `Write "${name}: { type: string }" into "input" of ${filePath('reads', id)}.`,
          })
        }
      }
    })
  }
}

function output({ output }: Read): string {
  if (output.type !== 'object' || output.properties.text === undefined) return 'has no field "text"'
  return output.properties.text.type === 'string' ? 'wants other fields too' : 'has a "text" that is none'
}
