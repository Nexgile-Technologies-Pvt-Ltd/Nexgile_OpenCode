/** What somebody says about findings when a press is not enough: why it is no problem, until when it is accepted, how bad it is, and who looks after it. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as L, CODE_FINDING_SEVERITIES, type CodeFinding, type CodeFindingSeverity, type Member, type PlatformClient, type SayCodeFindingStateBody } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { serverNow } from '../../server-clock'
import { useUnsentText } from '../../studio/unsent'
import { FIELD, LABEL, Refused } from './parts'
import { useAnswer } from './use-findings'
import { severityWord } from './words'
import { useStep } from './use-step'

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

export function Labelled({ id, label, hint, problem, children }: { id: string; label: string; hint?: string; problem?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
    </div>
  )
}
const saidOf = (id: string, hasHint: boolean, problem: string | null) => ({ id, 'aria-invalid': problem ? true : undefined, 'aria-describedby': [hasHint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined })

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

const PEOPLE_PAGES = 20
async function membersOf(client: Pick<PlatformClient, 'call'>, orgId: string, signal: AbortSignal): Promise<Member[]> {
  const people: Member[] = []
  for (let cursor: string | undefined, page = 0; page < PEOPLE_PAGES; page++) {
    const { items, nextCursor } = await client.call('orgs.members.list', { params: { orgId }, query: { limit: 100, ...(cursor && { cursor }) } }, { signal })
    people.push(...items)
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
  }
  return people.filter((one) => !one.accountDeleted)
}

export function SayAssignee({ client, orgId, finding, onClose, onSay }: { client: Pick<PlatformClient, 'call'>; orgId: string; finding: CodeFinding; onClose(): void; onSay(userId: string | null): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [userId, setUserId] = useState(finding.assignee?.userId ?? '')
  const { value: people, error: notRead } = useAnswer('people', (signal) => membersOf(client, orgId, signal))
  const { busy, error, run } = useStep()
  const nameOf = ({ displayName, email }: Pick<Member, 'displayName' | 'email'>) => displayName || email || t('web.security.somebody')
  const known = people?.some((one) => one.userId === userId) ?? false
  return (
    <Frame name="finding-assignee" title={t('web.security.say.assignee.title')} about={t('web.security.say.assignee.about')} save={t('web.security.say.save')} busy={busy || people === null} error={error ?? notRead} onClose={onClose} onSave={() => run(() => onSay(userId || null))}>
      <Labelled id={`${id}-who`} label={t('web.security.say.assignee.label')} hint={people === null && !notRead ? t('web.security.say.assignee.reading') : undefined}>
        <select id={`${id}-who`} value={userId} disabled={busy || people === null} onChange={({ target }) => setUserId(target.value)} className={`${FIELD} h-9 w-full`} data-assignee-choice="">
          <option value="">{t('web.security.say.assignee.nobody')}</option>
          {userId !== '' && !known && finding.assignee && <option value={finding.assignee.userId}>{finding.assignee.displayName || t('web.security.somebody')}</option>}
          {people?.map((one) => <option key={one.userId} value={one.userId}>{nameOf(one)}</option>)}
        </select>
      </Labelled>
    </Frame>
  )
}
