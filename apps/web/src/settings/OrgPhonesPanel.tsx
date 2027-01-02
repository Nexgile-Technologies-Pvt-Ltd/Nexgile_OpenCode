/**
 * MCH-8: phones for the apps that workspaces build, a section of `/o/<slug>/settings/workspaces` while the switch `cloud.phone_emulator` is on for the
 * organisation (docs/cloud/phone-apps.md). Every member reads whether the licence of Google's Android tools is accepted (`orgs.phones.get`); an owner or admin
 * accepts it once, with the text one press away, and can take that back (`orgs.phones.setLicence`, audited). It also says where phones run at all.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Smartphone } from 'lucide-react'
import { ANDROID_LICENCE, type OrgPhones } from '@nexgile/platform-client'
import { formatDate, formatDay, formatList } from '../format'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { ANDROID_PRESET, changedList, missingHosts } from './pages/network-model'
import { reasonOf } from '../shell/errors'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsGuide } from './components/SettingsGuide'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export interface OrgPhonesViewProps {
  stored: OrgPhones
  canEdit: boolean
  busy: boolean
  /** What was saved last, since the page opened. */
  saved: 'accepted' | 'withdrawn' | 'hosts' | null
  problem: SettingsProblem | null
  /** Of Google's hosts for the tools and for builds, those that workspaces may not reach yet. */
  closed: readonly string[]
  onSet(isAccepted: boolean): void
  onAllow(): void
}

const SAVED = {
  accepted: 'web.settings.workspaces.phones.savedAccepted',
  withdrawn: 'web.settings.workspaces.phones.savedWithdrawn',
  hosts: 'web.settings.workspaces.phones.savedHosts',
} as const

export function OrgPhonesView({ stored: { accepted }, canEdit, busy, saved, problem, closed, onSet, onAllow }: OrgPhonesViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [hasRead, setHasRead] = useState(false)
  return (
    <div className="flex flex-col gap-4" data-org-phones={accepted ? 'accepted' : 'not-accepted'}>
      <p className="text-label-sm leading-relaxed text-secondary">{t('web.settings.workspaces.phones.help')} <SettingsGuide guide="workspace-machines" section="phone-apps" /></p>
      <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm leading-relaxed text-secondary">
        <li>{t('web.settings.workspaces.phones.whereAndroid')}</li>
        <li>{t('web.settings.workspaces.phones.whereIphone')}</li>
      </ul>
      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <h3 className="text-label-sm font-medium">{t('web.settings.workspaces.phones.licence')}</h3>
        <p className="text-label-sm leading-relaxed text-secondary">
          {t('web.settings.workspaces.phones.licenceHelp')}{' '}
          <a href={ANDROID_LICENCE.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent underline underline-offset-2">
            {t('web.settings.workspaces.phones.licenceText', { date: formatDay(ANDROID_LICENCE.date, { locale }) })}
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
          </a>
        </p>
        {accepted ? (
          <p className="text-label-sm wrap-anywhere" data-org-phones-accepted="">
            {t(accepted.by === null ? 'web.settings.workspaces.phones.acceptedByNobody' : 'web.settings.workspaces.phones.accepted', { name: accepted.by, date: formatDate(accepted.at, { locale }) })}
          </p>
        ) : !canEdit ? (
          <p className="text-label-sm" data-org-phones-read-only="">{t('web.settings.workspaces.phones.notAccepted')}</p>
        ) : null}
        {canEdit && !accepted && (
          <form
            className="flex flex-col items-start gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy && hasRead) onSet(true)
            }}
          >
            <label className="flex cursor-pointer items-start gap-2 text-label-sm">
              <input type="checkbox" checked={hasRead} disabled={busy} onChange={(event) => setHasRead(event.target.checked)} aria-describedby={`${id}-later`} className="mt-0.5 size-4 shrink-0 accent-accent" data-org-phones-read="" />
              {t('web.settings.workspaces.phones.confirm')}
            </label>
            <p id={`${id}-later`} className="text-label-sm text-secondary">{t('web.settings.workspaces.phones.afterwards')}</p>
            <PrimaryButton type="submit" disabled={busy || !hasRead} data-org-phones-accept="">{t(busy ? 'web.settings.ai.saving' : 'web.settings.workspaces.phones.accept')}</PrimaryButton>
          </form>
        )}
        {canEdit && accepted && (
          <div>
            <SecondaryButton disabled={busy} onClick={() => onSet(false)} data-org-phones-withdraw="">{t(busy ? 'web.settings.ai.saving' : 'web.settings.workspaces.phones.withdraw')}</SecondaryButton>
          </div>
        )}
      </div>
      {accepted && closed.length > 0 && (
        <Notice tone="info">
          <div className="flex flex-col items-start gap-3" data-org-phones-closed="">
            <p>{t('web.settings.workspaces.phones.closed', { hosts: formatList(closed, { locale }) })}</p>
            {canEdit
              ? <SecondaryButton disabled={busy} onClick={onAllow} data-org-phones-allow="">{t(busy ? 'web.settings.ai.saving' : 'web.settings.workspaces.phones.allow')}</SecondaryButton>
              : <p>{t('web.settings.network.readOnly')}</p>}
          </div>
        </Notice>
      )}
      {saved && !(saved === 'accepted' && closed.length > 0) && <Notice tone="info">{t(SAVED[saved])}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}

export function OrgPhonesPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return useSetFlag('cloud.phone_emulator', orgId) ? <Panel key={orgId} orgId={orgId} canEdit={canEdit} /> : null
}

function Panel({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const [stored, setStored] = useState<OrgPhones | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<OrgPhonesViewProps['saved']>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  /** The hosts that the organisation allows; null while they are not known: then nothing is said of them. */
  const [allowed, setAllowed] = useState<string[] | null>(null)
  const load = useCallback(() => {
    setFailed(null)
    platform.call('orgs.phones.get', { params: { orgId } }).then(setStored, setFailed)
    platform.call('orgs.egress.get', { params: { orgId } }).then((answer) => setAllowed(answer.allowedHosts), () => setAllowed(null))
  }, [orgId])
  useEffect(load, [load])

  const set = async (isAccepted: boolean) => {
    if (busy) return
    setBusy(true)
    setSaved(null)
    setProblem(null)
    try {
      setStored(await platform.call('orgs.phones.setLicence', { params: { orgId }, body: { isAccepted, licence: ANDROID_LICENCE.date } }))
      setSaved(isAccepted ? 'accepted' : 'withdrawn')
    } catch (error) {
      if (reasonOf(error) === 'licence_changed') setProblem({ key: 'web.settings.workspaces.phones.licenceChanged' })
      else {
        const found = settingsProblem(error)
        if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'workspaces')
        setProblem(found)
      }
    } finally {
      setBusy(false)
    }
  }

  const closed = allowed ? missingHosts(ANDROID_PRESET, allowed) : []
  const allow = async () => {
    if (busy || !allowed) return
    setBusy(true)
    setSaved(null)
    setProblem(null)
    try {
      setAllowed((await platform.call('orgs.egress.set', { params: { orgId }, body: { allowedHosts: [...allowed, ...closed], expectedHosts: allowed } })).allowedHosts)
      setSaved('hosts')
    } catch (error) {
      const theirs = changedList(error)
      if (theirs) setAllowed(theirs)
      setProblem(theirs ? { key: 'web.settings.workspaces.phones.listChanged' } : settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard id="settings-workspaces-phones" icon={Smartphone} title={t('web.settings.workspaces.phones.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} name="phones" />}
      {failed === null && !stored && <SettingsLoading />}
      {stored && failed === null && <OrgPhonesView key={stored.accepted ? 'accepted' : 'open'} stored={stored} canEdit={canEdit} busy={busy} saved={saved} problem={problem} closed={closed} onSet={(isAccepted) => void set(isAccepted)} onAllow={() => void allow()} />}
    </SettingsCard>
  )
}
