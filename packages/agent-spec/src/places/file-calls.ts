/** What a call about files there says (docs/agents/file-places.md): the place fits the system, what is put is a file, and the output names what is known of one. */
import { checkValue, INSIDE_CALL, sayType, typeOfData } from '../expr/index.ts'
import type { ExprProblem, ExprType, ExprTypes } from '../expr/index.ts'
import type { Action } from '../schema/actions.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { FILE_DONE, FILE_THERE, isFileCall, WAYS_OF_KIND } from '../schema/file-calls.ts'
import type { FileCall } from '../schema/file-calls.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Read } from '../schema/reads.ts'
import type { Place, PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }
type Folder = Extract<FileCall, { files_in: unknown }>['files_in']

/** The texts of the call, each with its place. */
export function placesOfFileCall(call: FileCall, types: ExprTypes, result: Extract<Place, { form: 'template' }>['result']): Place[] {
  const one = (path: PlacePath, text: string | undefined): Place[] => (text === undefined ? [] : [{ form: 'template', path: ['call', ...path], text, types, result }])
  const folder = (name: string, place: Folder): Place[] => (typeof place === 'string' ? one([name], place) : one([name, 'record'], place.record))
  if ('files_in' in call) return [...folder('files_in', call.files_in), ...one(['named'], call.named)]
  if ('put' in call) return [...one(['put'], call.put), ...folder('into', call.into), ...one(['name'], call.name)]
  if ('make_folder' in call) return one(['make_folder'], call.make_folder)
  return [...('fetch' in call ? one(['fetch'], call.fetch) : one(['remove_file'], call.remove_file)), ...one(['from', 'record'], call.from?.record)]
}

const WHY_NOT: Readonly<Record<string, string>> = {
  servicenow: 'ServiceNow never puts one file in the place of another. A second one with the same name stands beside the first',
  others: 'In a folder two files never have the same name',
}

export function checkFileCall(entry: Read | Action, all: AgentPackage['connections']): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const { call, output } = entry
  if (!isFileCall(call)) return { errors, warnings }
  const add = (to: Problem[], code: ExprProblem['code'], path: PlacePath, message: string) => to.push({ code, message, from: 0, to: 0, path })
  const connections = all?.connections ?? {}
  const kind = Object.hasOwn(connections, entry.connection) ? connections[entry.connection]!.kind : undefined
  const ways = kind !== undefined && Object.hasOwn(WAYS_OF_KIND, kind) ? WAYS_OF_KIND[kind]! : null

  if ('key_sent_as' in entry && entry.key_sent_as !== 'none') add(errors, 'wrong_value', ['key_sent_as'], 'No system takes a key with a file. After a lost answer the Runtime looks there for the file itself, so it is never put there twice. Write "key_sent_as: none".')
  // a kind that has no files is said once, with the connection
  if (ways !== null) {
    const place = 'files_in' in call ? (['files_in', call.files_in] as const) : 'put' in call ? (['into', call.into] as const) : null
    if (place && kind === 'servicenow' && typeof place[1] === 'string') add(errors, 'wrong_type', ['call', place[0]], 'In ServiceNow a file belongs to a record. Write { table: incident, record: "${input.ticketId}" }.')
    if (place && kind !== 'servicenow' && typeof place[1] !== 'string') add(errors, 'wrong_type', ['call', place[0]], 'Files stand in folders there, and this is a record. Write the folder: "Claims/2026".')
    if (('fetch' in call || 'remove_file' in call) && kind === 'servicenow' && call.from === undefined) add(errors, 'missing', ['call', 'from'], 'Say to which record the file belongs, so that nobody gets a file of another one: "from: { table: incident, record: "${input.ticketId}" }".')
    if (('fetch' in call || 'remove_file' in call) && kind !== 'servicenow' && call.from !== undefined) add(errors, 'wrong_value', ['call', 'from'], 'Files stand in folders there, and no record has them. Take "from" out.')
    if ('make_folder' in call && kind === 'servicenow') add(errors, 'wrong_value', ['call', 'make_folder'], 'ServiceNow has no folders. A file belongs to a record there.')
    if ('put' in call && call.when_there !== undefined && !ways.includes(call.when_there)) {
      add(errors, 'wrong_value', ['call', 'when_there'], `${WHY_NOT[kind!] ?? WHY_NOT.others}. Write ${ways.map((way) => `"${way}"`).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`)
    }
  }
  for (const [path, text] of foldersOf(call)) {
    const wrong = folderProblem(text)
    if (wrong) add(errors, 'wrong_value', ['call', path], wrong)
  }
  if ('put' in call) {
    const { type, errors: wrong } = checkValue(call.put, { input: typeOfData(entry.input), ...INSIDE_CALL })
    if (wrong.length === 0 && !isFileType(type)) add(errors, 'wrong_type', ['call', 'put'], `A file is put there, and this is ${sayType(type)}. Name a field of the input that says "format: file", and nothing beside it: "\${input.letter}".`)
  }
  if (!output) return { errors, warnings }

  if ('files_in' in call) {
    if (output.type !== 'array' || output.items.type !== 'object') add(errors, 'wrong_type', ['output'], 'This read gives a list of files. The output has to be a list of objects.')
    else {
      if (output.maxItems !== undefined && call.limit > output.maxItems) add(warnings, 'may_be_too_long', ['call', 'limit'], `Up to ${call.limit} come from this read, and its output takes only ${output.maxItems}. When there are more, the whole read is refused. Write "limit: ${output.maxItems}", or "maxItems: ${call.limit}" in the output.`)
      fieldsOf(output.items, FILE_THERE, ['output', 'items', 'properties'], 'Of a file there it is known', 'a file', { errors, warnings })
    }
  } else if ('fetch' in call) {
    if (output.type === 'object') {
      if (!Object.hasOwn(output.properties, 'file')) add(errors, 'missing', ['output'], 'This read fetches a file, and its output has no field "file" with "type: string, format: file".')
      fieldsOf(output, FILE_THERE, ['output', 'properties'], 'Of a file there it is known', 'a file', { errors, warnings })
    } else if (!(output.type === 'string' && output.format === 'file')) add(errors, 'wrong_type', ['output'], `This read fetches a file, and its output is ${sayType(typeOfData(output))}. Write "type: string, format: file", or an object with it in the field "file".`)
  } else if (output.type !== 'object') add(errors, 'wrong_type', ['output'], `The output has to be an object. What is known afterwards: ${Object.keys(FILE_DONE).join(', ')}.`)
  else fieldsOf(output, FILE_DONE, ['output', 'properties'], 'Afterwards it is known', 'a file', { errors, warnings })
  return { errors, warnings }
}

/** The fields of an output against what the system is known to give. `said`: how the sentence about all of them begins. `of`: whose they are. */
export function fieldsOf({ properties, required = [] }: ObjectData, known: Readonly<Record<string, string>>, at: PlacePath, said: string, of: string, { errors, warnings }: { errors: Problem[]; warnings: Problem[] }): void {
  for (const [name, field] of Object.entries(properties)) {
    const must = required.includes(name)
    const place = { from: 0, to: 0, path: [...at, name] }
    if (!Object.hasOwn(known, name)) (must ? errors : warnings).push({ code: must ? 'missing' : 'never_filled', message: `Nothing gives this field. ${said}: ${Object.keys(known).join(', ')}.`, ...place })
    else if (!FITS[known[name]!]!(field)) errors.push({ code: 'wrong_type', message: `"${name}" of ${of} is ${SAID_TYPE[known[name]!]}.`, ...place })
  }
}

const FITS: Readonly<Record<string, (field: DataSchema) => boolean>> = {
  file: (field) => field.type === 'string' && field.format === 'file',
  string: (field) => field.type === 'string' && field.format === undefined,
  time: (field) => field.type === 'string' && field.format === 'date-time',
  integer: (field) => field.type === 'integer',
  boolean: (field) => field.type === 'boolean',
}
const SAID_TYPE: Readonly<Record<string, string>> = {
  file: 'the file itself. Write "type: string, format: file"',
  string: 'a text. Write "type: string"',
  time: 'a time. Write "type: string, format: date-time"',
  integer: 'a whole number. Write "type: integer"',
  boolean: 'true or false. Write "type: boolean"',
}

const isFileType = (type: ExprType): boolean => type.kind === 'unknown' || (type.kind === 'text' && type.isFile === true)

function foldersOf(call: FileCall): Array<[string, string]> {
  if ('files_in' in call) return typeof call.files_in === 'string' ? [['files_in', call.files_in]] : []
  if ('put' in call) return typeof call.into === 'string' ? [['into', call.into]] : []
  return 'make_folder' in call ? [['make_folder', call.make_folder]] : []
}

/** What is wrong with a folder as it is written, before anything is filled in. The Runtime looks at the finished one again. */
export function folderProblem(text: string): string | null {
  if (text === '/') return null
  // what a value brings is not known here: any sign stands for it
  const parts = text.replace(/\$\{[^}]*\}/g, 'x').split('/')
  if (parts[0] === '') return 'Write the folder without "/" in front. It is below the one that the settings of the connection name.'
  if (parts.includes('..') || parts.includes('.')) return 'A folder never goes up: "." and ".." have no place here.'
  if (parts.includes('')) return 'Between two "/" stands the name of a folder.'
  return text.includes('\\') ? 'Folders are separated with "/".' : null
}
