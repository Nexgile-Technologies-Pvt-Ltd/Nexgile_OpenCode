/** Several connections of an area behind one name of a package (TOL-2, #2151), in the words of the reader. docs/agents/connection-choices.md */
import { kindName } from '../connections/kind-names.ts'
import type { Texts } from '../i18n/index.ts'
import { roleName } from '../ui/role-name.ts'
import type { Tone } from '../runs/sentence.ts'
import { tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'
import type { LeadsTo, Who } from './chosen.ts'

/** `MCP server mcp.north.example` */
export function leadsToWords({ t }: Pick<Texts, 't'>, { connection, kind, host }: LeadsTo): string {
  if (kind === null) return t('choices.leads.gone', { name: visible(connection) })
  return host === null ? t('choices.leads.kind', { kind: kindName(t, kind), name: visible(connection) }) : t('choices.leads.host', { kind: kindName(t, kind), host: visible(host) })
}

/** Two accounts can lie at one address. Then the name of the connection says which is which: `Database, connection warehouse-south`. Asked once for a list, which can have 1,000. */
export function leadsApart(texts: Pick<Texts, 't'>, all: readonly LeadsTo[]): (one: LeadsTo) => string {
  const addressOf = ({ kind, host }: LeadsTo): string => JSON.stringify([kind, host])
  const at = new Map<string, Set<string>>()
  for (const one of all) at.set(addressOf(one), (at.get(addressOf(one)) ?? new Set()).add(one.connection))
  return (one) => leadsToWords(texts, (at.get(addressOf(one))?.size ?? 0) > 1 ? { ...one, host: null } : one)
}

export const TONES: Readonly<Record<LeadsTo['state'], Tone>> = { works: 'good', away: 'bad', gone: 'bad', paused: 'waiting', not_tested: 'plain' }

/** `Only the role “purchasing head”`, `Only for the roles “Operator” and “buyer”, and the access keys ERP`. Null: everybody who may start it. */
export function whoWords(texts: Texts, who: Who | null): string | null {
  if (who === null) return null
  const { t, language } = texts
  const list = (names: readonly string[]): string => new Intl.ListFormat(tagOf(language)).format(names)
  const roles = who.roles.map((role) => roleName(texts, role))
  const keys = who.keys.map(({ name }) => (name === null ? t('choices.for.key.gone') : visible(name)))
  if (keys.length === 0) return t('choices.for.roles', { count: roles.length, names: list(roles) })
  if (roles.length === 0) return t('choices.for.keys', { count: keys.length, names: list(keys) })
  return t('choices.for.both', { roles: list(roles), keys: list(keys) })
}
