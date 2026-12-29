/** Whether a call gives a file to its system or takes one from it, or says something of it. An area without files cannot do that (docs/agents/files.md). */
import { FIELDS_OF_FILE } from '../expr/index.ts'
import { isFileCall } from '../schema/file-calls.ts'
import type { Action, DataSchema, Read } from '../schema/index.ts'

export function movesFiles({ call, input }: Pick<Read | Action, 'call' | 'input'>): boolean {
  if (isFileCall(call)) return true
  if (!('method' in call)) return false
  if (call.as !== undefined || call.answer?.kind === 'file') return true
  const written = JSON.stringify(call)
  return filesIn(input).some((path) => new RegExp(`(?:\\binput\\.|\\{)${path.replaceAll('.', '\\.')}(?:\\[[^\\]]*\\])?\\.(?:${Object.keys(FIELDS_OF_FILE).join('|')})\\b`).test(written))
}

/** Where a file stands in it, such as `sender.letter`. Of a list, the field that holds it. */
function filesIn(schema: DataSchema, at = ''): string[] {
  if (schema.type === 'string') return schema.format === 'file' ? [at] : []
  if (schema.type === 'array') return filesIn(schema.items, at)
  return schema.type === 'object' ? Object.entries(schema.properties).flatMap(([name, field]) => filesIn(field, at === '' ? name : `${at}.${name}`)) : []
}
