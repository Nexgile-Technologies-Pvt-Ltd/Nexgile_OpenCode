/** Who asks one of our agents (OPN-4): a program with an access key that somebody has made for it. */
import type { Runtime } from '../runtime.ts'
import { type KeyCaller, keyCaller, type PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { AskedError } from './protocol.ts'

export interface Asker {
  /** The program. */
  key: KeyCaller
  /** In whose name it asks, when a token of the sign-in service has proven it. What a message says about a person counts for nothing. */
  person: PersonCaller | null
}

const notSignedIn = (words: string): AskedError => new AskedError('NOT_SIGNED_IN', words, { headers: { 'www-authenticate': 'Bearer realm="a2a"' } })

export async function askerOf(runtime: Runtime, request: Request, area: string): Promise<Asker> {
  const header = request.headers.get('authorization')
  if (header === null) throw notSignedIn('Sign in first: send an access key as "Authorization: Bearer <key>". The card says which other ways there are.')
  try {
    const key = await keyCaller(runtime, header)
    // one of another area is as unknown here as one that nobody has made
    if (key?.area === area) return { key, person: null }
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'not_signed_in') throw error
  }
  throw notSignedIn('This access key is not known here, or it has ended.')
}
