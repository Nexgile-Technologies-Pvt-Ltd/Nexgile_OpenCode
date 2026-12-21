/**
 * ACC-5: "Nexgile's model" on Settings > AI (`docs/adr/0018-hosted-default-model.md`, docs/cloud/organisation-ai.md).
 * Shown only while the platform offers its own model to the organisation (`offered`: a key is configured and the
 * rollout flag is on for it); otherwise the page is as before. Every member reads whether it is in use; owners turn it
 * on or off (`PUT …/ai-hosted-model`, which the server allows to owners only). The page reads it again after the
 * policy's default connection changed, since a default connection always comes first.
 */
import { useEffect, useId, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { SettingsCard } from './components/SettingsCard'
import { SettingsSwitch } from './components/SettingsSwitch'
import { useTranslation } from 'react-i18next'
import type { AiHostedModel } from '@nexgile/platform-client'
import { formatMoney } from '../format'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ProblemNotice } from './components/ProblemNotice'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export type HostedModelStatus = 'inUse' | 'notInUse' | 'notAllowed' | 'off'

/** What the panel says about the model now. */
export function hostedModelStatus(model: Pick<AiHostedModel, 'enabled' | 'inUse' | 'modelsAllowed'>): HostedModelStatus {
  if (!model.enabled) return 'off'
  if (model.inUse) return 'inUse'
  return model.modelsAllowed ? 'notInUse' : 'notAllowed'
}

/** US dollars as the panel shows them: two decimals, the locale's digits (the app's own `formatMoney`). */
export function formatUsd(amount: number, locale: string): string {
  return formatMoney(Math.round(amount * 100), 'USD', { locale })
}

const STATUS_KEYS: Record<HostedModelStatus, string> = {
  inUse: 'web.settings.ai.hostedInUse',
  notInUse: 'web.settings.ai.hostedNotInUse',
  notAllowed: 'web.settings.ai.hostedNotAllowed',
  off: 'web.settings.ai.hostedOff',
}

export interface HostedModelViewProps {
  model: AiHostedModel
  busy: boolean
  notice: string | null
  problem: SettingsProblem | null
  onToggle(enabled: boolean): void
}

/** The section, for a model that is offered. */
export function HostedModelView({ model, busy, notice, problem, onToggle }: HostedModelViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const status = hostedModelStatus(model)
  const models = model.models.join(', ')
  return (
    <SettingsCard icon={Sparkles} id="settings-ai-hosted" title={t('web.settings.ai.hostedTitle')}>
      <p id={`${id}-help`} className="text-label-sm leading-relaxed text-secondary">
        {t('web.settings.ai.hostedHelp', { cost: formatUsd(model.dailyCostUsd, i18n.language || 'en') })}
      </p>
      <p className="w-fit max-w-full break-words rounded-md bg-sunken px-3 py-2 text-label-sm font-medium" data-ai-hosted-state={status} role="status">
        {t(STATUS_KEYS[status], { models })}
      </p>
      {model.canChange ? (
        <label className="flex cursor-pointer items-center gap-3 text-label-sm font-medium">
          <SettingsSwitch
            checked={model.enabled}
            disabled={busy}
            aria-describedby={`${id}-help`}
            onChange={event => onToggle(event.target.checked)}
            data-ai-hosted-toggle=""
          />
          {t('web.settings.ai.hostedSwitch')}
        </label>
      ) : (
        <p className="text-label-sm text-foreground/70" data-ai-hosted-read-only="">{t('web.settings.ai.hostedOwnersOnly')}</p>
      )}
      {busy && <p role="status" className="text-label-sm text-foreground/70">{t('web.settings.ai.hostedSaving')}</p>}
      {notice && <Notice tone="info">{notice}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </SettingsCard>
  )
}

/** Reads the model (again when `reads` changes) and shows the section while it is offered. */
export function HostedModelPanel({ reads }: { reads: number }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [model, setModel] = useState<AiHostedModel | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('ai.hostedModel.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setModel(answer.hostedModel) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId, reads, round])

  async function toggle(enabled: boolean) {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setProblem(null)
    try {
      const answer = await platform.call('ai.hostedModel.put', { params: { orgId: org.orgId }, body: { enabled } })
      setModel(answer.hostedModel)
      setNotice(t(answer.hostedModel.enabled ? 'web.settings.ai.hostedTurnedOn' : 'web.settings.ai.hostedTurnedOff'))
    } catch (error) {
      const worded = settingsProblem(error)
      if (worded.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
      setProblem(worded)
      // what the server holds now (another owner may have changed it, or it is no longer offered)
      setRound(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  // Nothing is shown while the model is not offered. A read that fails before the first answer shows nothing either
  // (most organisations are never offered it, and the rest of the page works without it); a later read that fails
  // keeps what was read, says so and offers to try again.
  if (!model?.offered) return null
  return (
    <>
      <HostedModelView model={model} busy={busy} notice={notice} problem={problem} onToggle={enabled => void toggle(enabled)} />
      {loadProblem && (
        <div className="flex flex-col gap-2" data-ai-hosted-load-problem="">
          <ProblemNotice problem={loadProblem} inline />
          <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.settings.ai.retry')}</SecondaryButton></div>
        </div>
      )}
    </>
  )
}
