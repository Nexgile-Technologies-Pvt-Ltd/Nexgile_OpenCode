/**
 * AGT-8 (ADR 0017): "The agent may search the web", a section of `/o/<slug>/settings/ai`. Every member reads it
 * (`orgs.specsWebSearch.get`); owners and admins switch it (`orgs.specsWebSearch.set`, `org.update`, audited as
 * `org.specs_web_search_changed`). It is on in a new organisation. While it is off, the Ask the agent chat's
 * search_web and read_web_page answer that web search is turned off here, and the agent says it cannot search.
 *
 * The switch saves at once: it is disabled while its request runs, shows the value the server answered, and puts the
 * switch back with the refusal's words when the request fails.
 */
import { useEffect, useId, useState } from 'react'
import { SettingsSwitch } from './components/SettingsSwitch'
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ProblemNotice } from './components/ProblemNotice'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export function SpecsWebSearchPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [saveProblem, setSaveProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('orgs.specsWebSearch.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setEnabled(answer.enabled) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId, round])

  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setSaved(false)
    setSaveProblem(null)
    try {
      const answer = await platform.call('orgs.specsWebSearch.set', { params: { orgId: org.orgId }, body: { enabled: next } })
      setEnabled(answer.enabled)
      setSaved(true)
    } catch (error) {
      const problem = settingsProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
      setSaveProblem(problem)
    } finally {
      setBusy(false)
    }
  }

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.settings.ai.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (enabled === null) return <p role="status" className="text-label-sm text-foreground/70">{t('web.shell.loading')}</p>
  return <SpecsWebSearchView enabled={enabled} canEdit={canEdit} busy={busy} saved={saved} problem={saveProblem} onChange={next => void change(next)} />
}

export interface SpecsWebSearchViewProps {
  enabled: boolean
  /** Owners and admins (`org.update`): a switch; everyone else: the value in words. */
  canEdit: boolean
  busy: boolean
  /** The last change was stored (its notice says what follows). */
  saved: boolean
  problem: SettingsProblem | null
  onChange(next: boolean): void
}

/** The section once read (tested on its own: `specs-web-search.test.tsx`). */
export function SpecsWebSearchView({ enabled, canEdit, busy, saved, problem, onChange }: SpecsWebSearchViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-4" data-specs-web-search={enabled ? 'on' : 'off'}>
      <p id={`${id}-help`} className="text-label-sm leading-relaxed text-secondary">{t('web.settings.ai.webSearch.help')}</p>
      {canEdit ? (
        <label className="flex cursor-pointer items-center gap-3 border-t border-border pt-4 text-label-sm font-medium">
          <SettingsSwitch
            checked={enabled}
            disabled={busy}
            aria-describedby={`${id}-help`}
            onChange={event => onChange(event.target.checked)}
            data-specs-web-search-switch=""
          />
          {t('web.settings.ai.webSearch.label')}
        </label>
      ) : (
        <p className="text-label-sm" data-specs-web-search-read-only="">
          {enabled ? t('web.settings.ai.webSearch.onReadOnly') : t('web.settings.ai.webSearch.offReadOnly')}
        </p>
      )}
      {saved && <Notice tone="info">{enabled ? t('web.settings.ai.webSearch.savedOn') : t('web.settings.ai.webSearch.savedOff')}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}
