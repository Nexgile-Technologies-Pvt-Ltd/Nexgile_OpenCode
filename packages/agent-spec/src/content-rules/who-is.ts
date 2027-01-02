/** What an entry on a list of people outside is. Without a library: the pages of the Console check what somebody types with this. */
const DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}[\p{L}\p{N}-]{0,61}[\p{L}\p{N}]$/u
const isPhone = (text: string): boolean => /^\+[\d\s().\/-]+$/.test(text) && text.replace(/\D/g, '').length >= 7 && text.replace(/\D/g, '').length <= 15
/** What an entry of `except` is. Null: none of the three. */
export function kindOfException(entry: string): 'domain' | 'email' | 'phone' | null {
  const text = entry.normalize('NFKC').trim()
  if (isPhone(text)) return 'phone'
  const at = text.lastIndexOf('@')
  if (at === -1) return DOMAIN.test(text) ? 'domain' : null
  return at > 0 && at <= 64 && !/[\s<>,;]/.test(text.slice(0, at)) && DOMAIN.test(text.slice(at + 1)) ? 'email' : null
}
