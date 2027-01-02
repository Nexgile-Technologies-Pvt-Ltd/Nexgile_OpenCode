/**
 * NXT-1: what the people of the organisation may have done in the connected systems, a section of `/o/<slug>/settings/connections`. Each kind is
 * one switch, all off in a new organisation; owners and admins set them (`knowledge.connect`, audited as `specs.outside_actions.kinds_set`).
 * Whatever is on here, each single entry waits for a person's yes.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SquareArrowOutUpRight } from 'lucide-react'
import type { OutsideActionKind, OutsideActionKinds } from '@nexgile/platform-client'
import { formatDate } from '../format'
import { useCurrentOrg } from '../shell/OrgRoute'
import { useFlagOffByDefault } from '../shell/flags'
import { platform } from '../shell/platform'
import { OUTSIDE_ACTIONS_FLAG } from '../specs/outside-actions/flag'
import { KIND_KEYS } from '../specs/outside-actions/model'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { SettingsSwitch } from './components/SettingsSwitch'
import { settingsProblem, type SettingsProblem } from './settings-errors'

const ABOUT: Readonly<Record<OutsideActionKind, string>> = {
  ticket_create: 'specs.outsideActions.kinds.createAbout',
  ticket_change: 'specs.outsideActions.kinds.changeAbout',
  ticket_comment: 'specs.outsideActions.kinds.commentAbout',
  page_change: 'specs.outsideActions.kinds.pageAbout',
  feedback_answer: 'specs.outsideActions.kinds.answerAbout',
}

export interface OutsideKindsViewProps {
  value: OutsideActionKinds
  /** The one whose switch was pressed and is not answered yet. */
  busy: OutsideActionKind | null
  problem: SettingsProblem | null
  onChange(kind: OutsideActionKind, isAllowed: boolean): void
}
export function OutsideKindsView({ value, busy, problem, onChange }: OutsideKindsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-3" data-outside-kinds={value.kinds.filter((k) => k.isAllowed).length}>
      <p className="text-label-sm leading-relaxed text-secondary">{t('specs.outsideActions.kinds.help')}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
        {value.kinds.map((k) => (
          <li key={k.kind} className="flex min-w-0 items-start gap-3 py-3" data-outside-kind={k.kind}>
            <SettingsSwitch id={`${id}-${k.kind}`} checked={k.isAllowed} disabled={busy !== null || !value.canChange} aria-describedby={`${id}-${k.kind}-about`} onChange={(event) => onChange(k.kind, event.target.checked)} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-label-sm">
              <label htmlFor={`${id}-${k.kind}`} className="cursor-pointer font-medium">{t(KIND_KEYS[k.kind])}</label>
              <p id={`${id}-${k.kind}-about`} className="text-secondary wrap-anywhere">
                {t(ABOUT[k.kind])}
                {k.isAllowed && k.allowedBy && k.allowedAt && <> {t('specs.outsideActions.kinds.allowedBy', { name: k.allowedBy.name || t('specs.outsideActions.somebody'), day: formatDate(k.allowedAt) })}</>}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {!value.canChange && <p className="text-label-sm">{t('specs.outsideActions.kinds.readOnly')}</p>}
      <ProblemNotice problem={problem} />
    </div>
  )
}

export function OutsideActionsPanel() {
  const { orgId } = useCurrentOrg()
  const isOn = useFlagOffByDefault(OUTSIDE_ACTIONS_FLAG, orgId) === 'on'
  return isOn ? <Panel key={orgId} orgId={orgId} /> : null
}

function Panel({ orgId }: { orgId: string }) {
  const { t } = useTranslation()
  const [value, setValue] = useState<OutsideActionKinds | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState<OutsideActionKind | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const load = useCallback(async () => {
    setFailed(null)
    try {
      setValue(await platform.call('specs.outsideActionKinds.get', { params: { orgId } }))
    } catch (error) {
      setFailed(error)
    }
  }, [orgId])
  useEffect(() => void load(), [load])
  // a link of a list leads here (`#outside-actions`), and this comes after the page
  const isThere = value !== null
  useEffect(() => {
    if (isThere && window.location.hash === '#outside-actions') document.getElementById('outside-actions')?.scrollIntoView({ block: 'start' })
  }, [isThere])
  const change = async (kind: OutsideActionKind, isAllowed: boolean) => {
    if (!value || busy) return
    setBusy(kind)
    setProblem(null)
    const kinds = value.kinds.filter((k) => (k.kind === kind ? isAllowed : k.isAllowed)).map((k) => k.kind)
    // a switch that a colleague has pressed meanwhile stays as it is
    const was = value.kinds.filter((k) => k.isAllowed).map((k) => k.kind)
    try {
      setValue(await platform.call('specs.outsideActionKinds.set', { params: { orgId }, body: { kinds, was } }))
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(null)
    }
  }
  return (
    <div id="outside-actions" className="scroll-mt-4">
      <SettingsCard id="outside-actions-title" icon={SquareArrowOutUpRight} title={t('specs.outsideActions.kinds.title')}>
        {value ? <OutsideKindsView value={value} busy={busy} problem={problem} onChange={(kind, isAllowed) => void change(kind, isAllowed)} /> : failed ? <LoadFailed error={failed} onRetry={() => void load()} /> : <SettingsLoading />}
      </SettingsCard>
    </div>
  )
}
