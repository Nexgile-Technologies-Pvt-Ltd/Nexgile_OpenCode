/** The short name that the Runtime makes out of what people call a secret, so that a form shows it before it is sent. Of `secretNameOf` in packages/agent-runtime. */
export function shortNameOf(title: string): string {
  const plain = title.normalize('NFKD').replace(/ß/g, 'ss').replace(/\p{M}/gu, '').toLowerCase()
  const name = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, MOST).replace(/-+$/, '')
  return isShortName(name) ? name : ''
}
const MOST = 63
export const isShortName = (name: string): boolean => name.length <= MOST && /^[a-z0-9][a-z0-9-]*$/.test(name)
