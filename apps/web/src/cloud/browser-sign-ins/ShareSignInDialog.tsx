/**
 * "For the whole organisation" (SHW-9, docs/cloud/browser-sign-ins.md): the browser of the workspace brought its sign-in to the platform as an offer. Here an
 * Owner or Admin sees for which environment it is, says for how long, and whether it signs in again by itself with a test account. It holds for nobody before.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BROWSER_SIGN_INS_LIMITS, type BrowserSignInOffer, type PlatformClient, type ShareBrowserSignInBody } from '@nexgile/platform-client'
import { formatList, formatRelative } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { reasonOf } from '../../shell/errors'
import { shortName } from '../../shell/display'
import { isGone, shownAddress, signInProblem } from './model'
import { useDrawnEachMinute } from '../../shell/use-now'

type Days = ShareBrowserSignInBody['days']
const DAYS: ReadonlyArray<{ days: Days; key: string }> = [
  { days: 1, key: 'cloud.browser.forAll.day1' },
  { days: 7, key: 'cloud.browser.forAll.day7' },
  { days: 30, key: 'cloud.browser.forAll.day30' },
]
const RADIO = 'flex min-h-9 cursor-pointer items-center gap-2 max-sm:min-h-11'

export interface ShareSignInDialogProps { client: PlatformClient; orgId: string; orgName: string; offerId: string; onClose(isShared: boolean): void }

export default function ShareSignInDialog({ client, orgId, orgName, offerId, onClose }: ShareSignInDialogProps) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded<{ offer: BrowserSignInOffer }>(`browser-sign-in-offer:${offerId}`, () => client.call('browserSignIns.offer', { params: { orgId, offerId } }))
  if (state.status === 'ready') return <Question client={client} orgId={orgId} orgName={orgName} offer={state.data.offer} onChanged={refresh} onGone={reload} onClose={onClose} />
  const isOver = state.status === 'error' && isGone(state.error)
  return (
    <SettingsDialog
      name="share-sign-in"
      title={t('cloud.browser.signInForAll')}
      onClose={() => onClose(false)}
      actions={<SecondaryButton onClick={() => onClose(false)}>{t(isOver ? 'common.close' : 'cloud.common.cancel')}</SecondaryButton>}
    >
      {state.status === 'loading' ? <SettingsLoading /> : isOver ? <Notice tone="info">{t('cloud.browser.forAll.over', { minutes: BROWSER_SIGN_INS_LIMITS.offerMinutes })}</Notice> : <LoadFailed error={state.error} onRetry={reload} />}
    </SettingsDialog>
  )
}

function Question({ client, orgId, orgName, offer, onChanged, onGone, onClose }: Omit<ShareSignInDialogProps, 'offerId'> & { offer: BrowserSignInOffer; onChanged(): void; onGone(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [days, setDays] = useState<Days>(7)
  const [account, setAccount] = useState<string | null>(offer.accounts.find((one) => one.usual)?.name ?? null)
  const { environment, replaces } = offer
  const address = shownAddress(offer.address)
  return (
    <ConfirmDialog
      name="share-sign-in"
      title={t('cloud.browser.forAll.title', { environment })}
      description={<p>{t('cloud.browser.forAll.text', { environment, address, org: orgName })}</p>}
      confirmLabel={t('cloud.browser.forAll.share')}
      busyLabel={t('cloud.browser.forAll.sharing')}
      describe={signInProblem}
      onClose={() => onClose(false)}
      onConfirm={async () => {
        try {
          await client.call('browserSignIns.share', { params: { orgId }, body: { offerId: offer.id, days, account, replaces: replaces?.version ?? null } })
        } catch (error) {
          // Somebody else was first: the dialog says whose it would take the place of, and what was chosen here stays
          if (reasonOf(error) === 'changed_meanwhile') onChanged()
          if (isGone(error)) onGone()
          throw error
        }
        onClose(true)
      }}
    >
      {replaces && <Notice tone="info">{t('cloud.browser.forAll.replaces', { name: shortName(replaces.by?.name || t('cloud.browser.forAll.somebody'), 60), when: formatRelative(replaces.at, undefined, { locale }) })}</Notice>}
      <fieldset className="flex min-w-0 flex-col text-label-sm">
        <legend className="pb-1 font-medium">{t('cloud.browser.forAll.howLong')}</legend>
        {DAYS.map((one) => (
          <label key={one.days} className={RADIO}>
            <input type="radio" name={`${id}-days`} checked={days === one.days} onChange={() => setDays(one.days)} className="size-4 shrink-0" data-sign-in-days={one.days} />
            {t(one.key)}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex min-w-0 flex-col text-label-sm" aria-describedby={`${id}-again`}>
        <legend className="pb-1 font-medium">{t('cloud.browser.forAll.whenEnded')}</legend>
        {offer.accounts.map(({ name }) => (
          <label key={name} className={RADIO}>
            <input type="radio" name={`${id}-account`} checked={account === name} onChange={() => setAccount(name)} className="size-4 shrink-0" data-sign-in-account={name} />
            <span className="min-w-0 wrap-anywhere">{t('cloud.browser.forAll.again', { account: name })}</span>
          </label>
        ))}
        <label className={RADIO}>
          <input type="radio" name={`${id}-account`} checked={account === null} onChange={() => setAccount(null)} className="size-4 shrink-0" data-sign-in-account="" />
          {t('cloud.browser.forAll.byHand')}
        </label>
        <p id={`${id}-again`} className="text-secondary">{t(offer.accounts.length > 0 ? 'cloud.browser.forAll.againHint' : 'cloud.browser.forAll.noAccounts', { environment })}</p>
      </fieldset>
      <p className="text-label-sm text-secondary wrap-anywhere">{t('cloud.browser.forAll.sites', { sites: formatList(offer.sites, { locale }) })}</p>
    </ConfirmDialog>
  )
}
