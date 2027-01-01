/**
 * Keys for tests and tries (STP-1). Everybody can make them again out of a name, so they protect nothing, and an area never takes them for one of its own:
 * a test can say what it expects, and whoever tries a step sees what a partner would get.
 */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import type { ProtectWay } from '@nexgile/agent-spec/protect'
import { toText } from './encode.ts'
import { inverseOf, keyOfSeed } from './openpgp/keys.ts'
import { makePgpKey, publicPgpKey } from './openpgp/make.ts'

/** Prime numbers with 1,024 bits. Two of them make an RSA key at once, which would take too long for a test otherwise. */
const PRIMES = [
  '2Dqur9H9BsBYv2PQnHcSYozqSjpwvSLv2Xw7hYGuWF0Sn35G9lfgsUDbyT4_XgD2t05YRv6AyoFdHKJCKUZgQ6Zb-aTQHH6EtlK2vrgwIop39M3tUVelX4KOgbDe5LdF3I-ivFqlojBpYDEXpxoZHA_DhJiX211xCMN7KYtp5_M',
  '1mDL4BT1Il4kkRB2p9AJfad_EiOQwQNCag1iZDoImvjVrjemQJ0k7wFt_X4BNkDrtRMfAS0zenswY70KPM40ZYXZZ_6JvFBKtS0mQfzjwCkExiV25llPPQ-Qs_kN44Ly_dAt_0c4JWmd4ZU8eonLSRKnMEWUsm1os0y7VPgvtfU',
  '9oPjQyWRbVXPRxCnkqLPZrJZDy0YaAZYvXicWR2LSmPlHLL1nQHl8bH330OCn3t1I2dtEkRLRN9SQkhajKxRniFWf7MuyC6Vc94cHgweJCs-3cGeTOOAOV7VUWbTcoBuwDhUsJF6GVV5Xx7aP2DMlPtY8BsXNlDtJc-WpFknEzc',
  'wrz8n-e62m8FFpMs_XD_Ccd1R3rAtXlHgohKNkalXJD75yfi11Yr_pBKVHon3-qkZY_lFShZXJFcZXG1NLksxAyn8JuPWH9xY-38R1zsqHgGLaZaqhrGKhjDnIXIeYON8HlHPEdolwsWDz4gSfIPSqyir29NgjpaSujzbmT2Auc',
  '_qNEbgO87IeR_uqYFflxBp7YX0cWWKel7sVadrOwb3PqJybNL-7Seb-Mw1mkZ9U8uauP0UtDDBOxgWtkJLgqYj5_lJp2sp665EUDDP7Ger_Q3I8AbrDCNIXCnd4Tb51HEynKEGdXmc4RG82uKj-KJOlJk9UGixcAbg7ZD8nOYNs',
  '7FoYLJOX33eQingxqf3NAD7WCGcqB5XZ7y6TyBIztOFdOftXffCRXUrtcDLNDOsQSB458-J-WAh4lb3nKyNLMwy88qe8lBZj2lIZpID6v9vhPo-jcnpT8RQexv5SxKXX3FxM9CrXZYgWcIbfbDFYhBNH8aieoQeIAths8fZJLdE',
  '7Xlo0QK6N3sNAV8DwhAifBBEoZzGJSrque01BYF4sFOde9GfbGjJkr1DcJIgBGmHj5kbJV9Tww5wczZLSJfmmZbyuKWgrv4I-bF68WAj8JMzBp1EVYtXla2mftSuq5a97XD6vE00JOdOmleCe4ueF2ygAcT7FkaZcLdlrqhABlk',
  '6eEq5dfY3qvfYIru8LSXV8p9M29f1094IKFsj9-gTe4aRk-yddwyNwEeSK4Oy6ankmJltYnKjzoXKxanOqMAB-jaadQLLcmrA0EqhNDm2DAOL2oBuleg7b0Jd3xORsgpZkKOuC7gz3XeODGGzQlAmIA6f2LCNoM2HxrYSuWEJr0',
]
const MADE_AT = new Date('2020-01-01T00:00:00Z')

const seedOf = (name: string, use: string): Buffer => createHash('sha256').update(`test:${name}${use}`).digest()

/** The made-up key of this name for this way, as an administrator would give it. */
export function madeUpKeyText(name: string, way: ProtectWay): string {
  if (way === 'aes-256-gcm' || way === 'hmac-sha256') return seedOf(name, '').toString('hex')
  if (way === 'ed25519') return keyOfSeed('Ed25519', seedOf(name, ':sign')).export({ format: 'pem', type: 'pkcs8' }).toString()
  if (way === 'openpgp') return makePgpKey({ user: `${name} (made up) <${name}@keys.test>`, at: MADE_AT, until: null, seeds: { sign: seedOf(name, ':sign'), lock: seedOf(name, ':lock') } })
  return rsaOf(name)
}
/** The half that a partner gets. */
export async function madeUpPublicText(name: string, way: ProtectWay): Promise<string> {
  const text = madeUpKeyText(name, way)
  if (way === 'openpgp') return publicPgpKey(text)
  return way === 'aes-256-gcm' || way === 'hmac-sha256' ? text : createPublicKey(createPrivateKey(text)).export({ format: 'pem', type: 'spki' }).toString()
}

function rsaOf(name: string): string {
  const seed = seedOf(name, ':rsa')
  const first = seed[0]! % PRIMES.length
  const second = (first + 1 + (seed[1]! % (PRIMES.length - 1))) % PRIMES.length
  const number = (text: string): bigint => BigInt(`0x${Buffer.from(text, 'base64url').toString('hex')}`)
  const [p, q] = [number(PRIMES[first]!), number(PRIMES[second]!)]
  const all = (p - 1n) * (q - 1n)
  const d = inverseOf(65_537n, all)
  const b64 = (value: bigint): string => {
    const hex = value.toString(16)
    return toText(Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, 'hex'), 'base64url')
  }
  const jwk = { kty: 'RSA', n: b64(p * q), e: 'AQAB', d: b64(d), p: b64(p), q: b64(q), dp: b64(d % (p - 1n)), dq: b64(d % (q - 1n)), qi: b64(inverseOf(q, p)) }
  return createPrivateKey({ key: jwk, format: 'jwk' }).export({ format: 'pem', type: 'pkcs8' }).toString()
}
