/** What a call about files asks for, with its input filled in. Nothing was asked for this. */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { FetchFileCallSchema, type FileCall, FilesReadCallSchema, isFileCall, KeySentAsSchema, MakeFolderCallSchema, PutFileCallSchema, RemoveFileCallSchema, type WhenThere } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Json, JsonObject, SentFile, ToolCall } from '../../contracts/index.ts'
import { FILE_ID } from '../../files/in-input.ts'
import { CallFailure } from '../failure.ts'

/** A folder below the one that the settings name, part by part, or a record. */
export type Place = { folder: readonly string[] } | { table: string; record: string }
export type FileWork =
  | { do: 'list'; place: Place; named: string | null; limit: number }
  | { do: 'fetch'; file: string; from: Place | null }
  | { do: 'put'; file: SentFile; place: Place; name: string; whenThere: WhenThere }
  | { do: 'folder'; folder: readonly string[] }
  | { do: 'remove'; file: string; from: Place | null }

/** The gateway puts beside the call of an action how the system gets the key. */
const GivenSchema = z.object({ key_sent_as: KeySentAsSchema.optional() }).loose().transform(({ key_sent_as, ...call }) => ({ key_sent_as, call }))
const READS = z.union([FilesReadCallSchema, FetchFileCallSchema])
const ACTIONS = z.union([PutFileCallSchema, MakeFolderCallSchema, RemoveFileCallSchema])

const refused = (code: string, message: string) => new CallFailure('refused', code, message)

/** The call about files, or null when it is another one. */
export function fileCallIn(given: JsonObject, way: 'read' | 'write'): FileCall | null {
  if (!isFileCall(given)) return null
  const { data } = GivenSchema.safeParse(given)
  const call = (way === 'read' ? READS : ACTIONS).safeParse(data?.call)
  if (!call.success) throw new TypeError(`The operation is no call about files: ${call.error.issues[0]!.message}`)
  if ((data!.key_sent_as ?? 'none') !== 'none') throw new TypeError('No system takes a key with a file. Write "key_sent_as: none": after a lost answer the file itself is looked for.')
  return call.data
}

/** The files that a call opens, by the numbers in its input. */
export function openedBy({ operation, input, person }: Pick<ToolCall, 'operation' | 'input' | 'person'>, way: 'read' | 'write'): string[] {
  const call = fileCallIn(operation, way)
  if (!call || !('put' in call)) return []
  const { ok, ...filled } = fillFromInput(call.put, input as never, { person })
  const id = ok && 'value' in filled ? filled.value : null
  return typeof id === 'string' && FILE_ID.test(id) ? [id] : []
}

export function workOf(call: FileCall, { input, files, person }: Pick<ToolCall, 'input' | 'files' | 'person'>): FileWork {
  const text = (template: string, what: string): string => {
    const filled = fillFromInput(template, input as never, { person })
    if (!filled.ok) throw refused('bad_input', `${what} cannot be made: ${filled.message}`)
    const value = filled.value as Json
    if (typeof value !== 'string' && typeof value !== 'number') throw refused('bad_input', `${what} is no text.`)
    if (String(value).trim() === '') throw refused('bad_input', `${what} is empty.`)
    return String(value)
  }
  const placeOf = (given: string | { table: string; record: string }, what: string): Place => (typeof given === 'string' ? { folder: folderOf(given, what, text) } : { table: given.table, record: text(given.record, 'The id of the record') })
  if ('files_in' in call) return { do: 'list', place: placeOf(call.files_in, 'The folder'), named: call.named === undefined ? null : text(call.named, 'The name that is looked for'), limit: call.limit }
  if ('fetch' in call) return { do: 'fetch', file: text(call.fetch, 'The name of the file'), from: call.from ? placeOf(call.from, 'The record') : null }
  if ('make_folder' in call) return { do: 'folder', folder: folderOf(call.make_folder, 'The folder', text) }
  if ('remove_file' in call) return { do: 'remove', file: text(call.remove_file, 'The name of the file'), from: call.from ? placeOf(call.from, 'The record') : null }
  const id = text(call.put, 'The file')
  const file = files?.get(id)
  if (!file) throw refused('no_file', 'The file that is to be put there does not belong to this case, or it is gone.')
  return { do: 'put', file, place: placeOf(call.into, 'The folder'), name: call.name === undefined ? file.name : text(call.name, 'The name of the file'), whenThere: call.when_there ?? 'refuse' }
}

/**
 * The parts of a folder. A value that stands alone may name several, "Claims/2026". One that stands between other words is one folder: a supplier
 * "A/B" would otherwise lead into the folder of a supplier "A".
 */
function folderOf(template: string, what: string, text: (template: string, what: string) => string): readonly string[] {
  if (template === '/') return []
  const written = template.split('/')
  const parts = written.length === 1 && /^\$\{[^{}]*\}$/.test(template) ? wholePath(text(template, what)) : written.map((part) => text(part, what))
  for (const part of parts) {
    if (/[/\\]/.test(part)) throw refused('bad_input', `${what} cannot be made: a value in it has a "/" or a "\\", and it is the name of one folder.`)
    if (part.trim() !== part || part === '' || /^\.+$/.test(part)) throw refused('bad_input', `${what} cannot be made: a part of it is empty, begins or ends with a space, or has only dots.`)
  }
  return parts
}
const wholePath = (path: string): string[] => (path === '/' ? [] : path.replace(/^\/+|(?<!\/)\/+$/g, '').split('/'))
