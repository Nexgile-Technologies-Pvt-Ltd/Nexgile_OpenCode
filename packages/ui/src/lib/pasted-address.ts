/**
 * An address as somebody pastes it into a field for one: the brackets, the quotation marks and the full stop of the sentence that it stood in come
 * along, or the name of the person. Only a text that holds one address and nothing else is changed. It can be seen in the field, so nothing is said.
 */
const PARTNER: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' }
const AT_THE_END = new Set('.,;:!?…>"\'`“”„»«’‘|*'.split(''))
/** `[the server](https://…)`, as chat programs and notes write a link. */
const LINKED = /^\[[^\][]*\]\((\S+)\)[.,;]?$/
/** `{ "mcpServers": { "parts": { "url": "https://…" } } }`: the makers of servers give their address as the settings of a program. */
const SETTINGS = /^[{"][^]*}$/
const ADDRESS = /^[a-z][a-z\d+.-]*:\/\/\S+$/i

export function pastedWebAddress(pasted: string): string {
  const whole = pasted.trim()
  const named = SETTINGS.test(whole) ? [...new Set(whole.match(/https?:\/\/[^\s"]+/gi))] : []
  if (named.length === 1) return named[0]!
  const text = (LINKED.exec(whole)?.[1] ?? whole).replace(/^[<([{"'`“”„»«‘’*|]+/, '')
  if (!ADDRESS.test(text)) return pasted
  let end = text.length
  for (; end > 0; end -= 1) {
    const last = text[end - 1]!
    if (AT_THE_END.has(last)) continue
    const partner = PARTNER[last]
    // `…/wiki/Order_(shop)` has both
    if (partner === undefined || text.slice(0, end).split(partner).length >= text.slice(0, end).split(last).length) break
  }
  return text.slice(0, end)
}

const IN_BRACKETS = /<(?:mailto:)?([^\s<>@]+@[^\s<>@]+)>/gi
/** `Fischer, Lena <lena@shop.test>`, as a mail program copies it, and `mailto:lena@shop.test`. */
export function pastedEmail(pasted: string): string {
  const [one, ...more] = [...pasted.matchAll(IN_BRACKETS)]
  // the name can be the address once more
  if (one && more.length === 0 && !pasted.replace(one[0], '').replaceAll(one[1]!, '').includes('@')) return one[1]!
  const alone = /^["'(]?(?:mailto:)?([^\s<>@"'();,]+@[^\s<>@"'();,?]+?)["')]?[.,;]?$/i.exec(pasted.trim())
  return alone ? alone[1]! : pasted
}
