/**
 * EVR-1: the most that a message on a member's phone or computer shows, a section of `/o/<slug>/settings/general` while the switch
 * `cloud.push` is on for the organisation. Every member reads it (`orgs.push.get`); owners and admins change it (`orgs.push.set`, audited
 * as `org.push_shows_changed`). It counts for the messages that are sent from then on. Each choice is saved at once.
 */
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Smartphone } from 'lucide-react'
import type { PushShows } from '@nexgile/platform-client'
import { flagsStore } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { spaceWording } from '../shell/space-wording'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsGuide } from './components/SettingsGuide'
import { SettingsLoading } from './components/SettingsLoading'
import { settingsProblem, type SettingsProblem } from './settings-errors'

const CHOICES: ReadonlyArray<{ shows: PushShows; label: string; hint: string }> = [
  { shows: 'line', label: 'web.settings.general.push.line', hint: 'web.settings.general.push.lineHint' },
  { shows: 'waits', label: 'web.settings.general.push.waits', hint: 'web.settings.general.push.waitsHint' },
]

export interface OrgPushViewProps {
  shows: PushShows
  canEdit: boolean
  busy: boolean
  /** It was saved since the page opened. */
  done: boolean
  problem: SettingsProblem | null
  wording: Record<string, unknown>
  onSave(shows: PushShows): void
}

export function OrgPushView({ shows, canEdit, busy, done, problem, wording, onSave }: OrgPushViewProps) {
  const { t } = useTranslation()
  const id = useId()
  if (!canEdit) return <p className="text-label-sm" data-org-push={shows}>{t(CHOICES.find((one) => one.shows === shows)!.hint, wording)}</p>
  return (
    <div className="flex flex-col gap-3" data-org-push={shows}>
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={busy}>
        <legend className="mb-3 text-label-sm text-secondary">{t('web.settings.general.push.label', wording)}</legend>
        {CHOICES.map((one) => (
          <label key={one.shows} className="flex min-w-0 items-start gap-2.5 text-label-sm">
            <input type="radio" name={`${id}-shows`} value={one.shows} checked={shows === one.shows} aria-describedby={`${id}-${one.shows}`} onChange={() => onSave(one.shows)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t(one.label)}</span>
              <span id={`${id}-${one.shows}`} className="text-secondary">{t(one.hint, wording)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden">
        {done && <><CheckCircle2 aria-hidden="true" className="size-4 text-success" />{t('web.settings.general.push.saved')}</>}
      </p>
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}

export function OrgPushPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
  return flagsStore.isSetOn(orgId, 'cloud.push') ? <Panel canEdit={canEdit} /> : null
}

function Panel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  const [shows, setShows] = useState<PushShows | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const load = useCallback(() => {
    setFailed(null)
    platform.call('orgs.push.get', { params: { orgId } }).then((r) => setShows(r.shows), setFailed)
  }, [orgId])
  useEffect(load, [load])

  const save = async (next: PushShows) => {
    const before = shows
    setBusy(true)
    setDone(false)
    setProblem(null)
    setShows(next)
    try {
      setShows((await platform.call('orgs.push.set', { params: { orgId }, body: { shows: next } })).shows)
      setDone(true)
    } catch (error) {
      setShows(before)
      setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsCard id="settings-general-push" icon={Smartphone} title={t('web.settings.general.push.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} />}
      {failed === null && shows === null && <SettingsLoading />}
      {shows && <OrgPushView shows={shows} canEdit={canEdit} busy={busy} done={done} problem={problem} wording={spaceWording(org)} onSave={(next) => void save(next)} />}
      <p className="text-label-sm"><SettingsGuide guide="phone-voice-languages" section="messages-on-phones" /></p>
    </SettingsCard>
  )
}
