/** Who changed what in an area, in parts that a page or a file puts into words (GRD-1, docs/agents/rules-for-laws.md). Names alone, never a value. */
import { PROOFS } from '@nexgile/agent-spec/content-rules'
import type { Json } from '../contracts/index.ts'
import type { AreaChange } from '../store/index.ts'

/** What somebody can ask for alone. */
export const CHANGE_GROUPS = {
  settings: [...PROOFS.settings, 'organization_rules.taken', 'organization_rules.ended'],
  keys: PROOFS.keys,
  roles: [...PROOFS.roles, 'person.back', 'person.away', 'person.here_again'],
  releases: PROOFS.releases,
  /** Of a Runtime that Nexgile runs for its customer (RDY-8): whom an administrator let look inside, and what they looked at. */
  help: ['help.opened', 'help.refused', 'help.ended', 'help.looked'],
} as const satisfies Record<string, readonly string[]>
export type ChangeGroup = keyof typeof CHANGE_GROUPS
export const CHANGE_GROUP_IDS = Object.keys(CHANGE_GROUPS) as ChangeGroup[]
type ChangeType = (typeof CHANGE_GROUPS)[ChangeGroup][number]

export const CHANGE_KINDS = ['setting', 'settings_file', 'rules', 'rules_ended', 'role_given', 'role_taken', 'person_back', 'person_away', 'person_here_again', 'key_made', 'key_ended', 'secret_given', 'secret_removed', 'old_secret_ended', 'encryption_key', 'release', 'help_opened', 'help_refused', 'help_ended', 'help_looked'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

export interface ShownChange {
  number: number
  at: Date
  kind: ChangeKind
  /** `studio`, `server`: whoever brought in the rules of the organisation there. `name`: null when nobody here has this name any more. */
  by: { kind: 'person' | 'access_key' | 'studio' | 'server' | 'program'; name: string | null }
  /** The setting, the person, the key, the system or the package. Null: there is only one, or its name is gone. */
  about: string | null
  /** The role, the version, the new number, or what in the settings file is another one. */
  more: string | null
  reason: string | null
}

type Details = AreaChange['details']
const text = (value: Json | undefined): string | null => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : null)
const list = (value: Json | undefined): string | null => (Array.isArray(value) && value.length > 0 ? value.join(', ') : null)

const READ: Record<ChangeType, (details: Details, name: string | null) => Pick<ShownChange, 'kind' | 'about' | 'more'>> = {
  'setting.changed': (d) => ({ kind: 'setting', about: text(d.name), more: text(d.number) }),
  'settings_file.changed': (d) => ({ kind: 'settings_file', about: null, more: list(d.changed) }),
  'organization_rules.taken': (d) => ({ kind: 'rules', about: text(d.organization), more: text(d.number) }),
  'organization_rules.ended': () => ({ kind: 'rules_ended', about: null, more: null }),
  'role.given': (d, name) => ({ kind: 'role_given', about: name, more: text(d.role) }),
  'role.taken': (d, name) => ({ kind: 'role_taken', about: name, more: text(d.role) }),
  'person.back': (_, name) => ({ kind: 'person_back', about: name, more: null }),
  'person.away': (_, name) => ({ kind: 'person_away', about: name, more: null }),
  'person.here_again': (_, name) => ({ kind: 'person_here_again', about: name, more: null }),
  'key.created': (d, name) => ({ kind: 'key_made', about: name ?? text(d.name), more: text(d.role) }),
  'key.revoked': (_, name) => ({ kind: 'key_ended', about: name, more: null }),
  'connection.secret_stored': (d) => ({ kind: 'secret_given', about: text(d.connection), more: text(d.part) }),
  'connection.old_secret_ended': (d) => ({ kind: 'old_secret_ended', about: text(d.connection), more: text(d.part) }),
  'connection.secret_removed': (d) => ({ kind: 'secret_removed', about: text(d.connection), more: text(d.part) }),
  'model_connection.key_stored': (d) => ({ kind: 'secret_given', about: text(d.connection), more: null }),
  'model_connection.key_removed': (d) => ({ kind: 'secret_removed', about: text(d.connection), more: null }),
  'channel.secret_stored': (d) => ({ kind: 'secret_given', about: text(d.channel), more: text(d.name) }),
  'channel.secret_removed': (d) => ({ kind: 'secret_removed', about: text(d.channel), more: text(d.name) }),
  'memory.service_key_stored': (d) => ({ kind: 'secret_given', about: text(d.service), more: null }),
  'memory.service_key_removed': (d) => ({ kind: 'secret_removed', about: text(d.service), more: null }),
  'webhook.secret_renewed': (d) => ({ kind: 'secret_given', about: text(d.address), more: null }),
  'event_address.secret_made': (d) => ({ kind: 'secret_given', about: text(d.address), more: null }),
  'event_address.old_secret_ended': (d) => ({ kind: 'old_secret_ended', about: text(d.address), more: null }),
  'alert.secret_stored': (d) => ({ kind: 'secret_given', about: text(d.alert), more: text(d.by) }),
  'alert.secrets_removed': (d) => ({ kind: 'secret_removed', about: text(d.alert), more: null }),
  'encryption_key.changed': (d) => ({ kind: 'encryption_key', about: null, more: text(d.key) }),
  'release.activated': (d) => ({ kind: 'release', about: text(d.package), more: text(d.version) }),
  'help.opened': (d) => ({ kind: 'help_opened', about: text(d.person), more: d.withTexts === true ? 'texts' : 'numbers' }),
  'help.refused': (d) => ({ kind: 'help_refused', about: text(d.person), more: null }),
  'help.ended': (d) => ({ kind: 'help_ended', about: text(d.person), more: text(d.why) }),
  'help.looked': (d) => ({ kind: 'help_looked', about: text(d.person), more: [text(d.what), text(d.about)].filter((one) => one !== null).join(' ') || null }),
}

/** What to say about an event of this type. `name`: of the person or of the key that it is about. Null: this list has no words for it. */
export const readChange = (type: string, details: Details, name: string | null): Pick<ShownChange, 'kind' | 'about' | 'more'> | null => (Object.hasOwn(READ, type) ? READ[type as ChangeType](details, name) : null)

/** Whoever brings in the rules of the organisation stands in the details: `studio`, or `server:` with the name that was given there. */
function byOf({ actor, actorName, details }: AreaChange): ShownChange['by'] {
  if (actor.kind !== 'system') return { kind: actor.kind, name: actorName }
  const by = text(details.by)
  if (by === 'studio') return { kind: 'studio', name: null }
  return by?.startsWith('server:') ? { kind: 'server', name: by.slice('server:'.length) } : { kind: 'program', name: null }
}

export const shownChange = (change: AreaChange): ShownChange => ({
  number: change.number, at: change.at, by: byOf(change), ...READ[change.type as ChangeType](change.details, change.aboutName), reason: text(change.details.reason),
})
