/**
 * The texts of an MCP server, which the protocol calls resources: each has an address of its own, such as `docs://handbook/returns`. A server
 * can also name a form of address with a value in it (`invoices://{id}`, RFC 6570).
 */
import { isObject } from './canonical.ts'

/** A text as its server lists it. */
export interface ReadResource {
  /** The address, or its form when `fields` holds names. */
  address: string
  /** The values that stand in the address, in their order. Empty for one text. */
  fields: string[]
  name: string
  title: string | null
  description: string | null
  mediaType: string | null
  /** In bytes, when the server says it. */
  size: number | null
  /** Why it cannot be used, for a person; null when it can be. */
  problem: string | null
}

export const MAX_ADDRESS = 1_000

/** `{path}`, `{+path}`, `{?page,lang}`: an operator and names. */
const PART = /\{([+#./;?&]?)([^{}]*)\}/g
const NAMES = /^[A-Za-z_][A-Za-z0-9_]*(,[A-Za-z_][A-Za-z0-9_]*)*$/

/** For each operator: what stands before the first value, what between two, whether the name stands there too, and which signs stay as they are. */
const WAYS: Record<string, { first: string; between: string; isNamed: boolean; keeps: boolean }> = {
  '': { first: '', between: ',', isNamed: false, keeps: false },
  '+': { first: '', between: ',', isNamed: false, keeps: true },
  '#': { first: '#', between: ',', isNamed: false, keeps: true },
  '.': { first: '.', between: '.', isNamed: false, keeps: false },
  '/': { first: '/', between: '/', isNamed: false, keeps: false },
  ';': { first: ';', between: ';', isNamed: true, keeps: false },
  '?': { first: '?', between: '&', isNamed: true, keeps: false },
  '&': { first: '&', between: '&', isNamed: true, keeps: false },
}

/** What is wrong with an address of a text, or null. */
export function addressProblem(address: string): string | null {
  if (address.length > MAX_ADDRESS) return `An address has at most ${MAX_ADDRESS.toLocaleString('en-US')} characters.`
  if (!/^[a-z][a-z0-9+.-]*:/i.test(address)) return 'The address of a text begins with its kind and a colon, such as "docs://handbook/returns".'
  if (/[\s\p{C}]/u.test(address)) return 'An address has no spaces and no invisible characters.'
  if (address.includes('${')) return 'An address takes a field of the input in braces, without a dollar sign: "invoices://{id}".'
  const parts = [...address.matchAll(PART)]
  if (/[{}]/.test(address.replace(PART, '')) || parts.some(([, , names]) => !NAMES.test(names!))) return 'Between braces stands the name of a field of the input: "invoices://{id}".'
  return null
}

/** The names in the braces of an address, each once. */
export function addressFields(address: string): string[] {
  return [...new Set([...address.matchAll(PART)].flatMap(([, , names]) => names!.split(',')))]
}

/** The address with these values. A value that is not there leaves its place out. Everything that could change the form of the address is written with percent signs. */
export function addressWith(address: string, values: Readonly<Record<string, unknown>>): string {
  return address.replace(PART, (_, operator: string, names: string) => {
    const { first, between, isNamed, keeps } = WAYS[operator]!
    const said = names.split(',').flatMap((name) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined
      if (value === undefined || value === null) return []
      const text = encoded(String(value), keeps)
      if (!isNamed) return [text]
      return [text === '' && operator === ';' ? name : `${name}=${text}`]
    })
    return said.length === 0 ? '' : first + said.join(between)
  })
}

const encoded = (text: string, keeps: boolean): string => {
  const all = encodeURIComponent(text.toWellFormed()).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
  return keeps ? all.replace(/%(21|23|24|26|27|28|29|2A|2B|2C|2F|3A|3B|3D|3F|40|5B|5D)/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))) : all
}

/** One item of `resources/list` or of `resources/templates/list`, or null when it has no address to read it by. */
export function readResource(item: unknown): ReadResource | null {
  if (!isObject(item)) return null
  const address = typeof item.uriTemplate === 'string' ? item.uriTemplate : item.uri
  if (typeof address !== 'string' || address === '') return null
  const isForm = typeof item.uriTemplate === 'string'
  // an address of one text can hold a brace. Nobody can write it into a package, because there it would be a field
  const problem = addressProblem(address) ?? (!isForm && addressFields(address).length > 0 ? 'Its address has braces in it, so it cannot be named in a package.' : null)
  const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
  return {
    address,
    fields: isForm && problem === null ? addressFields(address) : [],
    name: text(item.name) ?? address,
    title: text(item.title),
    description: text(item.description),
    mediaType: text(item.mimeType),
    size: typeof item.size === 'number' && item.size >= 0 ? item.size : null,
    problem,
  }
}
