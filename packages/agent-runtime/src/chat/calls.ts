/** What the calls to every chat program share: where it lies, an answer of any size, and a line that is gone. */
import type { Fetch } from './http.ts'
import { ChannelProblem } from './channel.ts'

const MOST_BYTES = 1_000_000

/** What stands in an address before the path, `https://slack.com` or its made-up copy at `at`. */
export const addressOf = (host: string, at?: string): string => (at === undefined ? `https://${host}` : `${at}/${host}`)
/** The host in an address, also behind the one of a made-up service. Null: it is no address that can be asked. */
export function hostOf(address: string, at?: string): string | null {
  if (at !== undefined && address.startsWith(`${at}/`)) return address.slice(at.length + 1).split('/')[0]!.toLowerCase()
  const url = URL.canParse(address) ? new URL(address) : null
  return url?.protocol === 'https:' ? url.hostname.toLowerCase() : null
}

/** Why no line came about: what somebody has to change in the network of this program has a word of its own. */
export function lineWord(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  return code === 'host_refused' ? code : code === 'ERR_PROXY_TUNNEL' ? 'proxy_refused' : /CERT|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY)/.test(code) ? 'not_trusted' : 'no_connection'
}

export async function askFor(fetch: Fetch, address: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(address, init)
  } catch (error) {
    throw new ChannelProblem('away', error instanceof Error && error.name === 'TimeoutError' ? 'no_answer_in_time' : lineWord(error))
  }
}

export type Json = Record<string, unknown>
export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
export const objectIn = (value: unknown): Json => (isObject(value) ? value : {})
export const wordIn = (value: unknown): string => (typeof value === 'string' ? value : '')
export const listIn = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : [])

const FIELD = 'field:'
/** The name of a field of a card (`AskCard`) in a chat program, and back. One that no card has stays as it is, so that whoever has added it by hand is told so. */
export const fieldId = (name: string): string => `${FIELD}${name}`
export const fieldName = (id: string): string => (id.startsWith(FIELD) ? id.slice(FIELD.length) : `?${id}`)
/** An empty one for everything that is no object in JSON. */
export function readObject(text: string): Json {
  try {
    return objectIn(JSON.parse(text))
  } catch {
    return {}
  }
}

export const answerIn = async (answer: Response): Promise<Json> => readObject(new TextDecoder().decode(await bytesOf(answer, MOST_BYTES)))

/** The same for an answer that is a list. Null: it is none, or too large to be read. */
export async function listAnswered(answer: Response): Promise<Json[] | null> {
  try {
    const said: unknown = JSON.parse(new TextDecoder().decode(await bytesOf(answer, MOST_BYTES)))
    return Array.isArray(said) ? listIn(said) : null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

/** At most one byte more than `most`: whoever gets it sees that it is too large. */
export async function bytesOf(answer: Response, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of (answer.body ?? []) as AsyncIterable<Uint8Array>) {
      parts.push(part)
      size += part.length
      if (size > most) break
    }
  } catch {
    throw new ChannelProblem('away', 'no_connection')
  }
  return new Uint8Array(Buffer.concat(parts).subarray(0, most + 1))
}
