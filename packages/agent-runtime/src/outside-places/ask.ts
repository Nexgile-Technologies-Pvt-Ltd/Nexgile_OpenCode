/** One request to a place outside (APP-4, #2149): its limits, and what its answers mean, the same for each of them. */
import { nameOfError } from '../error-name.ts'
import { whyBroken } from '../http/broken.ts'
import type { Fetch } from '../http/index.ts'

/** `key`: it does not take the key. `no_money`: the account can begin nothing any more. `busy`: later. `away`: nobody answers, or something is wrong there. `refused`: it does not take this request. */
export const PLACE_TROUBLES = ['key', 'no_money', 'busy', 'away', 'refused'] as const
export type PlaceTrouble = (typeof PLACE_TROUBLES)[number]

/** Why a place outside gives nothing, in words for an administrator. Never a sentence of the service: it could hold a text. */
export class PlaceProblem extends Error {
  override readonly name = 'PlaceProblem'
  constructor(readonly code: PlaceTrouble, message: string, readonly status: number | null = null) {
    super(message)
  }
}

/** For the log: our own sentence about the place, and of every other error its code or its kind alone. */
export const whyOf = (error: unknown): string => (error instanceof PlaceProblem ? error.message : nameOfError(error))

export interface PlaceAnswer {
  status: number
  headers: Headers
  /** Null: there was nothing in it, or no JSON. */
  json: unknown
}

export interface PlaceRequest {
  method: 'GET' | 'POST' | 'DELETE'
  url: string
  headers?: Record<string, string>
  body?: object
  /** Left out: 30 seconds. */
  waitMs?: number
}

const ANSWER_MS = 30_000
const MOST_BYTES = 2_000_000

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Rejects with `PlaceProblem` when nothing comes back, and with the reason of `signal`. What a status means says whoever has asked. */
export async function askPlace(fetch: Fetch, title: string, { method, url, headers = {}, body, waitMs = ANSWER_MS }: PlaceRequest, signal?: AbortSignal): Promise<PlaceAnswer> {
  const time = AbortSignal.timeout(waitMs)
  try {
    // the key goes to this address and to no other one
    const answer = await fetch(url, {
      method, redirect: 'error', signal: signal ? AbortSignal.any([signal, time]) : time,
      headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }), ...headers },
      ...(body && { body: JSON.stringify(body) }),
    })
    return { status: answer.status, headers: answer.headers, json: parsed(await textOf(answer, title)) }
  } catch (error) {
    signal?.throwIfAborted()
    throw awayOf(title, error, time.aborted)
  }
}

/** Nothing came back. */
export function awayOf(title: string, error: unknown, isLate = false): PlaceProblem {
  if (error instanceof PlaceProblem) return error
  if (isLate) return new PlaceProblem('away', `${title} did not answer in time.`)
  // a certificate that nobody here trusts, or a proxy that lets nobody through, is repaired elsewhere than an address where nobody is
  const { code, message } = whyBroken(error, 'this address')
  return new PlaceProblem('away', code === 'not_trusted' || /proxy/i.test(message) ? `${title}: ${message}` : `${title} cannot be reached.`)
}

/** What an answer that is no success means where the service has no other word for it. */
export function placeProblemOf(title: string, status: number): PlaceProblem {
  if (status === 401) return new PlaceProblem('key', `${title} does not take the key (401).`, status)
  if (status === 402) return new PlaceProblem('no_money', `The account at ${title} has no money left (402).`, status)
  if (status === 403) return new PlaceProblem('key', `${title} does not allow this with the key (403).`, status)
  if (status === 429) return new PlaceProblem('busy', `${title} has no free place for this account now (429).`, status)
  if (status >= 500) return new PlaceProblem('away', `${title} answers that something is wrong there (${status}).`, status)
  return new PlaceProblem('refused', `${title} does not take this request (${status}).`, status)
}

export const notAsDescribed = (title: string): PlaceProblem => new PlaceProblem('away', `The answer of ${title} is not as its interface describes it.`)

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function textOf(answer: Response, title: string): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (answer.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MOST_BYTES) throw new PlaceProblem('away', `The answer of ${title} is larger than 2 MB.`)
    parts.push(part)
  }
  return new TextDecoder().decode(Buffer.concat(parts))
}
