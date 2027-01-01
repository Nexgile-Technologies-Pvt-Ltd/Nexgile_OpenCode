/**
 * "What may this person do?" (CTL-3): each right of a person with what gives it, or that they do not have it. On the page of the roles beside who has a role,
 * and in a dialog from the row of a member. Read from the platform, which adds up the same roles when it decides, so the answer is what holds now.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ChevronRight } from 'lucide-react'
import type { MemberRights } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { apart, nameProps } from '../shell/display'
import { statusOf } from '../shell/errors'
import { useSetFlag } from '../shell/flags'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { platform } from '../shell/platform'
import { GROUP_WORDS, MAP_FLAG, rightsOf } from './model'

const REFRESH_MS = 30_000
type Source = MemberRights['rights'][number]['from'][number]

/** What gives a right, each named once: "Editor", "Release lead", "Release lead through the group Shop team". */
export function sourceWords(from: readonly Source[], roleLabel: (role: MemberRights['role']) => string, role: MemberRights['role'], t: TFunction): string[] {
  const words = from.map(one => {
    if (one.via === 'auditor') return t('web.settings.members.rights.auditor.is')
    if (one.via === 'studio_approver') return t('web.settings.members.rights.studio.is')
    if (one.role && one.group) return t('web.roles.person.throughGroup', { role: apart(one.role.name), group: apart(one.group.name) })
    return one.role ? apart(one.role.name) : roleLabel(role)
  })
  return [...new Set(words)]
}

export function PersonRightsView({ orgId, userId, readAgain = 0 }: { orgId: string; userId: string; /** Another number reads again, after a change on the page. */ readAgain?: number }) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded(`member-rights:${orgId}:${userId}`, () => platform.call('orgs.members.rights', { params: { orgId, userId } }))
  const isMapOn = useSetFlag(MAP_FLAG, orgId)
  usePeriodicRefresh(refresh, REFRESH_MS)
  useEffect(() => {
    if (readAgain > 0) refresh()
  }, [readAgain, refresh])
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return statusOf(state.error) === 404 ? <p className="text-label-sm text-secondary" data-person-gone="">{t('web.roles.person.gone')}</p> : <LoadFailed error={state.error} onRetry={reload} name="member-rights" />
  return <RightsView answer={state.data} isMapOn={isMapOn} />
}

export function RightsView({ answer, isMapOn }: { answer: MemberRights; isMapOn: boolean }) {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const locale = i18n.language || 'en'
  const groups = rightsOf(answer, isMapOn)
  const own = answer.roles.map(role => apart(role.name))
  return (
    <div className="flex min-w-0 flex-col gap-3" data-person-rights={answer.userId}>
      <p className="text-label-sm text-secondary wrap-anywhere">{own.length > 0 ? t('web.roles.person.roles', { role: roleLabel(answer.role), roles: formatList(own, { locale }) }) : t('web.roles.person.roleOnly', { role: roleLabel(answer.role) })}</p>
      <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {groups.map(({ group, has, rights }, index) => (
          <details key={group} open={index === 0} className="group/rights min-w-0" data-person-rights-group={group}>
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-label-sm font-medium hover:bg-fill-hover">
              <span className="flex min-w-0 items-center gap-1.5 wrap-anywhere"><ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-tertiary transition-transform group-open/rights:rotate-90 rtl:-scale-x-100 motion-reduce:transition-none" />{t(GROUP_WORDS[group])}</span>
              <span className="shrink-0 text-caption font-normal tabular-nums text-secondary">{t('web.roles.person.some', { has: formatNumber(has, { locale }), all: formatNumber(rights.length, { locale }) })}</span>
            </summary>
            <ul className="flex flex-col gap-1.5 px-3 pb-3">
              {rights.map(({ id, from }) => (
                <li key={id} className="grid grid-cols-2 gap-3 text-label-sm" data-person-right={id} data-has={from.length > 0}>
                  <span className="min-w-0 wrap-anywhere">{t(`web.roles.right.${id}.name`)}</span>
                  <span className={`min-w-0 wrap-anywhere ${from.length > 0 ? 'text-secondary' : 'font-medium text-destructive'}`}>{from.length > 0 ? formatList(sourceWords(from, roleLabel, answer.role, t), { locale }) : t('web.roles.person.no')}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <p className="text-caption text-secondary">{t('web.roles.person.builtInOnly')}</p>
    </div>
  )
}

export function PersonRightsDialog({ orgId, userId, name, onClose }: { orgId: string; userId: string; name: string; onClose(): void }) {
  const { t } = useTranslation()
  const shown = nameProps(name)
  return (
    <SettingsDialog name="person-rights" wide="lg" scrollBody title={<span title={shown.title}>{t('web.roles.person.title', { name: apart(shown.children) })}</span>} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}>
      <PersonRightsView orgId={orgId} userId={userId} />
    </SettingsDialog>
  )
}
