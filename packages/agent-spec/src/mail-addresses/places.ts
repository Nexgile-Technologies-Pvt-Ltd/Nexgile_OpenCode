/** Where addresses stand in an input. */

const LOCAL = String.raw`[\p{L}\p{N}!#$%&'*+/=?^_{|}~\x60-]+(?:\.[\p{L}\p{N}!#$%&'*+/=?^_{|}~\x60-]+)*`
const LABEL = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?`
const DOMAIN = String.raw`${LABEL}(?:\.${LABEL})+`
const WHOLE = new RegExp(`^${LOCAL}@${DOMAIN}$`, 'u')
/** `Mara Hill <mara@acme.test>` */
const NAMED = /^[^<>]*<([^<>\s]+)>$/u
/** The longest that an address can be. */
const MOST_SIGNS = 320
const MOST_PLACES = 1_000

/** The address that a value is, in small letters, also with a name before it. Null: it is something else. */
export function addressIn(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed.length > MOST_SIGNS * 2 || !trimmed.includes('@')) return null
  const address = (NAMED.exec(trimmed)?.[1] ?? trimmed).normalize('NFC').toLowerCase()
  return address.length <= MOST_SIGNS && WHOLE.test(address) ? address : null
}

/** Every text of a value with its place. */
export function textsAt(value: unknown, path = ''): Array<{ path: string; text: string }> {
  if (typeof value === 'string') return [{ path, text: value }]
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, each]) => textsAt(each, `${path}/${name}`))
}

/** An address of an input: where it stands, as `/to/0`, as it is written there, and in small letters. */
export interface AddressAt {
  path: string
  written: string
  address: string
}

type Value = string | number | boolean | null | undefined | readonly Value[] | { readonly [name: string]: Value }

/**
 * Every value that is an address, or a list of addresses in one text, whatever its field is called. An address in the middle of a text is none: somebody
 * reads it there, and nothing goes to it.
 */
export function addressesAt(value: unknown): AddressAt[] {
  const all: AddressAt[] = []
  const look = (one: Value, path: string): void => {
    if (all.length >= MOST_PLACES) return
    if (typeof one === 'string') {
      const alone = addressIn(one)
      if (alone !== null) all.push({ path, written: one.trim(), address: alone })
      else if (one.length < 10_000 && /[,;]/u.test(one)) {
        const parts = one.split(/[,;]/u).map((part) => part.trim()).filter((part) => part !== '')
        const found = parts.map((part) => addressIn(part))
        if (parts.length > 0 && found.every((address) => address !== null)) all.push(...found.map((address, at) => ({ path, written: parts[at]!, address: address! })))
      }
    } else if (Array.isArray(one)) (one as readonly Value[]).forEach((each, at) => look(each, `${path}/${at}`))
    else if (typeof one === 'object' && one !== null) for (const [name, each] of Object.entries(one)) look(each, `${path}/${name}`)
  }
  look(value as Value, '')
  return all
}
