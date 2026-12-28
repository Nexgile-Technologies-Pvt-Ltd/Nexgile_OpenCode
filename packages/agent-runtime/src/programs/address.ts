/** The address of a webhook, and the host at which the start of a run may name one, as a person or a program writes them (OPN-2). */

export type AddressProblem = 'no_address' | 'not_https' | 'has_login' | 'has_question' | 'has_mark'

export const ADDRESS_WORDS: Record<AddressProblem, string> = {
  no_address: 'is no address such as https://erp.example.com/agents',
  not_https: 'has to begin with https://, so that nobody on the way reads or changes a call',
  has_login: 'has a name or a password in it. Leave them out: the signature shows who calls',
  has_question: 'has a "?" or a "#" in it. Leave out what follows: it is often a secret, and everybody with a role in the area can read this address',
  has_mark: 'has a "#" in it, and what follows it is sent to nobody',
}

/** As `URL` gives it back: `*` and an empty part stay in it, and no name has them. */
const HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9_-]+(\.[a-z0-9_-]+)*)$/

/** `plain`: http is taken too, on the machine of a developer. `takesQuestion`: what follows a "?" is kept where nobody reads it. */
export function webhookAddress(text: string, { plain = false, takesQuestion = false }: { plain?: boolean; takesQuestion?: boolean } = {}): URL | AddressProblem {
  const url = text.length > 2000 || /[\s\p{C}]/u.test(text.trim()) ? null : URL.parse(text.trim())
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || !HOST.test(url.hostname)) return 'no_address'
  if (url.protocol === 'http:' && !plain) return 'not_https'
  if (url.username !== '' || url.password !== '') return 'has_login'
  if (!takesQuestion && /[?#]/.test(text)) return 'has_question'
  if (text.includes('#')) return 'has_mark'
  return url
}

/** `erp.example.com` or `erp.example.com:8443`, as an address there has it. Null: it is none. */
export function webhookHost(text: string): string | null {
  const url = /[/\\@?#\s]/.test(text.trim()) ? null : URL.parse(`https://${text.trim()}`)
  return url && HOST.test(url.hostname) && url.pathname === '/' ? url.host : null
}
