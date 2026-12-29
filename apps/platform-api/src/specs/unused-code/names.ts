/**
 * DBR-8: the names of what production called, as a list of calls has them: addresses, programs, routines of a database, and files.
 * Pure.
 *
 * An address says who asked for what (`/customers/4711/orders`), so nothing of it is kept that is a value: a number, an identifier,
 * a date or an email address becomes `{…}`, and its query goes.
 */

/** What stands for a value in an address. */
export const VALUE = '{…}'

const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|TRACE|CONNECT|ANY|ALL)$/i
const UUID = /^\{?[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}\}?$/i
/** A parameter as a framework or a gateway writes it: `:id`, `{id}`, `<int:id>`, `[id]`, `[...all]`, `*`, `$id`. */
const PARAMETER = /^(?::.+|\{.*\}|<.*>|\(.*\)|\[.*\]|\*+.*|\$\{?\w+\}?)$/

/** What stands at the end of a route for everything below it: `**`, `*`, `*rest`, `{*rest}`, `:rest*`, `[...rest]`, `<path:rest>`. */
const EVERYTHING = /^(?:\*+\w*|\{\*\w+\}|\{\w+:\.[*+]\}|:\w+(?:[*+]|\(\.\*\))|\[{1,2}\.{3}\w+\]{1,2}|<path:\w+>|\(\.\*\))$/

/** A part of an address that is a value, or stands for one. */
export function isValue(part: string): boolean {
  if (part === VALUE || PARAMETER.test(part)) return true
  if (part.includes('@') || part.includes('=') || part.includes(',')) return true
  if (UUID.test(part) || /^\d{4}-\d\d(?:-\d\d)?/.test(part)) return true
  const digits = part.replace(/\D/g, '').length
  if (digits === 0) return part.length > 60
  // `v2`, `oauth2` and `step-3` are names; `4711`, `ORD-4711` and `9f8c2d11aa` are values
  if (digits === part.length || digits >= 4) return true
  return part.length >= 20 && !/[-_.]/.test(part)
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The parts of an address without its server, its query and its values. */
export function addressParts(text: string): string[] {
  const path = text
    .replace(/^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i, '')
    .replace(/[?#].*$/, '')
    .replace(/;[^/]*/g, '')
  return path
    .split('/')
    .map((part) => decoded(part).trim())
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .map((part) => (isValue(part) ? VALUE : part))
}

/** `GET https://shop.example/orders/4711?x=1 HTTP/1.1` is `GET /orders/{…}`. Without a method it is one of any. */
export function addressOf(text: string, method = ''): string {
  const words = text.trim().replace(/^"|"$/g, '').replace(/\s+HTTP\/[\d.]+$/i, '').split(/\s+/)
  const named = METHOD.test(words[0]!) && words.length > 1 ? words.shift()! : method.trim()
  const path = `/${addressParts(words.join(' ')).join('/')}`
  return METHOD.test(named) && !/^(?:any|all)$/i.test(named) ? `${named.toUpperCase()} ${path}` : path
}

export interface Address {
  /** Null: of any. */
  method: string | null
  /** In small letters; `VALUE` for a parameter. */
  parts: string[]
  /** A route of everything below `parts`, as a gateway has them (`/shop/**`), or a router that hangs there (`USE /shop`). */
  below: boolean
  /** Its last part is only how one begins: Istio's `prefix: /shop` is `/shop**`, and takes `/shops` as well. */
  open: boolean
}
/** An address of the code (`GET /orders/:id`) or of a list, in parts that can be compared. */
export function readAddress(name: string): Address {
  const [, method, path] = /^(?:([A-Z]+)\s+)?(.*)$/s.exec(name.trim())!
  const everything = EVERYTHING.test(/([^/]*)\/*$/.exec(path!)![1]!)
  const open = !everything && /[^/*]\*+$/.test(path!)
  const parts = addressParts(open ? path!.replace(/(?<!\*)\*+$/, '') : path!).map((part) => part.toLowerCase())
  return { method: method && !/^(?:ANY|ALL|USE)$/.test(method) ? method : null, parts: everything ? parts.slice(0, -1) : parts, below: everything || open || method === 'USE', open }
}

/** Files that are run by their name. */
const RUN_AS = /\.(?:sh|ksh|bash|bat|cmd|ps1|py|pl|rb|php|js|mjs|cjs|ts|jar|war|class|exe|dll|cbl|cob|jcl|proc|sas|sql|rex|rexx|rpg|rpgle|clle|dtsx|ktr|kjb)$/i

/** `SHOP."OLD_API".YEARLY(NUMBER)` is shop, old_api, yearly; `PROD.LOAD(PAY01)` and `/opt/batch/pay01.sh` are pay01. */
export function nameParts(name: string, kind: 'programs' | 'routines'): string[] {
  let text = name.trim().toLowerCase().replace(/["'`[\]]/g, '')
  if (kind === 'programs') {
    text = /\(([\w$#@-]+)\)$/.exec(text)?.[1] ?? text
    if (/[/\\]/.test(text) || RUN_AS.test(text)) text = text.split(/[/\\]/).at(-1)!.replace(RUN_AS, '')
  } else text = text.replace(/\(.*$/s, '')
  return text.split(/::|[.#/\\!]/).map((part) => part.trim()).filter((part) => part !== '')
}

/** A path with `/` between its folders, from where a repository can begin: nobody's home folder is in it. */
export function pathOf(text: string): string {
  return text
    .trim()
    .replace(/\\/g, '/')
    .replace(/^file:\/\//i, '')
    .replace(/^[a-z]:\//i, '/')
    .replace(/^\/(?:home|users|documents and settings)\/[^/]+\//i, '')
    .split('/')
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .join('/')
}
