/** What a request to a system of the catalogue sends when files are in it: their bytes take the places of their numbers, and are read while they leave. */
import { createHash } from 'node:crypto'
import type { MadeRequest, SoapCall } from '@nexgile/agent-connectors/calls'
import type { SentFile } from '../../contracts/index.ts'
import type { CallFailure } from '../failure.ts'
import { type BodyPiece, FileBody, inQuotes } from '../http/file-body.ts'

/** All files of one request together: as much as one file of a case can have. Many systems take less, and say so themselves. */
export const MOST_IN_ONE_REQUEST = 100 * 1024 * 1024

/** The files of a call, by the numbers in its input. */
export type FilesOfCall = ReadonlyMap<string, SentFile> | undefined

export interface ReadyBody {
  body: string | FileBody | null
  /** Of a body with files, for the header `content-type`. Null: the request says it. */
  type: string | null
}

/** `bad`: what to throw when the input is the reason. */
export function bodyOf(body: Exclude<MadeRequest['body'], SoapCall>, files: FilesOfCall, bad: (message: string) => CallFailure): ReadyBody {
  if (body === null || typeof body === 'string') return { body, type: null }
  const parts = 'file' in body ? [{ name: '', file: body.file }] : body.form
  const found = new Map(parts.flatMap((part) => ('file' in part ? [[part.file, fileOf(files, part.file, bad)] as const] : [])))
  const size = [...found.values()].reduce((all, file) => all + file.size, 0)
  if (size > MOST_IN_ONE_REQUEST) throw bad(`${[...found.values()].map(({ name }) => `"${name}"`).join(', ')}: more than ${MOST_IN_ONE_REQUEST / 1024 / 1024} MB cannot go there at once.`)
  if ('file' in body) return { body: new FileBody([{ file: found.get(body.file)!, as: 'bytes' }]), type: found.get(body.file)!.mediaType }

  const { form } = body
  // the same call sends the same bytes. Nobody can guess the digest of a file that is not there, so no text ends a part before its end
  const boundary = `nexgile-${createHash('sha256').update(JSON.stringify([form, [...found.values()].map(({ digest }) => digest)])).digest('hex').slice(0, 40)}`
  const pieces: BodyPiece[] = []
  for (const part of form) {
    pieces.push(`--${boundary}\r\nContent-Disposition: form-data; name="${inQuotes(part.name)}"`)
    if ('text' in part) pieces.push(`\r\n\r\n${part.text}\r\n`)
    else {
      const file = found.get(part.file)!
      pieces.push(`; filename="${inQuotes(file.name)}"\r\nContent-Type: ${file.mediaType}\r\n\r\n`, { file, as: 'bytes' }, '\r\n')
    }
  }
  pieces.push(`--${boundary}--\r\n`)
  return { body: new FileBody(pieces), type: `multipart/form-data; boundary=${boundary}` }
}

export function fileOf(files: FilesOfCall, id: string, bad: (message: string) => CallFailure): SentFile {
  const file = files?.get(id)
  if (!file) throw bad('The file that the input names is not here, or it may not leave.')
  return file
}
