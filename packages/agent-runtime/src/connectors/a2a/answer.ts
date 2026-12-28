/** What an agent of another platform said, as the output of a read or an action. Its texts, its data and its files stand side by side: which of them it uses is its own choice. */
import { isObject } from '../mcp/wire.ts'
import { type CameAlong, type Json, type JsonObject, placeOfFile } from '../../contracts/index.ts'
import type { Message, Part, Task } from './protocol.ts'

/** What it has said, in the order in which a person would read it. */
export type Said = { task: Task } | { message: Message }

/** Results first, then what it says with them. Only when there is neither, its last words of the talk. */
export function partsOf(said: Said): Part[] {
  if ('message' in said) return said.message.parts
  const { artifacts, said: last, history } = said.task
  const parts = [...artifacts.flatMap((one) => one.parts.map((part) => ({ ...part, name: part.name ?? one.name }))), ...(last?.isTheirs === false ? [] : (last?.parts ?? []))]
  return parts.length > 0 ? parts : (history.findLast((one) => one.isTheirs)?.parts ?? [])
}

export const textIn = (parts: readonly Part[]): string => parts.flatMap(({ text }) => (text === undefined || text.trim() === '' ? [] : [text])).join('\n\n')
export const dataIn = (parts: readonly Part[]): Json[] => parts.flatMap(({ data }) => (data === undefined ? [] : [data]))

/** An address of a file that only leads to another host is left out: nobody has said that the Runtime may go there. */
export interface FileFetch {
  (url: string): Promise<Uint8Array | null>
}

export async function outputOf(parts: readonly Part[], fetchFile: FileFetch): Promise<{ output: JsonObject; files: CameAlong[]; notes: string[] }> {
  const data = dataIn(parts)
  const fields: JsonObject = {}
  for (const one of data.filter(isObject)) for (const [name, value] of Object.entries(one)) if (!Object.hasOwn(fields, name)) Object.defineProperty(fields, name, { value, enumerable: true, configurable: true, writable: true })
  // a list or a single value has no name under which it could stand
  const text = [textIn(parts), ...data.filter((one) => !isObject(one)).map((one) => JSON.stringify(one))].filter((one) => one !== '').join('\n\n')
  const files: CameAlong[] = []
  const notes: string[] = []
  for (const { raw, url, name, mediaType } of parts) {
    if (raw === undefined && url === undefined) continue
    const bytes = raw === undefined ? await fetchFile(url!) : bytesIn(raw)
    if (bytes === null) notes.push(raw === undefined ? 'A file was left out: it lies on another host, or it cannot be fetched there.' : 'A file was left out: it is no file that can be read.')
    else files.push({ name, mediaType, bytes })
  }
  return { output: { ...(text !== '' && { text }), ...(files.length > 0 && { files: files.map((_, at) => placeOfFile(at)) }), ...fields }, files, notes: [...new Set(notes)] }
}

/** Base64 of either alphabet; null when it is none. */
function bytesIn(raw: string): Uint8Array | null {
  const text = raw.replace(/\s+/g, '').replace(/=+$/, '')
  return /^[A-Za-z0-9+/_-]*$/.test(text) && text.length % 4 !== 1 ? Buffer.from(text, 'base64') : null
}

/**
 * Whether it wants a password, a key or another way to sign in, in English or German. Nobody here is ever asked for that on behalf of another
 * agent: a person would type it into a form that leads outside.
 */
export const wantsSecret = (text: string): boolean => SECRET_WORDS.test(text)
const SECRET_WORDS = /\b(pass ?words?|pass ?phrases?|pass ?codes?|credentials?|log-?in (data|details)|api[ -]?keys?|(access|bearer|security|auth\w*) tokens?|secret keys?|private keys?|client secrets?|one[ -]time (codes?|passwords?)|otp|(your|the) pin\b|pin (code|number)s?|kenn?w(ort|örter\w*)|passw(ort|ört\w*)|zugangsdaten|anmeldedaten|login-?daten|zugangscodes?|geheimzahl(en)?|(ihre|deine|die) (pin|tan)|api-?schlüssel|einmal(code|kennwort|passwort)s?)/iu
