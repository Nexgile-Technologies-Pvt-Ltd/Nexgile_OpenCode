/** One request to a memory service: its limits, and what its answers mean, the same for each of them. */
import { networkFailure } from '../../connectors/failure.ts'
import type { Fetch } from '../../http/index.ts'
import type { SignIn } from './identities.ts'
import { NoRoomThere, ServiceProblem } from './service.ts'

/** So large an answer of a memory service may be. */
export const MOST_BYTES = 8_000_000
/** A service whose quota is used up is given nothing new before. */
const NO_ROOM_MS = 10 * 60_000

export type Json = Record<string, unknown>
export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
/** Those of a list that are objects. Null: it is no list. */
export const objectsIn = (value: unknown): Json[] | null => (Array.isArray(value) ? value.filter(isObject) : null)

export interface ServiceRequest {
  method: string
  url: string
  headers?: Record<string, string>
  body?: Json | null
}
export interface ServiceAnswer {
  status: number
  headers: Headers
  /** Null: there was nothing in it, or something else than an object. */
  json: Json | null
  isEmpty: boolean
}

/** Rejects with `ServiceProblem` when nothing comes back. What a status means says whoever has asked. */
export async function askService(fetch: Fetch, { method, url, headers, body }: ServiceRequest, signal: AbortSignal, signIn?: (text: string | null) => Promise<Record<string, string>>): Promise<ServiceAnswer> {
  const sent = body ? JSON.stringify(body) : null
  const signed = await signIn?.(sent)
  try {
    // the key goes to this address and to no other one
    const answer = await fetch(url, { method, headers: { accept: 'application/json', ...(sent !== null && { 'content-type': 'application/json' }), ...headers, ...signed }, redirect: 'error', signal, ...(sent !== null && { body: sent }) })
    const text = await textOf(answer)
    const json = parsed(text)
    return { status: answer.status, headers: answer.headers, json: isObject(json) ? json : null, isEmpty: text === '' }
  } catch (error) {
    if (error instanceof ServiceProblem) throw error
    if (signal.aborted) throw new ServiceProblem('away', 'It did not answer in time.')
    // a certificate that nobody here trusts, or a proxy that lets nobody through, is repaired elsewhere than an address where nobody is
    const { code, message } = networkFailure(error, 'this address')
    throw new ServiceProblem('away', code === 'not_trusted' || /proxy/i.test(message) ? message : 'It cannot be reached.')
  }
}

/** The same for a cloud, whose tokens end: one that was refused is asked for once more. */
export async function askCloud(fetch: Fetch, signIn: SignIn, request: ServiceRequest, signal: AbortSignal): Promise<ServiceAnswer> {
  // the same one both times: by it whoever signs in knows which token was refused
  const asked = { method: request.method, url: request.url, body: null as string | null, ...(request.headers && { headers: request.headers }) }
  const ask = (isAgain: boolean) => askService(fetch, request, signal, (body) => signIn(Object.assign(asked, { body }), { signal, isAgain }))
  const answer = await ask(false)
  return answer.status === 401 ? ask(true) : answer
}

export const notAsDescribed = (what: string): ServiceProblem => new ServiceProblem('away', `${what} is not as its interface describes it.`)

/** What an answer that is no success means. `said`: the word of the service for it, never one of its sentences: those can hold a text. */
export function problemOf({ status, headers }: Pick<ServiceAnswer, 'status' | 'headers'>, said = '', forbidden = 'It does not take the key'): ServiceProblem {
  const number = said === '' ? `${status}` : `${status}, ${said}`
  if (status === 401 || status === 403) return new ServiceProblem('key', `${forbidden} (${number}).`)
  if (status === 429) return new ServiceProblem('busy', `It asks for patience (${number}).`, waitIn(headers.get('retry-after')))
  if (status >= 500) return new ServiceProblem('away', `It answers that something is wrong there (${number}).`, waitIn(headers.get('retry-after')))
  return new ServiceProblem('refused', `It does not take this request (${number}).`)
}
/** The entries wait, and go there when it has room again. */
export const noRoom = (number: string): ServiceProblem => new NoRoomThere('busy', `Its quota is used up, so it takes no new entries (${number}).`, NO_ROOM_MS)

/** A word of an answer that names what is wrong, such as `ValidationException`. */
export const wordIn = (value: unknown): string => (typeof value === 'string' ? (/^[A-Za-z][\w.]{0,79}/.exec(value)?.[0] ?? '') : '')

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Seconds, or a time. At most an hour. */
function waitIn(header: string | null): number | null {
  if (header === null) return null
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 3_600_000) : null
}

async function textOf(answer: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (answer.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MOST_BYTES) throw new ServiceProblem('away', 'Its answer is larger than 8 MB.')
    parts.push(part)
  }
  return new TextDecoder().decode(Buffer.concat(parts))
}
