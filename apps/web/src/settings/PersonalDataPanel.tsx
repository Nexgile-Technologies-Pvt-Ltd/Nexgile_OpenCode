/**
 * DSI-6: "Personal data", a section of `/o/<slug>/settings/knowledge`: what the organisation does with each kind of
 * personal data that is found in a file, a note, a comment or a question to the agent. Every member reads it
 * (`orgs.personalData.get`); owners and admins change it (`orgs.personalData.set`, `org.update`, audited by kind as
 * `org.personal_data_policy_changed`).
 *
 * The rules are changed together and stored with **Save**, so that a slip of the mouse changes nothing. While the
 * operator's switch is off (`checking: false`) the section says that nothing is looked for.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_DATA_KINDS, PERSONAL_DATA_RULES, type PersonalDataPolicy, type PersonalDataRule, type PersonalDataSettings } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { KIND_KEYS } from '../specs/personal-data/model'
import { forgetPersonalDataPolicy } from '../specs/personal-data/PersonalDataHint'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'
import { mergeSettings, settingsNow } from './merge-settings'
import { settingsProblem, type SettingsProblem } from './settings-errors'

const RULE_KEYS: Readonly<Record<PersonalDataRule, string>> = {
  ask: 'specs.personalData.policy.rules.ask',
  mask: 'specs.personalData.policy.rules.mask',
  refuse: 'specs.personalData.policy.rules.refuse',
  allow: 'specs.personalData.policy.rules.allow',
}

export function PersonalDataPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [settings, setSettings] = useState<PersonalDataSettings | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [saveProblem, setSaveProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // somebody else saved meanwhile: their rules with this person's changes, to look at and save again
  const [merged, setMerged] = useState<PersonalDataPolicy | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('orgs.personalData.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setSettings(answer) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId, round])

  async function save(policy: PersonalDataPolicy) {
    if (busy || !settings) return
    setBusy(true)
    setSaved(false)
    setMerged(null)
    setSaveProblem(null)
    try {
      setSettings(await platform.call('orgs.personalData.set', { params: { orgId: org.orgId }, body: { policy, expected: settings.policy } }))
      forgetPersonalDataPolicy(org.orgId)
      setSaved(true)
    } catch (error) {
      const now = settingsNow<PersonalDataPolicy>(error)
      if (now) {
        setMerged(mergeSettings(policy, settings.policy, now))
        setSettings({ ...settings, policy: now })
        forgetPersonalDataPolicy(org.orgId)
        return
      }
      const problem = settingsProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'knowledge')
      setSaveProblem(problem)
    } finally {
      setBusy(false)
    }
  }

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('specs.personalData.policy.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (!settings) return <SettingsLoading />
  return <PersonalDataPolicyView settings={settings} canEdit={canEdit} busy={busy} saved={saved} merged={merged} problem={saveProblem} onSave={(policy) => void save(policy)} onChange={() => setSaved(false)} />
}

export interface PersonalDataPolicyViewProps {
  settings: PersonalDataSettings
  /** Owners and admins (`org.update`): a choice for each kind; everyone else: the rule in words. */
  canEdit: boolean
  busy: boolean
  saved: boolean
  /** The rules somebody else saved meanwhile, with this person's changes: the choices start from them again. */
  merged?: PersonalDataPolicy | null
  problem: SettingsProblem | null
  onSave(policy: PersonalDataPolicy): void
  /** A rule was changed and is not stored yet. */
  onChange?(): void
}

/** The section once read (tested on its own: `personal-data-policy.test.tsx`). */
export function PersonalDataPolicyView({ settings, canEdit, busy, saved, merged = null, problem, onSave, onChange }: PersonalDataPolicyViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [draft, setDraft] = useState(merged ?? settings.policy)
  useEffect(() => { if (merged) setDraft(merged) }, [merged])
  const changed = PERSONAL_DATA_KINDS.some((kind) => draft[kind] !== settings.policy[kind])
  return (
    <form
      className="flex flex-col gap-4"
      aria-describedby={`${id}-help`}
      onSubmit={(event) => {
        event.preventDefault()
        if (changed && !busy) onSave(draft)
      }}
      data-personal-data-policy=""
    >
      <div id={`${id}-help`} className="flex flex-col gap-2 text-label-sm leading-relaxed text-secondary">
        <p>{t('specs.personalData.policy.help')}</p>
        <p>{t('specs.personalData.policy.sources')}</p>
      </div>
      {!settings.checking && <Notice tone="info">{t('specs.personalData.policy.off')}</Notice>}
      <ul className="flex flex-col divide-y divide-border border-y border-border">
        {PERSONAL_DATA_KINDS.map((kind) => (
          <li key={kind} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-label-sm" data-personal-data-rule={kind}>
            {canEdit ? (
              <>
                <label htmlFor={`${id}-${kind}`} className="min-w-0 font-medium">{t(KIND_KEYS[kind].name)}</label>
                <select
                  id={`${id}-${kind}`}
                  className="h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                  value={draft[kind]}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft((d) => ({ ...d, [kind]: event.target.value as PersonalDataRule }))
                    onChange?.()
                  }}
                >
                  {PERSONAL_DATA_RULES.map((rule) => <option key={rule} value={rule}>{t(RULE_KEYS[rule])}</option>)}
                </select>
              </>
            ) : (
              <>
                <span className="font-medium">{t(KIND_KEYS[kind].name)}</span>
                <span data-personal-data-rule-read-only="">{t(RULE_KEYS[settings.policy[kind]])}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <PrimaryButton type="submit" disabled={busy || !changed} data-personal-data-policy-save="">{t(busy ? 'specs.personalData.policy.saving' : 'specs.personalData.policy.save')}</PrimaryButton>
        </div>
      ) : (
        <p className="text-label-sm text-secondary">{t('specs.personalData.policy.readOnly')}</p>
      )}
      {saved && !changed && <Notice tone="info">{t('specs.personalData.policy.saved')}</Notice>}
      {merged && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </form>
  )
}
