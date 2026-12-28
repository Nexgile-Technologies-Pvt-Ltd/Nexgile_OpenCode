/** Holds an action to what the settings of the area allow: only these projects, only addresses of these domains. */
import type { ActionDescription } from '@nexgile/agent-connectors/schema'
import type { Json, JsonObject } from '../../contracts/index.ts'

/** One plain address: a name in front of it, a list or a comment could hide a second one. */
const ADDRESS = /^[^\s@,;:<>()[\]"\\]{1,64}@([a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?)$/i

function textsIn(value: Json): string[] {
  if (Array.isArray(value)) return value.flatMap(textsIn)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(textsIn)
  return value === null ? [] : [String(value)]
}

/** The texts that have to be an address. In a group of fields, such as `{ name, mail }`, those with an "@". */
const addressesIn = (value: Json): string[] => (Array.isArray(value) ? value.flatMap(addressesIn) : typeof value === 'object' && value !== null ? textsIn(value).filter((text) => text.includes('@')) : textsIn(value))

/** Why this input may not go, for a person and for an agent, or null. It names the field and not the value. */
export function boundProblem({ bounds = {} }: Pick<ActionDescription, 'bounds'>, only: Readonly<Record<string, readonly string[]>>, input: JsonObject, connection: string): string | null {
  for (const [field, { of, needed = false }] of Object.entries(bounds)) {
    const allowed = Object.hasOwn(only, field) ? only[field]! : null
    const value = Object.hasOwn(input, field) ? input[field]! : null
    const isEmpty = value === null || value === '' || (Array.isArray(value) && value.length === 0)
    if (allowed === null) {
      if (needed && !isEmpty) return `The settings of the connection "${connection}" have to say which values "${field}" may have, and they do not. An administrator writes them under "only".`
      continue
    }
    if (of === 'mail_domains') {
      const domains = new Set(allowed.map((domain) => domain.toLowerCase().replace(/^@/, '')))
      for (const text of isEmpty ? [] : addressesIn(value)) {
        const domain = ADDRESS.exec(text)?.[1]?.toLowerCase()
        if (domain === undefined) return `"${field}" has to hold one plain mail address in each place, because the settings of the connection "${connection}" allow only some domains.`
        if (!domains.has(domain)) return `The settings of the connection "${connection}" allow "${field}" only with addresses of ${listed([...domains])}.`
      }
      continue
    }
    // without a value the system takes one of its own, and nobody has allowed that one
    if (isEmpty) return `"${field}" is needed here, because the settings of the connection "${connection}" allow only some values of it.`
    if (textsIn(value).some((text) => !allowed.includes(text))) return `The settings of the connection "${connection}" do not allow this value of "${field}". An administrator has listed the possible ones.`
  }
  return null
}

const listed = (names: readonly string[]): string => (names.length <= 5 ? names.map((name) => `"${name}"`).join(', ') : `${names.length} domains that an administrator has listed`)
