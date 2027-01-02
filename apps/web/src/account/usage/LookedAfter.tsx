/** The groups whose budgets the person looks after (CTL-2), and the requests that they may answer. Nothing for whoever has neither. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { UsersRound } from 'lucide-react'
import type { GroupsLookedAfter } from '@nexgile/platform-client'
import { GroupTable } from '../../budgets/GroupsCard'
import { RequestsCard } from '../../budgets/RequestsCard'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useLoaded } from '../../settings/components/use-loaded'
import { useBeside } from '../../settings/components/use-beside'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'

const REFRESH_MS = 30_000

export function LookedAfter({ orgId, onOpened }: { orgId: string; /** How many wait for an answer when the page opens. */ onOpened(waiting: number): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, refresh } = useLoaded<GroupsLookedAfter>(`looked-after:${orgId}`, () => platform.call('budgets.lookedAfter', { params: { orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  useBeside(`budgets:${orgId}`, refresh)
  const budgets = state.status === 'ready' ? state.data.budgets : []
  return (
    <>
      <RequestsCard orgId={orgId} whenSome={budgets.length === 0} onOpened={onOpened} />
      {budgets.length > 0 && (
        <SettingsCard id={`${id}-groups`} icon={UsersRound} title={t('web.budgets.lookedAfter.title')} subtitle={t('web.budgets.lookedAfter.subtitle')}>
          <div className="text-label-sm" data-looked-after={budgets.length}><GroupTable budgets={budgets} labelledBy={`${id}-groups`} onChange={null} onRemove={null} /></div>
        </SettingsCard>
      )}
    </>
  )
}
