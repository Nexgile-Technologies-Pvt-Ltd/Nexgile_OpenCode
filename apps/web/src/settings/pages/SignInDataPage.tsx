/**
 * `/o/<slug>/settings/sign-in-data`: from where the organisation is reached (CTL-4, docs/cloud/allowed-addresses.md), under whose key its data lies (CTL-9,
 * docs/cloud/customer-keys.md), and in an installation for one organisation whom that goes out to (CTL-10, docs/cloud/single-customer.md), for Owners and Admins.
 * The first two have a switch each. A key that is in use shows whatever its switch says: who has one must always find the way back.
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type AddressList, type CustomerKeyPage, memberAllows } from '@nexgile/platform-client'
import { FeatureDisabledPage } from '../../shell/FlagGate'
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
import { KeyCard } from './customer-key/KeyCard'
import { isMoving } from './customer-key/model'

/** What somebody else changed shows without a reload, and how far a change-over is. */
const REFRESH_MS = 60_000
const MOVING_MS = 3_000

/** Only an installation for one organisation has it. */
const InstallationCard = lazy(() => import('./installation/InstallationCard'))

/** What the page is about, by what stands on it. */
function wordsOf(hasList: boolean, hasKey: boolean, hasInstallation: boolean): string {
  if (!hasInstallation) return !hasKey ? 'web.settings.signInData.description' : hasList ? 'web.settings.signInData.descriptionBoth' : 'web.settings.signInData.descriptionKey'
  if (!hasKey) return hasList ? 'web.settings.signInData.both' : 'web.settings.signInData.installation'
  return hasList ? 'web.settings.signInData.descriptionAll' : 'web.settings.signInData.descriptionKeyInstallation'
}

export default function SignInDataPage() {
  const org = useCurrentOrg()
  const isInstallation = !!useSession().session?.isSingleOrg
  const addresses = useFlagOffByDefault('cloud.ip_list', org.orgId)
  const key = useLoaded<CustomerKeyPage>(`customer-key:${org.orgId}`, () => platform.call('customerKey.get', { params: { orgId: org.orgId } }))
  const shown = key.state.status === 'ready' && (key.state.data.isOffered || key.state.data.key) ? key.state.data : null
  usePeriodicRefresh(key.refresh, shown?.key && (isMoving(shown.key.state) || shown.key.trouble) ? MOVING_MS : REFRESH_MS)
  if (addresses === 'off' && key.state.status === 'ready' && !shown && !isInstallation) return <FeatureDisabledPage flag="cloud.ip_list" />
  if (addresses === 'wait' || key.state.status === 'loading') return <Page words={null}><SettingsLoading /></Page>
  const cards = (
    <>
      {shown && <KeyCard orgId={org.orgId} orgName={org.name} page={shown} mayChange={memberAllows(org, 'org.customer_key.manage')} onPage={key.set} onStale={key.refresh} />}
      {key.state.status === 'error' && <LoadFailed error={key.state.error} onRetry={key.reload} name="customer-key" />}
      {isInstallation && <Suspense fallback={<SettingsLoading />}><InstallationCard orgId={org.orgId} /></Suspense>}
    </>
  )
  const words = wordsOf(addresses === 'on', !!shown, isInstallation)
  if (addresses === 'on') return <WithAddresses orgId={org.orgId} orgName={org.name} words={words}>{cards}</WithAddresses>
  return <Page words={words}><div className="flex min-w-0 max-w-3xl flex-col gap-6">{cards}</div></Page>
}

function Page({ words, children }: { words: string | null; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.signInData.title')}>{words && t(words)}</SettingsPageHeading>
      {children}
    </SettingsColumn>
  )
}

/** The list of addresses on the left. What is there of a key and of an installation stands on the right, and does not wait for the list. */
function WithAddresses({ orgId, orgName, words, children }: { orgId: string; orgName: string; words: string; children: ReactNode }) {
  const { state, reload, refresh, set } = useLoaded<AddressList>(`address-list:${orgId}`, () => platform.call('addressList.get', { params: { orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <Page words={words}>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <><LoadFailed error={state.error} onRetry={reload} name="address-list" />{children}</>}
      {state.status === 'ready' && <Cards orgId={orgId} orgName={orgName} list={state.data} onList={set}>{children}</Cards>}
    </Page>
  )
}

function Cards({ orgId, orgName, list, onList, children }: { orgId: string; orgName: string; list: AddressList; onList(list: AddressList): void; children: ReactNode }) {
  const save = useSaveList(orgId, list, onList)
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <AddressListCard orgId={orgId} list={list} save={save} />
      <div className="flex min-w-0 flex-col gap-6">
        {children}
        <AskCard orgName={orgName} list={list} save={save} />
      </div>
    </div>
  )
}
