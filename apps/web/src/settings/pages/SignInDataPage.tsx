/**
 * `/o/<slug>/settings/sign-in-data` (CTL-4, docs/cloud/allowed-addresses.md): from where the organisation is reached, for owners and admins. The key
 * under which its data lies stands here too, once there is one of its own (CTL-9), and in an installation for one organisation whom that goes out to (CTL-10).
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AddressList } from '@nexgile/platform-client'
import { useFlagOffByDefault } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { AddressListCard, useSaveList } from './address-list/AddressListCard'
import { AskCard } from './address-list/AskCard'

/** What somebody else changed shows without a reload. */
const REFRESH_MS = 60_000

/** Only an installation for one organisation has it. */
const InstallationCard = lazy(() => import('./installation/InstallationCard'))

export default function SignInDataPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const list = useFlagOffByDefault('cloud.ip_list', org.orgId)
  const hasList = list === 'on'
  const { session } = useSession()
  const installation = session?.isSingleOrg && <Suspense fallback={<SettingsLoading />}><InstallationCard orgId={org.orgId} /></Suspense>
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.signInData.title')}>{t(!installation ? 'web.settings.signInData.description' : hasList ? 'web.settings.signInData.both' : 'web.settings.signInData.installation')}</SettingsPageHeading>
      {list === 'wait' ? <SettingsLoading /> : hasList ? <Lists orgId={org.orgId} orgName={org.name} installation={installation} /> : <div className="grid min-w-0 max-w-3xl">{installation}</div>}
    </SettingsColumn>
  )
}

function Lists({ orgId, orgName, installation }: { orgId: string; orgName: string; installation: ReactNode }) {
  const { state, reload, refresh, set } = useLoaded<AddressList>(`address-list:${orgId}`, () => platform.call('addressList.get', { params: { orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  if (state.status === 'loading') return <SettingsLoading />
  // the other card does not wait for the list, and is there without it
  if (state.status === 'error') return <><LoadFailed error={state.error} onRetry={reload} name="address-list" />{installation}</>
  return <Cards orgId={orgId} orgName={orgName} list={state.data} onList={set} installation={installation} />
}

function Cards({ orgId, orgName, list, onList, installation }: { orgId: string; orgName: string; list: AddressList; onList(list: AddressList): void; installation: ReactNode }) {
  const save = useSaveList(orgId, list, onList)
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <AddressListCard orgId={orgId} list={list} save={save} />
      <div className="grid min-w-0 gap-6">
        <AskCard orgName={orgName} list={list} save={save} />
        {installation}
      </div>
    </div>
  )
}
