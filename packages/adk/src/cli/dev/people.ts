/** The Runtime of a folder as its made-up people use it. Each has a session, as in a browser. */
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'
import { openLine, type Send } from '../runtime.ts'
import { AREA } from './settings.ts'

export interface Person {
  id: string
  email: string
  name: string
  call<T>(route: string, send?: Send): Promise<T>
}

interface Me {
  id: string
  name: string
  version: string
  development?: boolean
}

/** `key` is that of the settings: with it, a program comes in as any of the people. */
export async function signIn(address: string, key: string, email: string, env: Surroundings['env']): Promise<Person> {
  const base = new URL(address)
  let cookie = ''
  const known = { area: AREA, version: '' }
  // a request that changes something needs the page from which it comes
  const { send, call } = openLine(base, env, () => ({ origin: base.origin, ...(cookie === '' ? {} : { cookie }) }), known)
  const { status, headers } = await send('/sign-in/development', { method: 'POST', contentType: 'application/x-www-form-urlencoded', body: new TextEncoder().encode(new URLSearchParams({ person: email, key }).toString()) })
  cookie = (headers['set-cookie'] ?? []).map((line) => line.split(';', 1)[0]!).join('; ')
  if (status !== 303 || cookie === '') throw new CommandError(EXIT.problem, 'other_version', `The Runtime at ${address} does not let its own people in (${status}). It has another version than this command line. Bring the older one of the two up to date.`)
  const me = await call<Me>('/api/v1/me')
  known.version = me.version
  return { id: me.id, name: me.name, email, call }
}
