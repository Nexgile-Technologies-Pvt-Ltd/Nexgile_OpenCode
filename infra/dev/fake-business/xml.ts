/**
 * A small and strict reader of XML for the made-up systems (CNX-13, #2021), and what they need to write it. It is written apart from the
 * reader of the product on purpose: a mistake in how the product writes XML would not show if the same code read it again. Whatever is not
 * well-formed is refused, and so is a DOCTYPE, as SOAP asks (https://www.w3.org/TR/soap12-part1/#soapenv).
 */
export interface XmlNode {
  /** The namespace; empty when there is none. */
  ns: string
  name: string
  /** By the name; one with a namespace as `{namespace}name`. */
  attributes: Record<string, string>
  children: XmlNode[]
  /** All text of the element itself, one after the other. */
  text: string
}

export class NotXml extends Error {}

const NAME = '[A-Za-z_\\u00C0-\\uFFFD][\\w.\\-\\u00B7\\u00C0-\\uFFFD]*'
const TOKEN = new RegExp(
  [
    '<!--((?:(?!--)[^])*)-->',
    '<!\\[CDATA\\[([^]*?)\\]\\]>',
    `<\\/(${NAME}(?::${NAME})?)\\s*>`,
    `<(${NAME}(?::${NAME})?)((?:\\s+${NAME}(?::${NAME})?\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(\\/?)>`,
    '([^<]+)',
  ].join('|'),
  'uy',
)
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decoded(text: string): string {
  if (/&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9A-Fa-f]+);)/.test(text)) throw new NotXml('a "&" stands alone, or before a name that nobody knows')
  return text.replace(/&(#x[0-9A-Fa-f]+|#\d+|\w+);/g, (_, name: string) => (name.startsWith('#') ? String.fromCodePoint(name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))) : (NAMED[name] as string)))
}

/** The root element of a text in XML. Throws `NotXml` with what is wrong. */
export function readXmlStrictly(source: string): XmlNode {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(text)) throw new NotXml('a sign stands in it that XML cannot hold')
  const head = /^<\?xml\s[^?]*\?>\s*/.exec(text)?.[0].length ?? 0
  if (/<!DOCTYPE/i.test(text)) throw new NotXml('a DOCTYPE is not taken')
  let root: XmlNode | null = null
  const open: Array<{ node: XmlNode; tag: string; spaces: Record<string, string> }> = []
  TOKEN.lastIndex = head
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex
    const found = TOKEN.exec(text)
    if (!found) throw new NotXml(`it is not well-formed at character ${at + 1}: ${JSON.stringify(text.slice(at, at + 30))}`)
    const [, , cdata, end, start, given = '', closes, words] = found
    const inside = open.at(-1)
    if (cdata !== undefined || words !== undefined) {
      if (words?.includes(']]>')) throw new NotXml('"]]>" stands in a text')
      if (inside) inside.node.text += cdata ?? decoded(words as string)
      else if (cdata !== undefined || (words as string).trim() !== '') throw new NotXml('a text stands outside of the first element')
    } else if (end !== undefined) {
      if (inside?.tag !== end) throw new NotXml(`</${end}> closes <${inside?.tag ?? 'nothing'}>`)
      open.pop()
    } else if (start !== undefined) {
      if (!inside && root) throw new NotXml('there are two first elements')
      const spaces: Record<string, string> = { xml: 'http://www.w3.org/XML/1998/namespace', ...inside?.spaces }
      const pairs = [...given.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]): [string, string] => [name as string, decoded(a ?? b ?? '')])
      if (new Set(pairs.map(([name]) => name)).size !== pairs.length) throw new NotXml(`<${start}> has an attribute twice`)
      for (const [name, value] of pairs) {
        if (name === 'xmlns') spaces[''] = value
        else if (name.startsWith('xmlns:')) {
          if (value === '') throw new NotXml(`${name} is empty`)
          spaces[name.slice(6)] = value
        }
      }
      const full = (name: string, isAttribute: boolean): { ns: string; name: string } => {
        const [prefix, local] = name.includes(':') ? (name.split(':') as [string, string]) : ['', name]
        if (prefix !== '' && spaces[prefix] === undefined) throw new NotXml(`the prefix "${prefix}" is not declared`)
        return { ns: prefix === '' && isAttribute ? '' : (spaces[prefix] ?? ''), name: local }
      }
      const node: XmlNode = { ...full(start, false), attributes: {}, children: [], text: '' }
      for (const [name, value] of pairs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue
        const own = full(name, true)
        node.attributes[own.ns === '' ? own.name : `{${own.ns}}${own.name}`] = value
      }
      if (inside) inside.node.children.push(node)
      else root = node
      if (closes !== '/') open.push({ node, tag: start, spaces })
    }
  }
  if (open.length > 0) throw new NotXml(`<${open.at(-1)?.tag}> is not closed`)
  if (!root) throw new NotXml('there is no element in it')
  return root
}

export const childOf = (node: XmlNode | undefined, name: string, ns?: string): XmlNode | undefined => node?.children.find(child => child.name === name && (ns === undefined || child.ns === ns))

/** A value as XML holds it. */
export const inXml = (value: string | number): string => String(value).replace(/[&<>"\r]/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\r': '&#13;' })[sign] as string)
