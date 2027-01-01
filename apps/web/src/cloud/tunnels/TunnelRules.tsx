/** Whether the people of an organisation may reach their workspaces with SSH, and with keys of their own, for its administrators (CLI-4). Less holds at once, so it is asked first. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TunnelRules as Rules } from '@nexgile/platform-client'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useLoaded } from '../../settings/components/use-loaded'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { CARD } from '../looks'
import type { VisitClient } from '../published/visit'

const problemOf = (error: unknown): SettingsProblem => (reasonOf(error) === 'changed' ? { key: 'cloud.tunnels.rule.changed' } : settingsProblem(error))

export function TunnelRules({ client }: { client: Pick<VisitClient, 'call'> }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const { state, reload, set } = useLoaded(`tunnel-rules:${orgId}`, () => client.call('tunnels.rules', { params: { orgId } }))
  const [asked, setAsked] = useState<Rules | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  const now = state.status === 'ready' ? state.data : null
  const save = async (rules: Rules) => {
    if (!now) return
    setSaid('')
    setProblem(null)
    try {
      set(await client.call('tunnels.saveRules', { params: { orgId }, body: { ...rules, revision: now.revision } }))
      setAsked(null)
      setSaid(t('cloud.tunnels.rule.saved'))
    } catch (error) {
      if (reasonOf(error) !== 'changed') throw error
      setAsked(null)
      setProblem(problemOf(error))
      reload()
    }
  }
  const change = async (to: Partial<Rules>) => {
    if (!now || isBusy) return
    const rules = { ...now.rules, ...to }
    // it cuts off whoever is connected
    if (to.isOn === false || to.ownKeys === false) return setAsked(rules)
    setBusy(true)
    try {
      await save(rules)
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }
  const row = (key: keyof Rules, label: string, hint: string, isOff = false) => (
    <div className="flex items-start gap-3 max-sm:min-h-11">
      <SettingsSwitch
        id={`${id}-${key}`} checked={now?.rules[key] ?? false} disabled={!now || isBusy || isOff} aria-describedby={`${id}-${key}-hint`} onChange={(event) => void change({ [key]: event.target.checked })}
        data-tunnel-rule={key}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={`${id}-${key}`} className="text-label font-medium">{label}</label>
        <p id={`${id}-${key}-hint`} className="text-label-sm text-secondary">{hint}</p>
      </div>
    </div>
  )
  return (
    <section aria-label={t('web.titles.sshAccess')} className={`${CARD} flex flex-col gap-4 p-4`}>
      {row('isOn', t('cloud.tunnels.rule.on'), t('cloud.tunnels.rule.onHint'))}
      {row('ownKeys', t('cloud.tunnels.rule.ownKeys'), t('cloud.tunnels.rule.ownKeysHint'), now?.rules.isOn === false)}
      <ProblemNotice problem={problem} />
      <span role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden">{said}</span>
      {asked && (
        <ConfirmDialog
          name="tunnel-rules" title={t(asked.isOn ? 'cloud.tunnels.rule.ownKeysOffTitle' : 'cloud.tunnels.rule.offTitle')}
          description={<p>{t(asked.isOn ? 'cloud.tunnels.rule.ownKeysOffText' : 'cloud.tunnels.rule.offText')}</p>}
          confirmLabel={t('cloud.tunnels.rule.off')} busyLabel={t('cloud.tunnels.rule.saving')} onClose={() => setAsked(null)} onConfirm={() => save(asked)} describe={problemOf}
        />
      )}
    </section>
  )
}
