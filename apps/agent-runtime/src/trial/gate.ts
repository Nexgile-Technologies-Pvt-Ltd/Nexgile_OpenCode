/**
 * What the machine of a trial answers, from its first second on. It speaks with the platform alone: every request has to show the key of the door, which only the two
 * know. What comes through goes on to the Runtime in the same machine, which has no other way in.
 *
 * Below `/.nexgile` is what is no page of the Runtime: `state` says how far the machine is, `releases` takes a release that Studio sends (releases.ts), and `sign-in/authorize` is the
 * sign-in of the trial (sign-in.ts).
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { z } from 'zod'
import { type SendAnswer, SendRelease } from './releases.ts'
import { personIn, type TrialSignIn } from './sign-in.ts'

export const DOOR_KEY_HEADER = 'x-nexgile-door'
export const PERSON_HEADER = 'x-nexgile-person'
export const OWN_PATHS = '/.nexgile'

/** How far the machine is, as the platform reads it. */
export interface State {
  database: boolean
  answers: boolean
  version: string
}

export interface GateOf {
  doorKey: string
  state: State
  signIn: TrialSignIn
  /** Null: the Runtime does not answer yet. */
  runtime(): string | null
  send(asked: z.infer<typeof SendRelease>): Promise<SendAnswer>
}

/** Those of one connection, which end at each program on the way, and those that `fetch` writes itself. */
const NOT_ON = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', DOOR_KEY_HEADER, PERSON_HEADER]

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

export function createGate({ doorKey, state, signIn, runtime, send }: GateOf): (request: Request) => Promise<Response> {
  const key = digest(doorKey)
  return async (request) => {
    if (!timingSafeEqual(digest(request.headers.get(DOOR_KEY_HEADER) ?? ''), key)) return new Response('Forbidden', { status: 403 })
    const url = new URL(request.url)
    if (url.pathname === `${OWN_PATHS}/state`) return Response.json(state)
    if (url.pathname === `${OWN_PATHS}/releases` && request.method === 'POST') {
      const asked = SendRelease.safeParse(await request.json().catch(() => null))
      return asked.success ? Response.json(await send(asked.data)) : new Response('Bad request', { status: 400 })
    }
    const person = personIn(request.headers.get(PERSON_HEADER))
    if (person) signIn.seen(person)
    if (url.pathname === `${OWN_PATHS}/sign-in/authorize`) {
      const back = person && signIn.authorize(url.searchParams, person)
      return back ? new Response(null, { status: 302, headers: { location: back, 'cache-control': 'no-store' } }) : new Response('Bad request', { status: 400 })
    }
    if (url.pathname === OWN_PATHS || url.pathname.startsWith(`${OWN_PATHS}/`)) return new Response('Not found', { status: 404 })
    const to = runtime()
    if (to === null) return new Response('Not ready', { status: 503, headers: { 'retry-after': '1' } })
    const headers = new Headers(request.headers)
    for (const name of NOT_ON) headers.delete(name)
    try {
      const answer = await fetch(`${to}${url.pathname}${url.search}`, { method: request.method, headers, body: request.body, redirect: 'manual', decompress: false, signal: request.signal } as RequestInit)
      const back = new Headers(answer.headers)
      for (const name of ['connection', 'keep-alive', 'transfer-encoding']) back.delete(name)
      return new Response(answer.body, { status: answer.status, headers: back })
    } catch {
      return new Response('Not ready', { status: 503, headers: { 'retry-after': '1' } })
    }
  }
}
