/**
 * `/account/usage` (CTL-1 and CTL-12, docs/cloud/budgets.md): what the person used in money and in time, of which budget, how much is left and when it begins
 * anew; and where it went, by day, kind of work, model, workspace, chat and thread. One space at a time, of those in which `cloud.person_budgets` is on.
 * Of a budget of the organisation a person learns only that it is used up; how much it is reads whoever may see the use of the organisation.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BUDGETS_FLAG } from '../budgets/model'
import { useSpacesWith } from '../shell/flags'
import { navigateShell, useShellSearch } from '../shell/router'
import { useSession, type Membership } from '../shell/session'
import { spaceName } from '../shell/spaces'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { askedOf, usagePath, type Asked } from './usage/model'
import { OwnNow } from './usage/OwnNow'
import { WhereItWent } from './usage/WhereItWent'

const go = (asked: Asked): void => navigateShell(usagePath(asked), { replace: true })

export default function UsageTab() {
  const { session } = useSession()
  const asked = askedOf(useShellSearch())
  const all = (session?.memberships ?? []).filter(m => !m.suspended)
  const { ids, isKnown } = useSpacesWith(BUDGETS_FLAG, all.map(m => m.orgId))
  if (!session) return null
  const spaces = all.filter(m => ids.includes(m.orgId))
  const space = spaces.find(m => m.slug === asked.space) ?? spaces.find(m => m.orgId === session.currentOrgId) ?? spaces[0]
  if (!space) return isKnown ? null : <SettingsLoading />
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-5" data-account-usage="">
      {spaces.length > 1 && <SpaceChoice spaces={spaces} chosen={space} onChoose={slug => go({ ...asked, space: slug })} />}
      <div key={space.orgId} className="grid min-w-0 items-start gap-4 sm:gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" data-account-usage-of={space.slug}>
        <OwnNow space={space} isAlone={spaces.length === 1} onShow={period => go({ ...asked, space: space.slug, period, at: null })} />
        <WhereItWent space={space} period={asked.period} at={asked.at} onChoose={(period, at) => go({ ...asked, period, at })} />
      </div>
    </div>
  )
}

function SpaceChoice({ spaces, chosen, onChoose }: { spaces: readonly Membership[]; chosen: Membership; onChoose(slug: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-wrap items-center gap-2 text-label-sm">
      <label htmlFor={id} className="font-medium">{t('web.account.usage.space')}</label>
      <select id={id} value={chosen.slug} onChange={e => onChoose(e.target.value)} className="h-9 max-w-full min-w-0 rounded-md border border-border bg-background px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-usage-space="">
        {spaces.map(space => <option key={space.orgId} value={space.slug}>{spaceName(space, t)}</option>)}
      </select>
    </div>
  )
}
