/** How a page calls a role. It stands alone, because pages that have nothing to do with the inbox name roles too. */
import type { TextKey, Texts } from '../i18n/index.ts'

const ROLES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }

/** A role of the Runtime by its name, and one of a package, such as `finance-lead`, read as words. */
export function roleName({ t }: Texts, role: string): string {
  // what somebody wants for themselves alone asks them, and no role (#2104). A stand-in reads this sentence
  if (role.startsWith('person:')) return t('inbox.role.person')
  const id = role.replace(/^role:/, '')
  return t('runs.quoted', { text: Object.hasOwn(ROLES, id) ? t(ROLES[id]!) : id.replaceAll('-', ' ') })
}
