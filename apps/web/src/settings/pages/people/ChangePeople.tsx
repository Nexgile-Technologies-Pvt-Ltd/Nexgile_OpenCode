/**
 * One look at what follows before several people are changed (SEE-5): who is changed and how, who stays as they are and why, and what those who are taken out leave behind.
 * The service says all of it, by the same rules that hold when it is done, and once more what became of each of them.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MEMBERSHIP_DAYS_MAX, ORG_ROLES, mayGiveRole, type MemberStanding, type OrgRole, type PeopleChanged, type PeopleDoes, type PersonLine } from '@nexgile/platform-client'
import { formatDay, formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { platform } from '../../../shell/platform'
import { sessionStore } from '../../../shell/session'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { lastDayFault, membershipDays, membersProblem, type MembersProblem } from '../members-model'
import { chosenOf, useLook, type Change } from './use-look'
import { changedWords, keptWords, leavesWords } from './words'

const FAULTS = { required: 'web.settings.members.lastDay.required', over: 'web.settings.members.lastDay.over', tooLate: 'web.settings.members.lastDay.tooLate' } as const
const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-destructive pointer-coarse:h-11 sm:max-w-60'

export interface ChangePeopleProps {
  orgId: string
  does: PeopleDoes
  chosen: readonly PersonLine[]
  viewer: MemberStanding
  roleLabel(role: OrgRole): string
  onClose(): void
  onDone(said: string[], done: readonly string[]): void
}

export function ChangePeople({ orgId, does, chosen, viewer, roleLabel, onClose, onDone }: ChangePeopleProps) {
  const { t } = useTranslation()
  const id = useId()
  // Those who were ticked when it opened: the list behind it is read again and may lose some
  const [people] = useState(() => chosen)
  const [role, setRole] = useState<OrgRole | ''>('')
  const [now] = useState(serverNow)
  const { min, max } = membershipDays(now)
  const [day, setDay] = useState('')
  const [hasEnd, setHasEnd] = useState(true)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const fault = does === 'end' && hasEnd ? lastDayFault(day, now) : null
  const change: Change | null = does === 'role' ? (role === '' ? null : { does, role, people: chosenOf(people) })
    : does === 'end' ? (fault ? null : { does, endsOn: hasEnd ? day : null, people: chosenOf(people) })
      : { does, people: chosenOf(people) }
  const look = useLook(orgId, change, does !== 'end')
  const wrong = look.error === null ? null : membersProblem(look.error)
  const count = look.answer?.people.filter(({ done }) => done).length ?? 0

  async function submit() {
    if (running.current || !change || !look.answer || count === 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await platform.call('orgs.people.change', { params: { orgId }, body: change })
      onDone(changedWords(t, does, answer), answer.people.flatMap((one) => (one.done ? [one.id] : [])))
    } catch (error) {
      const found = membersProblem(error)
      setProblem(found)
      if (found.notAllowed) void sessionStore.refresh().catch(() => {})
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const Button = does === 'take_out' ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name={`people-${does}`} wide="lg" scrollBody busy={busy} onClose={onClose} onSubmit={() => void submit()}
      title={t(`web.settings.people.change.${does}.title`)} description={<p>{t(`web.settings.people.change.${does}.about`)}</p>}
      actions={<>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
        <Button type="submit" disabled={busy || count === 0} data-people-do={count}>
          {busy ? t('web.settings.people.change.busy') : count === 0 ? t(`web.settings.people.does.${does}`) : t(`web.settings.people.change.${does}.do`, { count, number: formatNumber(count) })}
        </Button>
      </>}
    >
      {does === 'role' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('web.settings.people.change.role.label')}</label>
          <select id={`${id}-role`} autoFocus value={role} disabled={busy} onChange={({ target }) => setRole(target.value as OrgRole)} className={FIELD} data-people-role="">
            <option value="" disabled>{t('web.settings.people.change.role.choose')}</option>
            {ORG_ROLES.filter((one) => mayGiveRole(viewer, one)).map((one) => <option key={one} value={one}>{roleLabel(one)}</option>)}
          </select>
        </div>
      )}
      {does === 'end' && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-day`} className="text-label-sm font-medium">{t('web.settings.members.lastDay.label')}</label>
          <input
            id={`${id}-day`} type="date" autoFocus min={min} max={max} value={day} disabled={busy || !hasEnd} aria-invalid={(fault !== null && day !== '') || undefined} aria-describedby={fault && day !== '' ? `${id}-fault` : undefined}
            onChange={({ target }) => setDay(target.value)} className={FIELD} data-people-day=""
          />
          {fault && day !== '' && <p id={`${id}-fault`} className="text-label-sm text-destructive">{t(FAULTS[fault], { count: MEMBERSHIP_DAYS_MAX })}</p>}
          <label className="flex min-h-8 items-center gap-2 text-label-sm pointer-coarse:min-h-11">
            <input type="checkbox" checked={!hasEnd} disabled={busy} onChange={({ target }) => setHasEnd(!target.checked)} className="size-4 accent-[var(--accent)]" data-people-no-end="" />{t('web.settings.people.change.end.none')}
          </label>
        </div>
      )}
      <div aria-live="polite" className="flex min-w-0 flex-col gap-3" data-people-look={look.answer ? 'ready' : change ? 'reading' : 'nothing'}>
        {change && !look.answer && !wrong && <p className="text-label-sm text-secondary">{t('web.settings.people.change.reading')}</p>}
        {wrong && !wrong.silent && (
          <div className="flex flex-col items-start gap-2">
            <ProblemNotice problem={wrong} inline />
            <SecondaryButton onClick={look.again}>{t('cloud.common.tryAgain')}</SecondaryButton>
          </div>
        )}
        {look.answer && <Follows answer={look.answer} what={(one) => follows(one)} />}
      </div>
      <ProblemNotice problem={problem} inline />
    </SettingsDialog>
  )

  /** What becomes of one of them. */
  function follows(one: PeopleChanged['people'][number]): string {
    const line = people.find((person) => person.id === one.id)
    if (!one.done) return keptWords(t, one.why!)
    const was = line && roleLabel((line.member ?? line.invitation)!.role)
    switch (does) {
      case 'role': return t('web.settings.people.follows.role', { from: was, to: roleLabel(role as OrgRole) })
      case 'end': return hasEnd ? t('web.settings.people.follows.end', { day: formatDay(day) }) : t('web.settings.people.follows.noEnd')
      case 'take_out': return t(line?.invitation ? 'web.settings.people.follows.withdrawn' : 'web.settings.people.follows.takenOut')
      case 'remind': return t('web.settings.people.follows.reminded')
    }
  }
}

function Follows({ answer: { people, leaves }, what }: { answer: PeopleChanged; what(one: PeopleChanged['people'][number]): string }) {
  const { t } = useTranslation()
  const parts = [
    ['done', people.filter(({ done }) => done)],
    ['stay', people.filter(({ done }) => !done)],
  ] as const
  return (
    <>
      {leaves && parts[0][1].length > 0 && <p className="text-label-sm" data-people-leaves="">{leavesWords(t, leaves)}{(leaves.agents + leaves.sources + leaves.documents + leaves.tasks) > 0 && ` ${t('web.settings.people.leaves.first')}`}</p>}
      {parts.map(([name, those]) => those.length > 0 && (
        <section key={name} className="min-w-0" data-people-part={name}>
          <h3 className="text-label font-semibold">{t(`web.settings.people.change.${name}`, { count: those.length, number: formatNumber(those.length) })}</h3>
          <ul className="mt-1 divide-y divide-border text-label-sm">
            {those.map((one) => (
              <li key={one.id} className="flex min-w-0 flex-wrap gap-x-3 py-1.5" data-people-one={one.why ?? 'done'}>
                <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{one.name ?? t('web.settings.people.noName')}</span>{' '}
                <span className="min-w-0 text-secondary">{what(one)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
