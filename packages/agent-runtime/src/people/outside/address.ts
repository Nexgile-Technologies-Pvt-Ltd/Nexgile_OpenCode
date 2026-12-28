/** The address of somebody outside, from the case or from the package. What is no usable address is asked nobody. */
import { domainToASCII } from 'node:url'

export interface Address {
  /** As the mail server gets it. */
  address: string
  /** In lower case and in the letters of the domain system: `xn--mller-kva.test`. */
  domain: string
}

// a name with quotes or a list of two addresses is nothing that a person types into a form
const LOCAL = /^[^\s\p{C}<>()[\]\\,;:"@]{1,64}$/u
const DOMAIN = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** A domain as the rules of an area have it. Null: it is none. */
export function domainOf(text: string): string | null {
  const domain = domainToASCII(text.trim().normalize('NFC').toLowerCase())
  return DOMAIN.test(domain) ? domain : null
}

export function addressOf(text: string): Address | null {
  const all = text.trim().normalize('NFC')
  const at = all.lastIndexOf('@')
  const [local, domain] = [all.slice(0, at), domainOf(all.slice(at + 1))]
  return at > 0 && LOCAL.test(local) && !/^\.|\.\.|\.$/.test(local) && domain !== null ? { address: `${local}@${domain}`, domain } : null
}

/** For the page behind the link: whoever has the email of somebody else learns no address from it. */
export function masked(address: string): string {
  const at = address.lastIndexOf('@')
  return `${[...address.slice(0, at)][0] ?? ''}…${address.slice(at)}`
}
