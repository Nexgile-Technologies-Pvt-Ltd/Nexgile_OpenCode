/** What other pages say and make as the alerts do, without the words for each kind of alert: those are many. */
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

const ROLES: Readonly<Record<string, TextKey>> = { operator: 'role.operator', administrator: 'role.administrator', approver: 'role.approver', builder: 'role.builder', auditor: 'role.auditor' }
/** Those that every area has, in the order in which a form shows them. */
export const RUNTIME_ROLES = Object.keys(ROLES)
export const roleTitle = ({ t }: Pick<Texts, 't'>, role: string): string => (Object.hasOwn(ROLES, role) ? t(ROLES[role]!) : visible(role))

/** Why a message did not arrive. The Runtime says one word for it. */
const WHY = ['answer', 'redirect', 'timeout', 'connection', 'certificate', 'handshake', 'proxy', 'host_refused', 'no_such_host', 'host_inside', 'host_never', 'no_secret', 'secret', 'no_mail', 'no_people', 'no_address', 'refused'] as const
export function whyWords({ t }: Pick<Texts, 't'>, { code, status }: { code: string | null; status: number | null }): string {
  const known = WHY.find((one) => one === code)
  return known ? t(`alerts.why.${known}`, { status: status === null ? '' : String(status) }) : t('alerts.why.other', { code: visible(code ?? '') })
}

/** `whsec_` and 32 random bytes, as Standard Webhooks have it. */
export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `whsec_${btoa(String.fromCharCode(...bytes))}`
}
