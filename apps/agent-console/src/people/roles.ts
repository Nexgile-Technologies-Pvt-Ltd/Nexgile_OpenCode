/** What a role is called. By itself, so that a page which names one does not need the words about people. */
import type { Texts, TextKey } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }
export const RUNTIME_ROLES = Object.keys(ROLE_NAMES)
export const roleName = ({ t }: Pick<Texts, 't'>, role: string): string => (Object.hasOwn(ROLE_NAMES, role) ? t(ROLE_NAMES[role]!) : visible(role))
