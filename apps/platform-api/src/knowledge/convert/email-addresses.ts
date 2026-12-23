/**
 * Email addresses in the text of a saved message (DRD-11): the text that is stored and searched keeps the domain only,
 * `…@acme.test`, so that a decision is found with the company it came from and no list of people's addresses grows in
 * Knowledge. The message itself, as it was uploaded, keeps them; its personal data (DSI-6) is counted before this.
 */

/** `jane.doe@`, `"Jane Doe"@`, and `jane.doe%40` as addresses in links are written; then the domain. */
const ADDRESS = /("[^"\n]{1,64}"|[\p{L}\p{N}!#$&'*+\-/=?^_{|}~](?:[\p{L}\p{N}.!#$&'*+\-/=?^_{|}~]|%(?!40)){0,63})(?:@|%40)((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}[\p{L}\p{N}-]{1,23}|\[[\d.:a-f]+\])/giu

/** How far before an address the start of the link that holds it is looked for. */
const LINK_CHARS = 2_000

/** `text` with every email address cut to its domain; in a link (`https://…?to=ada%40acme.test`) only its last part goes. */
export const withoutAddresses = (text: string): string =>
  text.replace(ADDRESS, (match: string, own: string, domain: string, at: number) => {
    const before = text.slice(Math.max(0, at - LINK_CHARS), at + own.length)
    const link = before.slice(Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n')) + 1).includes('://')
    return `${link ? own.replace(/[^/?&=]*$/, '') : ''}…@${domain}`
  })

/** The domain of an address; null for one that has none (an address inside an Exchange server). */
export function domainOf(address: string | undefined): string | null {
  const domain = address && /@([^@\s<>]+)$/.exec(address.trim())?.[1]
  return domain ? domain.toLowerCase() : null
}

/** A person as the text names them: `Jane Doe (acme.test)`. */
export function personOf({ name, address }: { name?: string | undefined; address?: string | undefined }): string | null {
  const domain = domainOf(address)
  // a name that is the address itself, as many programs write it
  const own = name?.replace(/[\r\n]+/g, ' ').trim().replace(/^['"]+|['"]+$/g, '')
  const shown = own && !own.includes('@') ? own : null
  if (shown) return domain ? `${shown} (${domain})` : shown
  return domain ? `…@${domain}` : null
}
