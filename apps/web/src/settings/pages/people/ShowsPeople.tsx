/** Whether Owners and Admins see what single people do (SEE-5): one choice for the whole organisation, the same as below "Who builds" (docs/agents/who-builds.md). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'

export function ShowsPeople({ orgId, isShown, onTurned }: { orgId: string; isShown: boolean; onTurned(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [said, setSaid] = useState<boolean | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const set = async (shown: boolean) => {
    const answer = await platform.call('orgs.people.setShown', { params: { orgId }, body: { shown } })
    setSaid(answer.shown)
    onTurned()
  }
  const turn = () => {
    if (busy) return
    setProblem(null)
    setSaid(null)
    // off deletes the days that were written down, so it asks first
    if (isShown) return setAsking(true)
    setBusy(true)
    set(true).catch((error: unknown) => setProblem(settingsProblem(error))).finally(() => setBusy(false))
  }
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-4 shadow-lift-1" aria-labelledby="people-shown-name">
      <div className="flex min-w-0 items-start gap-3">
        <SettingsSwitch checked={isShown} aria-disabled={busy || undefined} onChange={turn} aria-labelledby="people-shown-name" aria-describedby="people-shown-about" data-people-shown={isShown ? 'on' : 'off'} />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="people-shown-name" className="text-label font-semibold">{t('web.settings.people.shown.name')}</h2>
          <p id="people-shown-about" className="text-label-sm text-secondary">{t('web.settings.people.shown.about')}</p>
        </div>
      </div>
      <p role="status" data-press-result="" className="text-label-sm empty:hidden">{said === null ? '' : t(said ? 'web.settings.people.shown.isOn' : 'web.settings.people.shown.isOff')}</p>
      <ProblemNotice problem={problem} />
      {asking && (
        <ConfirmDialog
          name="people-shown-off" title={t('web.settings.people.shown.offTitle')} description={<p>{t('web.settings.people.shown.offText')}</p>} confirmLabel={t('web.settings.people.shown.offDo')} busyLabel={t('web.settings.people.shown.offBusy')}
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            await set(false)
            setAsking(false)
          }}
        />
      )}
    </section>
  )
}
