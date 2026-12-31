/** What a call to a Git server says (docs/agents/repositories.md): its input has the fields that this call needs, and the output names what the server gives. */
import type { ExprProblem } from '../expr/index.ts'
import type { Action } from '../schema/actions.ts'
import { GIT_INPUT, GIT_OUTPUT, givesGitList, isGitCall } from '../schema/git-calls.ts'
import type { Read } from '../schema/reads.ts'
import { fieldsOf } from './file-calls.ts'
import type { PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }
const TYPES = { string: 'a text. Write "type: string"', integer: 'a whole number. Write "type: integer"' } as const

export function checkGitCall(entry: Read | Action): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const { call, input, output } = entry
  if (!isGitCall(call)) return { errors, warnings }
  const add = (code: ExprProblem['code'], path: PlacePath, message: string) => errors.push({ code, message, from: 0, to: 0, path })
  const { needed, possible } = GIT_INPUT[call.git]

  if ('key_sent_as' in entry && entry.key_sent_as !== 'none') add('wrong_value', ['key_sent_as'], 'No Git server takes a key. After a lost answer the Runtime looks there for the branch and the pull request themselves, so nothing is there twice. Write "none".')
  for (const [name, type] of Object.entries(needed)) {
    if (!Object.hasOwn(input.properties, name)) add('missing', ['input'], `"${call.git}" needs the field "${name}" in its input: ${TYPES[type].replace('. Write ', ', ')}. It needs ${Object.keys(needed).join(', ')}.`)
    else if (input.required?.includes(name) !== true) add('missing', ['input', 'properties', name], `Without "${name}", the server cannot do "${call.git}". Write it into "required".`)
  }
  for (const [name, field] of Object.entries(input.properties)) {
    const type = { ...needed, ...possible }[name]
    if (type !== undefined && (field.type !== type || (field.type === 'string' && field.format !== undefined))) add('wrong_type', ['input', 'properties', name], `"${name}" is ${TYPES[type]}.`)
  }
  if (!output) return { errors, warnings }

  const known = GIT_OUTPUT[call.git]
  const said = `"${call.git}" gives`
  if (givesGitList(call.git)) {
    if (output.type !== 'array' || output.items.type !== 'object') add('wrong_type', ['output'], `"${call.git}" gives a list. The output has to be a list of objects, with any of ${Object.keys(known).join(', ')}.`)
    else {
      if (output.maxItems !== undefined && 'limit' in call && call.limit! > output.maxItems) warnings.push({ code: 'may_be_too_long', message: `Up to ${call.limit} come from this read, and its output takes only ${output.maxItems}. When there are more, the whole answer is refused. Write a smaller "limit", or a larger "maxItems".`, from: 0, to: 0, path: ['call', 'limit'] })
      fieldsOf(output.items, known, ['output', 'items', 'properties'], said, 'this answer', { errors, warnings })
    }
  } else if (output.type !== 'object') add('wrong_type', ['output'], `"${call.git}" gives one thing. The output has to be an object, with any of ${Object.keys(known).join(', ')}.`)
  else fieldsOf(output, known, ['output', 'properties'], said, 'this answer', { errors, warnings })
  return { errors, warnings }
}
