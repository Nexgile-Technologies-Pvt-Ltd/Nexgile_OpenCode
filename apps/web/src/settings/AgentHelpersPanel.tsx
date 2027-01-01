/**
 * LIV-3: "Helpers of the agent", a section of `/o/<slug>/settings/ai`: how many helpers an answer of Ask the agent may have at
 * work at the same time, from none to four. Every member reads it (`orgs.agentHelpers.get`); owners and admins change it
 * (`orgs.agentHelpers.set`, `org.update`, audited as `org.agent_helpers_changed`). It holds from the next answer on.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Users } from 'lucide-react'
import { AGENT_CHAT_HELPER_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

const NUMBERS = Array.from({ length: AGENT_CHAT_HELPER_LIMITS.atOnce + 1 }, (_, n) => n)

export interface AgentHelpersViewProps {
  /** What is stored. */
  saved: number
  canEdit: boolean
  busy: boolean
  /** It was saved since the page opened. */
  done: boolean
  problem: SettingsProblem | null
  onSave(atOnce: number): void
  onChange(): void
}

/** The section once read (tested on its own: `agent-helpers.test.tsx`). */
export function AgentHelpersView({ saved, canEdit, busy, done, problem, onSave, onChange }: AgentHelpersViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState(saved)
  const help = <p id={`${id}-help`} className="text-label-sm leading-relaxed text-secondary">{t('web.settings.ai.helpers.help')}</p>
  if (!canEdit) {
    return (
      <div className="flex flex-col gap-4" data-agent-helpers={saved}>
        {help}
        <p className="text-label-sm">{saved === 0 ? t('web.settings.ai.helpers.readOnlyNone') : t('web.settings.ai.helpers.readOnly', { count: saved })}</p>
      </div>
    )
  }
  const dirty = chosen !== saved
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={event => {
        event.preventDefault()
        if (!busy && dirty) onSave(chosen)
      }}
      data-agent-helpers={saved}
    >
      {help}
      <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-col gap-1.5 sm:flex-1">
          <label htmlFor={`${id}-number`} className="text-label-sm font-medium">{t('web.settings.ai.helpers.label')}</label>
          <select
            id={`${id}-number`}
            value={chosen}
            disabled={busy}
            aria-describedby={`${id}-help`}
            onChange={event => {
              setChosen(Number(event.target.value))
              onChange()
            }}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {NUMBERS.map(n => (
              <option key={n} value={n}>
                {n === 0 ? t('web.settings.ai.helpers.none') : n === AGENT_CHAT_HELPER_LIMITS.atOnceStart ? t('web.settings.ai.helpers.standard', { count: n }) : n}
              </option>
            ))}
          </select>
        </div>
        <PrimaryButton type="submit" className="min-h-9" disabled={busy || !dirty} aria-disabled={busy || !dirty}>{t(busy ? 'web.settings.general.saving' : 'web.settings.ai.helpers.save')}</PrimaryButton>
      </div>
      <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden">
        {done && !dirty && (
          <>
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
            {saved === 0 ? t('web.settings.ai.helpers.savedNone') : t('web.settings.ai.helpers.saved', { count: saved })}
          </>
        )}
      </p>
      {problem && <ProblemNotice problem={problem} />}
    </form>
  )
}

export function AgentHelpersPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [atOnce, setAtOnce] = useState<number | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const load = useCallback(() => {
    setFailed(null)
    platform.call('orgs.agentHelpers.get', { params: { orgId } }).then(answer => setAtOnce(answer.atOnce), setFailed)
  }, [orgId])
  useEffect(load, [load])

  async function save(next: number) {
    setBusy(true)
    setProblem(null)
    try {
      setAtOnce((await platform.call('orgs.agentHelpers.set', { params: { orgId }, body: { atOnce: next } })).atOnce)
      setDone(true)
    } catch (error) {
      const refused = settingsProblem(error)
      if (refused.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
      setProblem(refused)
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsCard icon={Users} id="settings-ai-helpers" title={t('web.settings.ai.helpers.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} />}
      {failed === null && atOnce === null && <SettingsLoading />}
      {atOnce !== null && <AgentHelpersView key={orgId} saved={atOnce} canEdit={canEdit} busy={busy} done={done} problem={problem} onSave={next => void save(next)} onChange={() => { setDone(false); setProblem(null) }} />}
    </SettingsCard>
  )
}
