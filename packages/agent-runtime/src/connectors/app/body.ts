/** What a request to a system of the catalogue sends when files are in it: their bytes take the places of their numbers. */
import { createHash } from 'node:crypto'
import type { MadeRequest, SoapCall } from '@nexgile/agent-connectors/calls'
import type { SentFile } from '../../contracts/index.ts'
import { FileLost } from '../../files/parts.ts'
import { CallFailure } from '../failure.ts'

/** A request lies whole in the memory. Whoever sends more sends it in parts, with a function of the catalogue. */
export const MOST_IN_ONE_REQUEST = 32_000_000

/** The files of a call, by the numbers in its input. */
export type FilesOfCall = ReadonlyMap<string, SentFile> | undefined

export interface ReadyBody {
  body: string | Uint8Array | null
  /** Of a body with files, for the header `content-type`. Null: the request says it. */
  type: string | null
}

/** `bad`: what to throw when the input is the reason. */
export async function bodyOf(body: Exclude<MadeRequest['body'], SoapCall>, files: FilesOfCall, bad: (message: string) => CallFailure, signal: AbortSignal): Promise<ReadyBody> {
  if (body === null || typeof body === 'string') return { body, type: null }
  const parts = 'file' in body ? [{ name: '', file: body.file }] : body.form
  const found = new Map(parts.flatMap((part) => ('file' in part ? [[part.file, fileOf(files, part.file, bad)] as const] : [])))
  const size = [...found.values()].reduce((all, file) => all + file.size, 0)
  if (size > MOST_IN_ONE_REQUEST) throw bad(`${[...found.values()].map(({ name }) => `"${name}"`).join(', ')}: more than ${MOST_IN_ONE_REQUEST / 1_000_000} MB cannot go there at once.`)
  if ('file' in body) return { body: await bytesOfFile(found.get(body.file)!, signal), type: found.get(body.file)!.mediaType }

  const { form } = body
  // the same call sends the same bytes. Nobody can guess the digest of a file that is not there, so no text ends a part before its end
  const boundary = `nexgile-${createHash('sha256').update(JSON.stringify([form, [...found.values()].map(({ digest }) => digest)])).digest('hex').slice(0, 40)}`
  const pieces: Uint8Array[] = []
  const text = (one: string) => pieces.push(Buffer.from(one, 'utf8'))
  for (const part of form) {
    text(`--${boundary}\r\nContent-Disposition: form-data; name="${inQuotes(part.name)}"`)
    if ('text' in part) text(`\r\n\r\n${part.text}\r\n`)
    else {
      const file = found.get(part.file)!
      text(`; filename="${inQuotes(file.name)}"\r\nContent-Type: ${file.mediaType}\r\n\r\n`)
      pieces.push(await bytesOfFile(file, signal))
      text('\r\n')
    }
  }
  text(`--${boundary}--\r\n`)
  return { body: Buffer.concat(pieces), type: `multipart/form-data; boundary=${boundary}` }
}

export function fileOf(files: FilesOfCall, id: string, bad: (message: string) => CallFailure): SentFile {
  const file = files?.get(id)
  if (!file) throw bad('The file that the input names is not here, or it may not leave.')
  return file
}

export async function bytesOfFile(file: SentFile, signal: AbortSignal): Promise<Uint8Array> {
  const pieces: Uint8Array[] = []
  for await (const piece of readFile(file, signal)) pieces.push(piece)
  return Buffer.concat(pieces)
}

/** Its bytes. When they are gone, nothing of this request has left. */
export async function* readFile(file: SentFile, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  try {
    yield* file.read(signal)
  } catch (error) {
    if (!(error instanceof FileLost)) throw error
    throw new CallFailure('not_sent', 'file_lost', `The bytes of the file "${file.name}" are gone here, so it cannot be sent.`)
  }
}

/** As browsers write it: https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data */
const inQuotes = (text: string): string => text.replace(/\r\n|\r|\n/g, '%0D%0A').replaceAll('"', '%22')
