/** Whether a call gives a file to its system or takes one from it, or says something of it. An area without files cannot do that (docs/agents/files.md). */
import { FIELDS_OF_FILE } from '../expr/index.ts'
import { isFileCall } from '../schema/file-calls.ts'
import type { Action, DataSchema, Read } from '../schema/index.ts'

export function movesFiles({ call, input }: Pick<Read | Action, 'call' | 'input'>): boolean {
  if (isFileCall(call)) return true
  if (!('method' in call)) return false
  if (call.as !== undefined || call.answer?.kind === 'file') return true
  return says(call, input, Object.keys(FIELDS_OF_FILE))
}

/** Whether it gives its system a link to a file. An area has to allow that with a setting of its own (docs/agents/files.md#links-to-a-file). */
export const linksFiles = ({ call, input }: Pick<Read | Action, 'call' | 'input'>): boolean => 'method' in call && says(call, input, ['link'])

/** Whether one of these fields of a file stands in the call. */
function says(call: Read['call'] | Action['call'], input: DataSchema, fields: readonly string[]): boolean {
  const written = JSON.stringify(call)
  return filesIn(input).some((path) => new RegExp(`(?:\\binput\\.|\\{)${path.replaceAll('.', '\\.')}(?:\\[[^\\]]*\\])?\\.(?:${fields.join('|')})\\b`).test(written))
}

/** Where a file stands in it, such as `sender.letter`. Of a list, the field that holds it. */
function filesIn(schema: DataSchema, at = ''): string[] {
  if (schema.type === 'string') return schema.format === 'file' ? [at] : []
  if (schema.type === 'array') return filesIn(schema.items, at)
  return schema.type === 'object' ? Object.entries(schema.properties).flatMap(([name, field]) => filesIn(field, at === '' ? name : `${at}.${name}`)) : []
}
