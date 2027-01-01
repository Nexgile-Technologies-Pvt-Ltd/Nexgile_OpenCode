/**
 * What lies under the customer's own key and what does not (CTL-9): the table on the page, and the only place that says so. Nothing is claimed here that is not so.
 *
 * `holds` names what the inventory of data (docs/privacy/data-inventory.md) calls it, so a new kind of stored data without a line here fails
 * `__tests__/kinds.test.ts`: a section of the inventory, and in the section of the database its categories.
 */
import type { KEY_KIND_REASONS, KeyKind } from '@nexgile/platform-client'
import { OBJECT_CLASS_NAMES, type ObjectClass } from '../storage/classes.ts'

interface Kind {
  kind: KeyKind
  isUnder: boolean
  why: (typeof KEY_KIND_REASONS)[number] | null
  holds: { database?: 'credential' | 'customer-content' | 'personal' | 'operational'; sections?: readonly string[] }
}

export const KINDS: readonly Kind[] = [
  // each with the organisation's data key; what is only checked, such as a password or a token of ours, is a hash that nobody can read
  { kind: 'secrets', isUnder: true, why: null, holds: { database: 'credential' } },
  { kind: 'files', isUnder: true, why: null, holds: { sections: ['Object storage'] } },
  // the disks of every provider that runs workspaces are encrypted with its own keys, and none takes another for one disk
  { kind: 'disks', isUnder: false, why: 'provider', holds: { sections: ['Workspace volumes and snapshots'] } },
  { kind: 'texts', isUnder: false, why: 'search', holds: { database: 'customer-content' } },
  { kind: 'people', isUnder: false, why: 'sign_in', holds: { database: 'personal' } },
  { kind: 'records', isUnder: false, why: 'proof', holds: { database: 'operational', sections: ['Telemetry'] } },
  { kind: 'copies', isUnder: false, why: 'older', holds: { sections: ['Backups'] } },
]

/** Sections of the inventory that hold nothing of an organisation. */
export const OF_THE_PLATFORM = ['Secrets manager and key management', 'Third parties'] as const

/** Files that are not an organisation's: a person gets what is theirs, whatever an organisation does with its key. */
export const NOT_SEALED: ReadonlySet<ObjectClass> = new Set<ObjectClass>(['personal_export'])
export const SEALED_CLASSES: readonly ObjectClass[] = OBJECT_CLASS_NAMES.filter((name) => !NOT_SEALED.has(name))
