/**
 * **Last day** of a membership (SGN-10): for somebody who works here for a while. With that day over (UTC) they leave by themselves,
 * as if somebody had removed them; two weeks and a day before it whoever set it is asked.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MEMBERSHIP_DAYS_MAX, type Member } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { lastDayFault, membershipDays, membersProblem, type MembersProblem } from './members-model'

const FAULT_KEYS = {
  required: 'web.settings.members.lastDay.required',
  over: 'web.settings.members.lastDay.over',
  tooLate: 'web.settings.members.lastDay.tooLate',
} as const

export function LastDayDialog({ orgId, member, name, onClose, onSaved }: { orgId: string; member: Member; name: string; onClose(): void; onSaved(member: Member): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [now] = useState(serverNow)
  const { min, max } = membershipDays(now)
  const [day, setDay] = useState(member.endsOn ?? '')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const fault = lastDayFault(day, now)
  const error = fault && (touched || day !== '') ? t(FAULT_KEYS[fault], { count: MEMBERSHIP_DAYS_MAX }) : null

  async function save(endsOn: string | null) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      onSaved(await platform.call('orgs.members.update', { params: { orgId, userId: member.userId }, body: { endsOn } }))
    } catch (failure) {
      setProblem(membersProblem(failure))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="member-last-day"
      title={t('web.settings.members.lastDay.title', { name })}
      description={<p>{t('web.settings.members.lastDay.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) document.getElementById(`${id}-day`)?.focus()
        else void save(day)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          {member.endsOn && <SecondaryButton onClick={() => void save(null)} disabled={busy} data-member-last-day-none="">{t('web.settings.members.lastDay.none')}</SecondaryButton>}
          <PrimaryButton type="submit" disabled={busy} data-member-last-day-save="">{t('common.save')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-day`} className="text-label-sm font-medium">{t('web.settings.members.lastDay.label')}</label>
        <input
          id={`${id}-day`}
          type="date"
          autoFocus
          min={min}
          max={max}
          value={day}
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={event => {
            setDay(event.target.value)
            setProblem(null)
          }}
          className={`h-9 w-full min-w-0 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent sm:max-w-52 ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          data-member-last-day=""
        />
        {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
      </div>
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
