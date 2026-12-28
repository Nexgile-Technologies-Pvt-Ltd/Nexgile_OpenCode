/** Who has signed an envelope: a release, or a version of the rules of an organisation. */
import type { FileProblem } from '../files/index.ts'
import { RELEASE_LIMITS } from './archive.ts'
import { type Envelope, signedBytes } from './envelope.ts'
import { isSignedBy, type PublicKey, readPublicKey, type TrustedKey, TrustedKeySchema } from './keys.ts'
import type { ReleaseRefusal } from './verify.ts'

export interface Trusted {
  key: PublicKey
  trust: TrustedKey
}

/** The keys of the settings, ready for work. Throws a `TypeError` when one of them is none. */
export async function trustedKeys(keys: readonly TrustedKey[]): Promise<Trusted[]> {
  return Promise.all(
    keys.map(async (one, index): Promise<Trusted> => {
      const trust = TrustedKeySchema.safeParse(one)
      const key = trust.success ? await readPublicKey(trust.data.public_key) : null
      if (!trust.success || !key) throw new TypeError(`The trusted key ${index + 1}${typeof one?.name === 'string' ? ` ("${one.name}")` : ''} cannot be used: ${trust.success ? 'its public key is no Ed25519 key.' : trust.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join(' ')}`)
      return { key, trust: trust.data }
    }),
  )
}

export class Refused extends Error {
  readonly reason: ReleaseRefusal
  readonly more: { file?: string; problems?: FileProblem[] }

  constructor(reason: ReleaseRefusal, message: string, more: { file?: string; problems?: FileProblem[] } = {}) {
    super(message)
    this.reason = reason
    this.more = more
  }
}

const day = (time: string) => time.slice(0, 10)

/** Finds the trusted keys that have signed the envelope and that may be used now. */
export async function signersOf(envelope: Envelope, trusted: readonly Trusted[], now: Date, what: string): Promise<{ key_id: string; name: string }[]> {
  const { type, body, signatures } = envelope
  if (signatures.length === 0) throw new Refused('not_a_release', `Nobody has signed this ${what}.`)
  if (signatures.length > RELEASE_LIMITS.signatures) throw new Refused('not_a_release', `A ${what} has at most ${RELEASE_LIMITS.signatures} signatures. This one has ${signatures.length}.`)
  const bytes = signedBytes(type, body)
  const good = new Map<string, string>()
  const problems: Refused[] = []
  for (const { keyid, signature } of signatures) {
    // The id beside a signature is not signed. It only says which keys to try, and a wrong one finds none.
    const named = trusted.filter(({ key }) => keyid === '' || key.id === keyid)
    const fitting: typeof named = []
    for (const one of named) if (await isSignedBy(one.key, signature, bytes)) fitting.push(one)
    if (fitting.length === 0) {
      problems.push(
        keyid !== '' && named.length > 0
          ? new Refused('bad_signature', `The signature of "${named[0]!.trust.name}" does not fit. The ${what} was changed after it was signed, or the file is damaged.`)
          : new Refused('unknown_key', `The key${keyid === '' ? '' : ` ${keyid.slice(0, 16)}`} of this ${what} is not trusted here. If you know who has signed it, add the public key to the trusted keys.`),
      )
      continue
    }
    const revoked = fitting.find(({ trust }) => trust.state === 'revoked')
    if (revoked) {
      problems.push(new Refused('key_revoked', `The key "${revoked.trust.name}" was revoked, so nothing that it has signed is trusted. Sign the ${what} again with another key.`))
      continue
    }
    const usable = fitting.find(({ trust: { valid_from, valid_until } }) => !(valid_from && now < new Date(valid_from)) && !(valid_until && now >= new Date(valid_until)))
    if (usable) {
      good.set(usable.key.id, usable.trust.name)
      continue
    }
    const { name, valid_from, valid_until } = fitting[0]!.trust
    problems.push(new Refused('key_expired', valid_until && now >= new Date(valid_until) ? `The key "${name}" was valid until ${day(valid_until)}. Sign the ${what} again with a new key.` : `The key "${name}" is valid from ${day(valid_from!)} on, and not yet.`))
  }
  if (good.size > 0) return [...good].map(([key_id, name]) => ({ key_id, name }))
  // What says most about the release comes first
  const order: ReleaseRefusal[] = ['key_revoked', 'key_expired', 'bad_signature', 'unknown_key']
  throw problems.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))[0]!
}
