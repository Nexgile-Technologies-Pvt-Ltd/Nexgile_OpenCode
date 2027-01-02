/**
 * "What agents may spend", a section of `/o/<slug>/settings/ai` for owners and admins, and of the page of a colleague who was
 * handed the step "Limits and policies" (docs/cloud/organisation-ai.md): what the agents of Specs and Studio, the long recovery
 * runs and the cloud runs may cost in a day, how much of it runs at once and what one person may ask in a day, each with what
 * is used now. An empty line keeps the service's own number, which it shows. Someone else's change meanwhile (409
 * `version_conflict`) keeps what was typed and offers Reload, as the policies do.
 */
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Gauge } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isAgentLimitInUsd, type AgentLimitName, type AgentLimits } from '@nexgile/platform-client'
import { formatDateTime, formatList } from '../format'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { agentLimitProblems, agentLimitsBody, agentLimitsChanged, agentLimitsForm, asTyped, LIMIT_GROUPS, LIMIT_KEYS, limitWords, reloadedAgentLimits, usedOf, type AgentLimitsForm } from './agent-limits-model'
import { aiProblem, type AiProblem } from './ai-settings-org-model'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'
import { meterLevel } from './usage-format'

const BAR = { none: 'bg-accent', ok: 'bg-accent', warning: 'bg-info-mark', reached: 'bg-destructive-mark' } as const

export function AgentLimitsPanel() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [stored, setStored] = useState<AgentLimits | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('ai.agentLimits.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setStored(answer.agentLimits) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId, round])

  return (
    <SettingsCard icon={Gauge} id="settings-ai-limits" title={t('web.settings.ai.limits.title')} subtitle={t('web.settings.ai.limits.subtitle')}>
      {loadProblem ? (
        <div className="flex flex-col gap-2">
          <ProblemNotice problem={loadProblem} inline />
          <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.settings.ai.retry')}</SecondaryButton></div>
        </div>
      ) : stored ? (
        <LimitsForm key={org.orgId} stored={stored} />
      ) : (
        <SettingsLoading />
      )}
    </SettingsCard>
  )
}

function LimitsForm({ stored }: { stored: AgentLimits }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const id = useId()
  // TIM-1: without the switch no request goes on over several answers, so its number would do nothing
  const hasLongRequests = useSetFlag('specs.full_depth', org.orgId)
  const [base, setBase] = useState(stored)
  const [form, setForm] = useState<AgentLimitsForm>(() => agentLimitsForm(stored))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  const problems = agentLimitProblems(form, base, locale)
  const changed = agentLimitsChanged(form, base)
  const wrong = Object.keys(problems).length > 0

  function change(name: AgentLimitName, value: string) {
    setForm(current => ({ ...current, [name]: value }))
    setSaved(false)
    if (problem && !problem.conflict) setProblem(null)
  }

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setSaved(false)
    try {
      await work()
      setProblem(null)
    } catch (error) {
      const found = aiProblem(error)
      if (!found.silent) setProblem(found)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !changed || wrong) return
    void run(async () => {
      const { agentLimits } = await platform.call('ai.agentLimits.put', { params: { orgId: org.orgId }, body: agentLimitsBody(form, base.version) })
      setBase(agentLimits)
      setForm(agentLimitsForm(agentLimits))
      setSaved(true)
    })
  }

  const reload = () => run(async () => {
    const { agentLimits } = await platform.call('ai.agentLimits.get', { params: { orgId: org.orgId } })
    setForm(reloadedAgentLimits(form, base, agentLimits))
    setBase(agentLimits)
  })

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5" aria-labelledby="settings-ai-limits" data-agent-limits="">
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-agent-limits-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div><SecondaryButton onClick={() => void reload()} disabled={busy}>{t('web.settings.ai.reload')}</SecondaryButton></div>
        </div>
      )}
      {base.withoutPrice.length > 0 && (
        <Notice tone="info">
          <span data-agent-limits-no-price="">{t('web.settings.ai.limits.withoutPrice', { count: base.withoutPrice.length, models: formatList(base.withoutPrice, { locale }) })}</span>
        </Notice>
      )}
      {base.today.runsHeld > 0 && <Notice tone="info">{t('web.settings.ai.limits.runsHeld', { count: base.today.runsHeld })}</Notice>}

      {LIMIT_GROUPS.map(group => (
        <fieldset key={group.titleKey} className="flex min-w-0 flex-col rounded-lg border border-border bg-sunken px-4">
          <legend className="sr-only">{t(group.titleKey)}</legend>
          <p aria-hidden="true" className="border-b border-border py-3 text-label-sm font-semibold">{t(group.titleKey)}</p>
          <div className="divide-y divide-border">
            {group.names.filter(name => name !== 'requestUsd' || hasLongRequests).map(name => (
              <LimitRow
                key={name}
                id={`${id}-${name}`}
                name={name}
                limits={base}
                locale={locale}
                value={form[name]}
                problem={problems[name] ? t(problems[name].key, problems[name].values) : null}
                busy={busy}
                onChange={value => change(name, value)}
              />
            ))}
          </div>
        </fieldset>
      ))}

      {problem && !problem.conflict && <ProblemNotice problem={problem} />}
      {saved && <Notice tone="info">{t('web.settings.ai.limits.saved')}</Notice>}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <PrimaryButton type="submit" disabled={busy || !changed || wrong} aria-disabled={busy || !changed || wrong} data-agent-limits-save="">
          {t(busy ? 'web.settings.ai.saving' : 'web.settings.ai.limits.save')}
        </PrimaryButton>
        <span className="min-w-0 flex-1 basis-60 text-label-sm text-secondary">{t('web.settings.ai.limits.day', { time: formatDateTime(base.today.resetsAt, { locale }) })}</span>
      </div>
    </form>
  )
}

/** One number: what it is, how much of it is used now, and the line to change it. */
function LimitRow({ id, name, limits, locale, value, problem, busy, onChange }: {
  id: string
  name: AgentLimitName
  limits: AgentLimits
  locale: string
  value: string
  problem: string | null
  busy: boolean
  onChange(value: string): void
}) {
  const { t } = useTranslation()
  const words = LIMIT_KEYS[name]
  const used = usedOf(limits, name)
  const usd = isAgentLimitInUsd(name)
  const standard = limitWords(name, limits.defaults[name], locale)
  return (
    <div className="grid gap-x-6 gap-y-3 py-4 @2xl:grid-cols-[minmax(0,1fr)_11rem_10rem]" data-agent-limit={name}>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="text-label-sm font-medium">{t(words.label)}</label>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(words.hint)}</p>
      </div>
      <div className={`flex min-w-0 flex-col gap-1.5 text-label-sm ${used ? '' : '@max-2xl:hidden'}`}>
        {used && (
          <>
            <span className="tabular-nums" data-agent-limit-used="">
              {t(usd ? 'web.settings.ai.limits.usedToday' : 'web.settings.ai.limits.usedNow', { used: limitWords(name, used.used, locale), limit: limitWords(name, used.limit, locale) })}
            </span>
            <span aria-hidden="true" className="h-1.5 w-full rounded-full bg-fill-selected">
              <span className={`block h-1.5 rounded-full ${BAR[meterLevel(used.percent)]}`} style={{ width: `${used.percent}%` }} />
            </span>
          </>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex">
          {usd && <span aria-hidden="true" className="flex items-center rounded-l-md border border-r-0 border-border bg-background px-2.5 text-label-sm text-secondary">{t('web.settings.ai.limits.usd')}</span>}
          <input
            id={id}
            value={value}
            placeholder={asTyped(limits.defaults[name])}
            inputMode={usd ? 'decimal' : 'numeric'}
            autoComplete="off"
            disabled={busy}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-hint ${id}-standard${problem ? ` ${id}-problem` : ''}`}
            onChange={event => onChange(event.target.value)}
            className={`h-9 w-full min-w-0 rounded-md border bg-background px-3 text-label-sm tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${usd ? 'rounded-l-none' : ''} ${problem ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          />
        </div>
        {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
        <p id={`${id}-standard`} className="text-label-sm text-secondary">{t('web.settings.ai.limits.standard', { standard })}</p>
      </div>
    </div>
  )
}
