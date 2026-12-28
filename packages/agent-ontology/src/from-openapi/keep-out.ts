/**
 * Keys, tokens and passwords in an example of a call: a cURL command, or a request of a Postman collection. An example holds what somebody
 * really sent, so its secrets go before anything else looks at it. What is taken out by mistake costs nothing: the draft only loses an example.
 */
import { secretPlaces } from '@nexgile/agent-spec/secrets'
import { wordsOf } from './words.ts'

/** Stands in the place of a secret. */
export const HIDDEN = '••••'

/** One word of a name that says enough. */
const WORDS = new Set(['apikey', 'auth', 'authentication', 'authorization', 'bearer', 'cookie', 'cookies', 'cred', 'credential', 'credentials', 'csrf', 'hmac', 'jwt', 'kennwort', 'mfa', 'oauth', 'otp', 'passcode', 'passphrase', 'passwd', 'password', 'passwort', 'pin', 'pwd', 'saml', 'secret', 'secrets', 'session', 'sessionid', 'sid', 'sig', 'sign', 'signature', 'token', 'tokens', 'totp', 'xsrf'])
/** Words with which "key" is a secret and no name of a thing: `api_key`, but not `sort_key`. */
const KEYS_OF = new Set(['access', 'account', 'api', 'app', 'application', 'auth', 'client', 'consumer', 'encryption', 'functions', 'license', 'master', 'private', 'secret', 'server', 'service', 'shared', 'signing', 'subscription', 'x'])
/** They have such a word and hold no secret. */
const NO_SECRET = /^(?:idempotency[-_ ]?key|x-idempotency-key|(?:next|prev|previous|page|continuation|sync|cursor)[-_ ]?token|token[-_ ]?type|(?:next|page)Token)$/i

/** Whether what stands under this name of a header, a parameter or a field is a secret. */
export function isSecretName(name: string): boolean {
  if (NO_SECRET.test(name)) return false
  const words = wordsOf(name)
  if (words.length === 1 && (words[0] === 'key' || words[0] === 'pass' || words[0] === 'code')) return true
  return words.some((word) => WORDS.has(word) || /(?:apikey|passwor[dt]|secret|token|signature)$/.test(word)) || (words.includes('key') && words.some((word) => KEYS_OF.has(word)))
}

/** How many different letters a text has for its length. Words use few of them again and again, and a key uses all. */
function bitsPerLetter(text: string): number {
  const counts = new Map<string, number>()
  for (const letter of text) counts.set(letter, (counts.get(letter) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) bits -= (count / text.length) * Math.log2(count / text.length)
  return bits
}

/** A long row of letters and digits in no order, which no person typed and no number of an order looks like. */
function looksMadeByChance(run: string): boolean {
  if (run.length < 20 || !/\d/.test(run) || !/[A-Za-z]/.test(run)) return false
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(run)) return false
  // words with a number between them: `invoice-2027-01-refund-of-delivery`
  if (run.split(/[-_.]/).every((part) => /^(?:[A-Za-z]?[a-z]*|[A-Z]*|\d*|[A-Za-z]{1,4}\d{1,8})$/.test(part))) return false
  return bitsPerLetter(run) >= 3.2
}

/** Where in a text a row of letters stands that looks like a key, whatever is said about it. */
export const chancePlaces = (text: string): [from: number, to: number][] =>
  [...text.matchAll(/[A-Za-z0-9_.+/=~-]{20,}/g)].flatMap(({ 0: run, index }) => (looksMadeByChance(run) || (/[+/=]/.test(run) && run.split(/[+/=]/).some(looksMadeByChance)) ? [[index, index + run.length] as [number, number]] : []))

/** Whether a value holds a secret, whatever its name is. */
export const holdsSecret = (value: string): boolean => value.length > 100_000 || secretPlaces(value).length > 0 || chancePlaces(value).length > 0

/**
 * Whether an address holds a key: a password before the host, or a parameter that is one, also behind "#". A long number that somebody made by chance is none,
 * because the address of a file often names its version that way.
 */
export function keyInAddress(address: string): boolean {
  let url: URL
  try { url = new URL(address.trim()) } catch { return secretPlaces(address).length > 0 }
  const parameters = [...url.searchParams, ...new URLSearchParams(url.hash.slice(1))]
  return url.username !== '' || url.password !== '' || parameters.some(([name, value]) => value !== '' && isSecretName(name)) || secretPlaces(address).length > 0
}
