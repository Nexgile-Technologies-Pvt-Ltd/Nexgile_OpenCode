/** What somebody says about findings when a press is not enough: why it is no problem, until when it is accepted, how bad it is, and who looks after it. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as L, CODE_FINDING_SEVERITIES, type CodeFinding, type CodeFindingSeverity, type PlatformClient, type SayCodeFindingStateBody } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { serverNow } from '../../server-clock'
import { PersonInput } from '../../specs/components/PersonPicker'
import { useOrgPeople } from '../../specs/hooks/useOrgPeople'
import type { Pickable } from '../../specs/org-people'
import { useUnsentText } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, Refused } from './parts'
import { severityWord } from './words'
import { useStep } from '../use-step'

export type Said = Omit<SayCodeFindingStateBody, 'findings'>
const DAY = 86_400_000
/** The day of this person, as a date field has it. */
export const dayOf = (at: number): string => {
  const date = new Date(at)
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

interface FrameProps {
  name: string
  title: string
  about: string
  save: string
  busy: boolean
  /** There is nothing that it could be about. */
  isOff?: boolean
  error: unknown
  onClose(): void
  onSave(): void
  children: ReactNode
}
export function Frame({ name, title, about, save, busy, isOff = false, error, onClose, onSave, children }: FrameProps) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name={name} wide busy={busy} title={title} description={<p>{about}</p>} onClose={onClose} onSubmit={onSave}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isOff} data-save="">{save}</PrimaryButton></>}
    >
      {children}
      <Refused error={error} />
    </SettingsDialog>
  )
}

interface SayProps {
  /** How many findings it is about, and what names the words that were typed and not sent. */
  count: number
  about: string
  onClose(): void
  onSay(said: Said): Promise<void>
}

export function SayNoProblem({ count, about, onClose, onSay }: SayProps) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useUnsentText(`security.no-problem.${about}`)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep()
  const problem = isTouched && reason.trim() === '' ? t('web.security.say.whyMissing') : null
  return (
    <Frame
      name="finding-no-problem" title={t('web.security.say.noProblem.title', { count, number: formatNumber(count) })} about={t('web.security.say.noProblem.about')} save={t('web.security.say.noProblem.save')} busy={busy} error={error} onClose={onClose}
      onSave={() => {
        setTouched(true)
        if (reason.trim() !== '') run(async () => { await onSay({ state: 'not_a_problem', reason: reason.trim() }); setReason('') })
      }}
    >
      <Labelled id={`${id}-why`} label={t('web.security.say.why')} hint={t('web.security.say.whyHint')} problem={problem}>
        <textarea {...saidOf(`${id}-why`, true, problem)} rows={3} dir="auto" maxLength={L.reason} value={reason} readOnly={busy} onChange={({ target }) => setReason(target.value)} className={`${FIELD} w-full py-1.5`} data-reason="" />
      </Labelled>
    </Frame>
  )
}

export function SayAccepted({ count, about, onClose, onSay }: SayProps) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useUnsentText(`security.accepted.${about}`)
  const [now] = useState(serverNow)
  const [first, last] = [dayOf(now), dayOf(now + L.acceptedDays * DAY - DAY)]
  const [until, setUntil] = useState(dayOf(now + 30 * DAY))
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep()
  const whyProblem = isTouched && reason.trim() === '' ? t('web.security.say.whyMissing') : null
  const isDay = until >= first && until <= last
  const dayProblem = isTouched && !isDay ? t('web.security.say.accepted.wrongDay') : null
  return (
    <Frame
      name="finding-accepted" title={t('web.security.say.accepted.title', { count, number: formatNumber(count) })} about={t('web.security.say.accepted.about')} save={t('web.security.say.accepted.save')} busy={busy} error={error} onClose={onClose}
      onSave={() => {
        setTouched(true)
        const timeZone = browserTimeZone()
        if (reason.trim() !== '' && isDay) run(async () => { await onSay({ state: 'accepted', reason: reason.trim(), until, ...(timeZone && { timeZone }) }); setReason('') })
      }}
    >
      <Labelled id={`${id}-until`} label={t('web.security.say.accepted.until')} hint={t('web.security.say.accepted.untilHint')} problem={dayProblem}>
        <input {...saidOf(`${id}-until`, true, dayProblem)} type="date" min={first} max={last} value={until} readOnly={busy} onChange={({ target }) => setUntil(target.value)} className={`${FIELD} h-9 w-full sm:w-56`} data-until="" />
      </Labelled>
      <Labelled id={`${id}-why`} label={t('web.security.say.why')} hint={t('web.security.say.whyHint')} problem={whyProblem}>
        <textarea {...saidOf(`${id}-why`, true, whyProblem)} rows={3} dir="auto" maxLength={L.reason} value={reason} readOnly={busy} onChange={({ target }) => setReason(target.value)} className={`${FIELD} w-full py-1.5`} data-reason="" />
      </Labelled>
    </Frame>
  )
}

export function SaySeverity({ finding, onClose, onSay }: { finding: CodeFinding; onClose(): void; onSay(severity: CodeFindingSeverity, reason: string): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [severity, setSeverity] = useState(finding.severity)
  const [reason, setReason] = useUnsentText(`security.severity.${finding.id}`)
  const { busy, error, run } = useStep()
  return (
    <Frame name="finding-severity" title={t('web.security.say.severity.title')} about={t('web.security.say.severity.about')} save={t('web.security.say.save')} busy={busy} error={error} onClose={onClose} onSave={() => run(async () => { await onSay(severity, reason.trim()); setReason('') })}>
      <Labelled id={`${id}-severity`} label={t('web.security.say.severity.label')}>
        <select id={`${id}-severity`} value={severity} disabled={busy} onChange={({ target }) => setSeverity(target.value as CodeFindingSeverity)} className={`${FIELD} h-9 w-full sm:w-56`} data-severity-choice="">
          {CODE_FINDING_SEVERITIES.map((one) => <option key={one} value={one}>{severityWord(t, one)}</option>)}
        </select>
      </Labelled>
      <Labelled id={`${id}-why`} label={t('web.security.say.whyIfWanted')}>
        <textarea id={`${id}-why`} rows={2} dir="auto" maxLength={L.reason} value={reason} readOnly={busy} onChange={({ target }) => setReason(target.value)} className={`${FIELD} w-full py-1.5`} data-reason="" />
      </Labelled>
    </Frame>
  )
}

const NOBODY_LEFT_OUT: ReadonlySet<string> = new Set()

/** An empty field is "nobody". Words that are no person are asked about: they would take the finding from whoever has it. */
export function SayAssignee({ client, orgId, finding, onClose, onSay }: { client: Pick<PlatformClient, 'call'>; orgId: string; finding: CodeFinding; onClose(): void; onSay(userId: string | null): Promise<void> }) {
  const { t } = useTranslation()
  const people = useOrgPeople(client, orgId)
  const [person, setPerson] = useState<Pickable | null>(finding.assignee && { ...finding.assignee, email: null, accountDeleted: false })
  const [typed, setTyped] = useState('')
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep()
  const isNobody = person === null && typed.trim() !== ''
  const save = () => {
    if (isNobody) setTouched(true)
    else run(() => onSay(person?.userId ?? null))
  }
  return (
    <Frame
      name="finding-assignee" title={t('web.security.say.assignee.title')} about={t('web.security.say.assignee.about')} save={t('web.security.say.save')} busy={busy} error={error} onClose={onClose} onSave={save}
    >
      <PersonInput<Pickable>
        people={people} exclude={NOBODY_LEFT_OUT} busy={busy} label={t('web.security.say.assignee.label')} hint={t('web.security.say.assignee.hint')} value={person} onChange={setPerson} onTyped={setTyped} onEnter={save}
        {...(isTouched && isNobody && { problem: t('web.security.say.assignee.choose') })}
      />
    </Frame>
  )
}
