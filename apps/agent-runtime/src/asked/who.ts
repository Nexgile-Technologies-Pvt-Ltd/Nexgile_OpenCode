/** Who asks one of our agents (OPN-4): a program that an administrator has named, and perhaps the person in whose name it asks. */
import { findPersonOfToken, getPerson, hashOfClient, IN_THEIR_NAME, type PersonRow, rolesInAreas } from '@nexgile/agent-runtime/store'
import { callerByHash, isProgramKey, KEY_START, type KeyCaller, keyCaller, noteCaller, type PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { sameNumbers } from '../sign-in/former.ts'
import { type ProvenProgram, ServiceDown, SignInRefused } from '../sign-in/service.ts'
import { AskedError } from './protocol.ts'

export interface Asker {
  /** The program. */
  key: KeyCaller
  /**
   * In whose name it asks, when a token of the sign-in service has proven it, or when they have made this key for it themselves (TLK-3). What a message says
   * about a person counts for nothing.
   */
  person: PersonCaller | null
  /** When its token ends. Null: it came with an access key, which is looked at again and again. */
  until: Date | null
}

const notSignedIn = (words: string): AskedError => new AskedError('NOT_SIGNED_IN', words, { headers: { 'www-authenticate': 'Bearer realm="a2a"' } })
/** Every key of ours begins like this or with another letter in its place, and no token does. */
const OUR_KEY = new RegExp(`^${KEY_START.slice(0, 2)}[a-z]_`)
const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/
const LONGEST_TOKEN = 16_000

export async function askerOf(runtime: Runtime, request: Request, area: string): Promise<Asker> {
  const asker = await whoSends(runtime, request, area)
  noteCaller(request, asker.key, asker.person ?? asker.key)
  return asker
}

async function whoSends(runtime: Runtime, request: Request, area: string): Promise<Asker> {
  const header = request.headers.get('authorization')
  if (header === null) throw notSignedIn('Sign in first: send an access key as "Authorization: Bearer <key>". The card says which other ways there are.')
  const sent = /^Bearer +(\S+)$/i.exec(header)?.[1] ?? ''
  if (runtime.settings.signIn?.programs && !OUR_KEY.test(sent) && sent.length <= LONGEST_TOKEN && TOKEN.test(sent)) return await askerWithToken(runtime, sent, area)
  try {
    const key = await keyCaller(runtime, header)
    // one of another area is as unknown here as one that nobody has made
    if (key?.area === area) return await askerWithKey(runtime, key)
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'not_signed_in') throw error
  }
  throw notSignedIn('This access key is not known here, or it has ended.')
}

/** A key that was made for one example can speak for the person who made it, as long as they work here. */
export async function askerWithKey(runtime: Pick<Runtime, 'store' | 'clock'>, key: KeyCaller): Promise<Asker> {
  if (!isProgramKey(key) || !key.program.may.some((may) => IN_THEIR_NAME.includes(may))) return { key, person: null, until: null }
  const person = await personOf(runtime, key.madeBy)
  if (!person) throw new AskedError('NOT_ALLOWED', 'The person who has made this key does not work here any more. Somebody else makes a new one.')
  return { key, person, until: null }
}

async function askerWithToken(runtime: Runtime, token: string, area: string): Promise<Asker> {
  const { signIn, settings, store } = runtime
  let proven: ProvenProgram
  try {
    proven = await signIn!.service.programOf(token)
  } catch (error) {
    if (error instanceof ServiceDown) throw new AskedError('AWAY', 'The sign-in service does not answer now, so nobody can say whether this token holds. Ask again in a moment.', { headers: { 'retry-after': '10' } })
    if (error instanceof SignInRefused) throw notSignedIn(error.message)
    throw error
  }
  // the same service at another address knows its programs and its people by the same numbers
  const issuers = sameNumbers(settings.signIn!)
  let key: KeyCaller | null = null
  for (const issuer of issuers) key ??= await callerByHash(runtime, hashOfClient(area, issuer, proven.client))
  if (!key) throw notSignedIn('The sign-in service knows this program, and no administrator of the area has added it here.')
  if (proven.person === null) return { key, person: null, until: proven.endsAt }
  const { subject, directoryId } = proven.person
  const row = await store.asAdministrator((tx) => findPersonOfToken(tx, { issuers, subject, directoryId }), 'a2a.person')
  const person = row && (await personFrom(runtime, row))
  if (!person) throw new AskedError('NOT_ALLOWED', 'The person of this token has never signed in here, or does not work here any more. They sign in to this Runtime in a browser once.')
  return { key, person, until: proven.endsAt }
}

/** A person without a session, as they are now. Null: they do not work here any more. */
export async function personFrom({ store, clock }: Pick<Runtime, 'store' | 'clock'>, { id, name, email, deactivatedAt }: PersonRow): Promise<PersonCaller | null> {
  if (deactivatedAt !== null) return null
  const roles = await store.asAdministrator((tx) => rolesInAreas(tx, id, clock.now()), 'a2a.roles')
  const areas = new Map([...Map.groupBy(roles, ({ area }) => area)].map(([area, those]) => [area, new Set(those.map(({ role }) => role))]))
  // the groups of a sign-in say what is kept about somebody, and nobody asks for that with a token
  return { kind: 'person', id, name, email, groups: [], signInId: 'token', signedInAt: new Date(0), areas }
}

/** The person of a task that began with a token, when nobody is here with one. */
export async function personOf(runtime: Pick<Runtime, 'store' | 'clock'>, id: string): Promise<PersonCaller | null> {
  const row = await runtime.store.asAdministrator((tx) => getPerson(tx, id), 'a2a.person')
  return row && (await personFrom(runtime, row))
}
