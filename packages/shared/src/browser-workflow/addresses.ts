/**
 * The address of a recorded page without the secrets in it (#1121). A form that sends its fields with GET puts
 * the password a person typed into the next page's address, and a sign-in link carries its token there. A
 * recording is saved as a skill or as a test that gets committed, so neither may hold them.
 */

import type { RecordedStep } from './types'

type NavigateStep = Extract<RecordedStep, { type: 'navigate' }>

/** One `name=value` of a query or of a fragment that is written like one (`#access_token=…`). */
const PARAMETER = /([?&#;])([^=&#?;]+)=([^&#;]*)/g

/** The words of a parameter's name that say its value is a secret. */
const SECRET_WORDS = /(?:^| )(?:tokens?|jwt|pass|passwd|password|passwort|passcode|passphrase|pw|pwd|secret|credentials?|otp|totp|pin|cvv|cvc|csc|signature|sig|sid|session ?id|api ?key|access ?key|private ?key)(?: |$)/

function words(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim().toLowerCase()
}

function decoded(text: string): string {
  try { return decodeURIComponent(text.replace(/\+/g, ' ')) } catch { return text }
}

/**
 * `url` with the value of every secret parameter left out (`?street=Canal&pw=`), and the names of those parameters.
 * `secretFields`: the names of the password and code fields the person filled in during this recording.
 */
export function withoutSecrets(url: string, secretFields: ReadonlySet<string> = new Set()): { url: string; withheld: string[] } {
  const start = url.search(/[?#]/)
  const page = start < 0 ? url : url.slice(0, start)
  const rest = start < 0 ? '' : url.slice(start)
  const withheld: string[] = []
  const note = (name: string) => { if (!withheld.includes(name)) withheld.push(name) }

  const names = [...rest.matchAll(PARAMETER)].map(match => decoded(match[2]!))
  // The one-time code a sign-in service sends back always comes with its `state`; alone, a `code` is a product or a post code
  const signIn = names.includes('code') && names.includes('state')
  const secret = (name: string) => secretFields.has(name) || SECRET_WORDS.test(words(name)) || (signIn && (name === 'code' || name === 'state'))
  // An address inside the address: `next=%2Fthanks%3Fpw%3D…`
  const holdsSecret = (value: string) => [...decoded(value).matchAll(PARAMETER)].some(match => match[3] !== '' && secret(decoded(match[2]!)))

  const query = rest.replace(PARAMETER, (all, mark: string, raw: string, value: string) => {
    const name = decoded(raw)
    if (!value || !(secret(name) || holdsSecret(value))) return all
    note(name)
    return `${mark}${raw}=`
  })
  const signedOut = page.replace(/^(https?:\/\/)[^/@]*:[^/@]*@/i, (_all, scheme: string) => {
    note('password')
    return scheme
  })
  return { url: `${signedOut}${query}`, withheld }
}

/** A page change as it is recorded: its address without secrets, and which were left out. */
export function navigateStep(url: string, at: number, secretFields?: ReadonlySet<string>): NavigateStep {
  const clean = withoutSecrets(url, secretFields)
  return { type: 'navigate', url: clean.url, ...(clean.withheld.length ? { withheld: clean.withheld } : {}), at }
}

/**
 * `address` with the values left out that a rerun types from its own test account (`email=clerk%40shop.test`: the test
 * fills in `E2E_CLERK_EMAIL`), and the names of those parameters.
 */
export function withoutAccounts(address: string, typed: ReadonlySet<string>): { address: string; left: string[] } {
  const left: string[] = []
  const start = address.search(/[?#]/)
  if (start < 0 || typed.size === 0) return { address, left }
  const query = address.slice(start).replace(PARAMETER, (all, mark: string, raw: string, value: string) => {
    if (!typed.has(decoded(value).trim().toLowerCase())) return all
    left.push(decoded(raw))
    return `${mark}${raw}=`
  })
  return { address: address.slice(0, start) + query, left }
}

/** `the value of "pw"`, `the values of "code" and "state"` */
export function withheldValues(names: readonly string[]): string {
  const quoted = names.map(name => `"${name}"`)
  const list = quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}` : quoted[0]
  return `the ${quoted.length > 1 ? 'values' : 'value'} of ${list}`
}

/** A regular expression (as source text, `/…/`) that fits `address` with any value where one was left out. */
export function addressPattern(address: string, withheld: readonly string[]): string {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  let pattern = ''
  let from = 0
  for (const match of address.matchAll(PARAMETER)) {
    if (match[3] || !withheld.includes(decoded(match[2]!))) continue
    const end = match.index + match[0].length
    pattern += `${escape(address.slice(from, end))}[^&#;]*`
    from = end
  }
  pattern += escape(address.slice(from))
  // An address of the tested app is written without its origin: each environment has its own
  return `/^${address.startsWith('/') ? 'https?:\\/\\/[^/]+' : ''}${pattern}$/`
}
