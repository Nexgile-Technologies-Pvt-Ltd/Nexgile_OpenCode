/**
 * `/o/<slug>/settings/sign-in-data` (CTL-4, docs/cloud/allowed-addresses.md): from where the organisation is reached, for owners and admins. The key
 * under which its data lies stands here too, once there is one of its own (CTL-9).
 */
import { useTranslation } from 'react-i18next'
import type { AddressList } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { AddressListCard, useSaveList } from './address-list/AddressListCard'
import { AskCard } from './address-list/AskCard'

/** What somebody else changed shows without a reload. */
const REFRESH_MS = 60_000

export default function SignInDataPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh, set } = useLoaded<AddressList>(`address-list:${org.orgId}`, () => platform.call('addressList.get', { params: { orgId: org.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.signInData.title')}>{t('web.settings.signInData.description')}</SettingsPageHeading>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="address-list" />}
      {state.status === 'ready' && <Cards orgId={org.orgId} orgName={org.name} list={state.data} onList={set} />}
    </SettingsColumn>
  )
}

function Cards({ orgId, orgName, list, onList }: { orgId: string; orgName: string; list: AddressList; onList(list: AddressList): void }) {
  const save = useSaveList(orgId, list, onList)
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <AddressListCard orgId={orgId} list={list} save={save} />
      <AskCard orgName={orgName} list={list} save={save} />
    </div>
  )
}
