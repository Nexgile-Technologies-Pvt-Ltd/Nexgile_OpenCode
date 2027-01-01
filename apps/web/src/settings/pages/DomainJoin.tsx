/**
 * What people with an address at the organisation's verified domains may do. Who comes in without an invitation: nobody, as an
 * organisation starts, or everybody, as an editor or a viewer. And whether they can make an organisation or a personal space
 * of their own. It is under the domains on the single sign-on page, because only a verified domain says that an address
 * belongs to the company.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DomainJoin as DomainRules, DomainJoinRoleName } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsSwitch } from '../components/SettingsSwitch'
import type { SettingsProblem } from '../settings-errors'
import { ssoProblem } from './sso-model'

type Choice = 'invitation' | DomainJoinRoleName

const CHOICE_KEYS: Readonly<Record<Choice, string>> = {
  invitation: 'web.sso.domains.join.invitation',
  viewer: 'web.sso.domains.join.viewer',
  editor: 'web.sso.domains.join.editor',
}

export function DomainJoin({ rules, onChange }: { rules: DomainRules; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const now: Choice = rules.role ?? 'invitation'
  const [choice, setChoice] = useState<Choice>(now)
  const [onlyHere, setOnlyHere] = useState(rules.onlyHere)
  const [known, setKnown] = useState(rules)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  if (rules.role !== known.role || rules.onlyHere !== known.onlyHere) {
    setKnown(rules)
    setChoice(now)
    setOnlyHere(rules.onlyHere)
  }
  const same = choice === now && onlyHere === rules.onlyHere

  const save = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('orgs.domainJoin.set', { params: { orgId: org.orgId }, body: { role: choice === 'invitation' ? null : choice, onlyHere } })
      setSaved(true)
      onChange()
    } catch (error) {
      setProblem(ssoProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4" data-domain-join={now}>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-join`} className="text-label-sm font-medium">{t('web.sso.domains.join.label')}</label>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.sso.domains.join.hint')}</p>
      </div>
      <div className="flex">
        <select
          id={`${id}-join`}
          aria-describedby={`${id}-hint`}
          value={choice}
          disabled={busy}
          onChange={event => {
            setChoice(event.target.value as Choice)
            setSaved(false)
          }}
          className="h-9 min-w-0 rounded-md border border-control bg-background px-2 text-label-sm max-sm:w-full"
        >
          {(Object.keys(CHOICE_KEYS) as Choice[]).map(value => <option key={value} value={value}>{t(CHOICE_KEYS[value])}</option>)}
        </select>
      </div>
      <label className="flex min-w-0 items-start gap-3 text-label-sm" data-domain-only-here={rules.onlyHere}>
        <SettingsSwitch
          checked={onlyHere}
          disabled={busy}
          aria-describedby={`${id}-only-hint`}
          onChange={event => {
            setOnlyHere(event.target.checked)
            setSaved(false)
          }}
        />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="font-medium">{t('web.sso.domains.onlyHere.label')}</span>
          <span id={`${id}-only-hint`} className="text-secondary">{t('web.sso.domains.onlyHere.hint')}</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton disabled={busy || same} onClick={() => void save()} className="min-h-9 max-sm:w-full" data-domain-join-save="">{t('web.sso.domains.join.save')}</PrimaryButton>
        <span role="status" data-press-result="" className="text-label-sm text-secondary">{saved && same ? t('web.sso.domains.join.saved') : ''}</span>
      </div>
      <ProblemNotice problem={problem} />
    </div>
  )
}
