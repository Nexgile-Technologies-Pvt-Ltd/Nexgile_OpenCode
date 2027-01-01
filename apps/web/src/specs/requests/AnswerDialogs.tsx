/**
 * What the two sides do with a request between projects (SGN-5), each in its own dialog: accept it with a date, as a new
 * work item or with one that is there already; refuse it with a reason; change the promised date; withdraw it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PROJECT_REQUEST_LIMITS, type AcceptProjectRequestBody, type ProjectRequest } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { ChangedSince } from '../components/SavedMeanwhile'
import { FIELD, Labelled, TEXT_AREA } from '../urgent/parts'
import { dayWords } from '../urgent/model'
import { promiseOf, STATE_KEYS, withdrawKeyOf } from './model'
import { useRun } from './parts'

interface DialogProps {
  request: ProjectRequest
  today: string
  onClose(): void
}

/** What somebody else changed in the request while this answer was being written. */
function RequestSince({ request }: { request: ProjectRequest }) {
  const { t, i18n } = useTranslation()
  return (
    <ChangedSince
      row={request}
      fields={(r) => [
        [t('specs.projectRequests.field.state'), t(STATE_KEYS[r.state])],
        [t('specs.projectRequests.field.title'), r.title],
        [t('specs.projectRequests.field.need'), r.need],
        [t('specs.projectRequests.field.neededBy'), dayWords(r.neededBy, i18n.language)],
        ...(r.acceptedFor ? [[t('specs.projectRequests.field.promised'), dayWords(r.acceptedFor, i18n.language)] as const] : []),
      ]}
    />
  )
}

/** The date promised, and whether it is in time. */
export function DateField({ value, today, neededBy, disabled, onChange }: { value: string; today: string; neededBy: string; disabled: boolean; onChange(value: string): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const late = value !== '' && value > neededBy
  return (
    <Labelled id={`${id}-date`} label={t('specs.projectRequests.field.date')} hint={<span data-request-late={late ? '' : undefined}>{t(late ? 'specs.projectRequests.accept.late' : 'specs.projectRequests.accept.neededBy', { date: dayWords(neededBy, i18n.language) })}</span>}>
      <input id={`${id}-date`} type="date" className={`${FIELD} max-w-48`} value={value} min={today} disabled={disabled} aria-describedby={`${id}-date-hint`} onChange={event => onChange(event.target.value)} data-request-date="" />
    </Labelled>
  )
}

/** A yes: the date, and the work item that answers. */
export function AcceptDialog({ request, projectKey, today, onAccept, onClose }: DialogProps & { projectKey: string; onAccept(body: Omit<AcceptProjectRequestBody, 'version'>): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [date, setDate] = useState(promiseOf(request, today))
  const [as, setAs] = useState<'new' | 'existing'>('new')
  const [item, setItem] = useState('')
  const { busy, problem, run } = useRun()
  const key = item.trim().toUpperCase()
  const ready = date !== '' && (as === 'new' || key !== '')
  const choice = (value: 'new' | 'existing', words: string) => (
    <label className="flex pointer-coarse:min-h-11 items-start gap-2 text-label-sm">
      <input type="radio" className="mt-0.5 size-4 shrink-0" name={`${id}-as`} value={value} checked={as === value} disabled={busy} onChange={() => setAs(value)} data-request-as={value} />
      {words}
    </label>
  )
  return (
    <SettingsDialog
      name="request-accept"
      wide
      busy={busy}
      title={t('specs.projectRequests.accept.title')}
      description={<p>{t('specs.projectRequests.accept.description')}</p>}
      onClose={onClose}
      onSubmit={() => ready && run(() => onAccept({ date, ...(as === 'existing' ? { item: key } : {}) }))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-request-accept-confirm="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.accept.confirm')}</PrimaryButton>
        </>
      }
    >
      <RequestSince request={request} />
      <DateField value={date} today={today} neededBy={request.neededBy} disabled={busy} onChange={setDate} />
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.projectRequests.accept.item')}</legend>
        {choice('new', t('specs.projectRequests.accept.newItem'))}
        {choice('existing', t('specs.projectRequests.accept.existingItem'))}
        {as === 'existing' && <TextField id={`${id}-item`} label={t('specs.projectRequests.accept.itemKey')} className="max-w-48 font-mono" value={item} maxLength={16} autoComplete="off" spellCheck={false} placeholder={`${projectKey}-1`} disabled={busy} hint={t('specs.projectRequests.accept.itemKeyHint')} onChange={event => setItem(event.target.value)} data-request-item="" />}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function MoveDialog({ request, today, onMove, onClose }: DialogProps & { onMove(date: string): Promise<void> }) {
  const { t } = useTranslation()
  const [date, setDate] = useState(request.acceptedFor ?? '')
  const { busy, problem, run } = useRun()
  const ready = date !== '' && date !== request.acceptedFor
  return (
    <SettingsDialog
      name="request-date"
      busy={busy}
      title={t('specs.projectRequests.move.title')}
      description={<p>{t('specs.projectRequests.move.description')}</p>}
      onClose={onClose}
      onSubmit={() => ready && run(() => onMove(date))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-request-date-confirm="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.move.confirm')}</PrimaryButton>
        </>
      }
    >
      <RequestSince request={request} />
      <DateField value={date} today={today} neededBy={request.neededBy} disabled={busy} onChange={setDate} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function RefuseDialog({ request, onRefuse, onClose }: Omit<DialogProps, 'today'> & { onRefuse(reason: string): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState('')
  const { busy, problem, run } = useRun()
  const ready = reason.trim() !== ''
  return (
    <SettingsDialog
      name="request-refuse"
      wide
      busy={busy}
      title={t('specs.projectRequests.refuse.title')}
      description={<p>{t(request.state === 'accepted' ? 'specs.projectRequests.refuse.accepted' : 'specs.projectRequests.refuse.description')}</p>}
      onClose={onClose}
      onSubmit={() => ready && run(() => onRefuse(reason.trim()))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-request-refuse-confirm="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.refuse.confirm')}</DangerButton>
        </>
      }
    >
      <RequestSince request={request} />
      <Labelled id={`${id}-reason`} label={t('specs.projectRequests.field.reason')}>
        <textarea id={`${id}-reason`} className={TEXT_AREA} rows={4} maxLength={PROJECT_REQUEST_LIMITS.reasonChars} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} data-request-reason="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function WithdrawDialog({ request, onWithdraw, onClose }: { request: ProjectRequest; onWithdraw(): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useRun()
  return (
    <SettingsDialog
      name="request-withdraw"
      busy={busy}
      title={t('specs.projectRequests.withdraw.title')}
      description={<p>{t(withdrawKeyOf(request))}</p>}
      onClose={onClose}
      onSubmit={() => run(onWithdraw)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-request-withdraw-confirm="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.withdraw.confirm')}</DangerButton>
        </>
      }
    >
      <RequestSince request={request} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
