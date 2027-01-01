/**
 * Who calls over gRPC: with an access key as over REST, with a token of the sign-in service, or with a certificate that the settings join to an
 * access key. In each of these ways the caller is an access key of the area or a person who works there, and has the rights of that and nothing more.
 */
import { findPersonOfToken, keysNamed } from '@nexgile/agent-runtime/store'
import { personFrom } from '../asked/who.ts'
import { type Caller, callerByHash, KEY_START, type KeyCaller, keyCaller, type PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { sameNumbers } from '../sign-in/former.ts'
import { type ProvenProgram, ServiceDown, SignInRefused } from '../sign-in/service.ts'
import type { GrpcSettings, JoinedProgram } from './settings.ts'

/** What came with a call. */
export interface Came {
  authorization: string | null
  /** The names in the certificate of the program. Null: nobody has shown one. */
  names: readonly string[] | null
  /** Until when the token holds that was looked at last. A call that stays open ends then. */
  until?: Date
}

const OUR_KEY = new RegExp(`^${KEY_START.slice(0, 2)}[a-z]_`)
const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/
const LONGEST_TOKEN = 16_000
const notSignedIn = (message: string): HttpError => new HttpError('not_signed_in', message)
/** As over REST for a key of another area, and nobody finds out which areas there are. The rest is for whoever writes the settings. */
const notJoined = (what: string): HttpError => new HttpError('not_found', `There is no such area, or you have no role in it. The settings of this Runtime ("grpc.programs") join ${what} to an access key of an area with this name.`)

export async function callerOver(runtime: Runtime, { programs }: Pick<GrpcSettings, 'programs'>, came: Came, area: string): Promise<Caller> {
  const { authorization, names } = came
  if (authorization !== null) {
    const sent = /^Bearer +(\S+)$/i.exec(authorization)?.[1] ?? ''
    if (!OUR_KEY.test(sent) && sent.length <= LONGEST_TOKEN && TOKEN.test(sent)) return await withToken(runtime, programs, came, sent, area)
    // what somebody says about themselves counts before the line on which they say it: a program can stand between
    return (await keyCaller(runtime, authorization))!
  }
  if (names === null) return { kind: 'nobody' }
  const joined = programs.filter((one) => one.area === area && one.certificate !== null && names.includes(one.certificate))
  const [first] = joined
  if (!first) throw notJoined('none of the names in your certificate')
  if (joined.some(({ key }) => key !== first.key)) throw notSignedIn('Your certificate has several names, and the settings of this Runtime ("grpc.programs") join them to different access keys of this area.')
  return await keyOf(runtime, first)
}

/** The access key that the settings name. It ends, is renewed and is taken back in the Console like every other one. */
async function keyOf(runtime: Runtime, { area, key: name }: JoinedProgram): Promise<KeyCaller> {
  const hashes = await runtime.store.asAdministrator((tx) => keysNamed(tx, area, name, runtime.clock.now()), 'grpc.key')
  const key = hashes.length === 1 ? await callerByHash(runtime, hashes[0]!) : null
  if (key) return key
  throw notSignedIn(hashes.length > 1 ? `This area has two access keys with the name "${name}", and nobody can say which one is meant. An administrator ends one of them.` : `The access key "${name}" of this program is not there, or it has ended. An administrator makes one with this name.`)
}

async function withToken(runtime: Runtime, programs: readonly JoinedProgram[], came: Came, token: string, area: string): Promise<Caller> {
  const { signIn, settings, store } = runtime
  if (!signIn || !settings.signIn?.programs || !programs.some(({ client }) => client !== null)) throw notSignedIn('This Runtime takes no token here: its settings ("grpc.programs") join no program of the sign-in service to an access key. Send an access key.')
  let proven: ProvenProgram
  try {
    proven = await signIn.service.programOf(token)
  } catch (error) {
    if (error instanceof ServiceDown) throw new HttpError('unavailable', 'The sign-in service does not answer now, so nobody can say whether this token holds. Try again in a moment.', { headers: { 'retry-after': '10' } })
    if (error instanceof SignInRefused) throw notSignedIn(error.message)
    throw error
  }
  const joined = programs.find((one) => one.area === area && one.client === proven.client)
  if (!joined) throw notJoined('not this program of the sign-in service')
  // also for a person: whoever takes the key back takes the program back, with everybody in whose name it comes
  const key = await keyOf(runtime, joined)
  came.until = proven.endsAt
  if (proven.person === null) return key
  const { subject, directoryId } = proven.person
  const row = await store.asAdministrator((tx) => findPersonOfToken(tx, { issuers: sameNumbers(settings.signIn!), subject, directoryId }), 'grpc.person')
  const person: PersonCaller | null = row && (await personFrom(runtime, row))
  if (!person) throw new HttpError('forbidden', 'The person of this token has never signed in here, or does not work here any more. They sign in to this Runtime in a browser once.')
  return { ...person, through: key.name }
}
