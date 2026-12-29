/** The words for roles: what one is called, since when somebody has it and through what, and why it ended. */
import type { Answer } from '../api/client.ts'
import type { Texts, TextKey } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type RoleTime = Answer<'people.role_times'>['times'][number]

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }
export const RUNTIME_ROLES = Object.keys(ROLE_NAMES)
export const roleName = ({ t }: Pick<Texts, 't'>, role: string): string => (Object.hasOwn(ROLE_NAMES, role) ? t(ROLE_NAMES[role]!) : visible(role))

const GROUP = 'group:'

/** `given by Ada Admin`, `through the group “Finance” of the company`. */
export function givenWords({ t }: Pick<Texts, 't'>, { source, through, givenBy }: Pick<RoleTime, 'source' | 'through' | 'givenBy'>): string {
  if (source === 'hand') return givenBy?.name ? t('access.given.by', { who: visible(givenBy.name) }) : t('access.given.hand')
  if (through === 'email') return t('access.given.email')
  return through?.startsWith(GROUP) ? t('access.given.group', { group: visible(through.slice(GROUP.length)) }) : t('access.given.settings')
}

/** Why it ended. Null: they have it now. */
export function endWords({ t }: Pick<Texts, 't'>, { end, takenBy }: Pick<RoleTime, 'end' | 'takenBy'>): string | null {
  const who = visible(takenBy?.name ?? takenBy?.id ?? '')
  switch (end) {
    case 'taken': return t('access.times.taken', { who })
    case 'left': return t('access.times.left', { who })
    case 'settings': return t('access.times.settings')
    case 'away': return t('access.times.away')
    case 'closed': return t('access.times.closed')
    case null: return null
  }
}
