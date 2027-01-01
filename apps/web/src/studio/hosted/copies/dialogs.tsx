/** What people say about the copies and the versions of a hosted Runtime (RDY-7): back to a moment, a second person's yes, the copy in the place of the Runtime, the hours for updates, and "now". */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_HOSTED_COPIES as C, type StudioHostedCopies } from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatDateTimeRange, timeZones, zoneName } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmByTyping } from '../../../settings/components/ConfirmByTyping'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { Choice, TextArea, useLine } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { FIELD } from '../../release/parts'
import { Refused, useHostedForm } from '../real/form'
import { isChanged } from '../real/words'
import { copiesProblem, dayNames, hourName, isCopied, windowWords } from './words'

export interface CopiesDialogProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  copies: StudioHostedCopies
  /** What an answer said. */
  onCopies(copies: StudioHostedCopies): void
  onClose(): void
}

// ── back to a moment ─────────────────────────────────────────────────────────

const FIELDS = { how: 'moment', at: '', copyId: '', reason: '' } as const
type AskField = keyof typeof FIELDS
const PATHS: Readonly<Record<string, AskField>> = { 'to.at': 'at', 'to.copyId': 'copyId', to: 'at', reason: 'reason' }
/** What a field of the browser holds is a time of the person's zone. */
const timeOf = (typed: string): number => (typed === '' ? NaN : new Date(typed).getTime())
export function checkAsk({ how, at, copyId, reason }: Readonly<Record<AskField, string>>, { moments, days }: Pick<StudioHostedCopies, 'moments' | 'days'>): FieldProblems<AskField> {
  return {
    ...(how === 'moment' && !isCopied(moments, timeOf(at)) && { at: { key: at === '' ? 'studio.hosted.copies.at.missing' : 'studio.hosted.copies.at.wrong' } }),
    ...(how === 'day' && !days.some(({ id }) => id === copyId) && { copyId: { key: 'studio.hosted.copies.day.missing' } }),
    ...(reason.trim().length < 3 && { reason: { key: 'studio.hosted.copies.reason.missing' } }),
  }
}

export function AskDialog({ client, orgId, orgSlug, copies, onCopies, onClose }: CopiesDialogProps) {
  const { t } = useTranslation()
  const { moments, days, others, hostedId } = copies
  const [zone] = useState(browserTimeZone)
  const once = useOnce()
  const { fields, id, parts, problems, busy, error, under, submit, forget } = useHostedForm<AskField>({
    place: `hosted.restore.${hostedId}`, was: FIELDS, check: (typed) => checkAsk(typed, copies), of: PATHS, words: copiesProblem,
    async send({ how, at, copyId, reason }) {
      const body = { hostedId, to: how === 'day' ? { copyId } : { at: new Date(timeOf(at)).toISOString() }, reason: reason.trim() }
      onCopies(await once(body, (idempotencyKey) => client.call('studio.hosted.askRestore', { params: { orgId }, body }, { idempotencyKey })))
      onClose()
    },
  })
  const line = useLine(parts)
  const close = () => { forget(); onClose() }
  const isAlone = others === 0
  return (
    <SettingsDialog
      name="hosted-restore" title={t('studio.hosted.copies.askTitle')} wide="lg" scrollBody busy={busy} onClose={close} onSubmit={isAlone ? close : submit} description={<p>{t('studio.hosted.copies.askText', { count: C.lookDays })}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isAlone}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.copies.askButton')}</PrimaryButton></>}
    >
      {isAlone && <Notice>{t('studio.hosted.copies.refused.nobodyElse')} <ShellLink href={`/o/${encodeURIComponent(orgSlug)}/settings/members`} className={LINK}>{t('studio.hosted.copies.members')}</ShellLink></Notice>}
      <Choice
        legend={t('studio.hosted.copies.how.label')} name="how" value={fields.how === 'day' ? 'day' : 'moment'} busy={busy} onPick={(how) => parts.onChange({ how })}
        options={[
          { value: 'moment', label: t('studio.hosted.copies.how.moment'), hint: t('studio.hosted.copies.how.momentHint', { count: C.everyMomentDays }), disabled: moments.length === 0 },
          { value: 'day', label: t('studio.hosted.copies.how.day'), hint: t('studio.hosted.copies.how.dayHint', { count: C.days }), disabled: days.length === 0 },
        ]}
      />
      {fields.how === 'day' ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-copyId`} className="text-label-sm font-medium">{t('studio.hosted.copies.day.label')}</label>
          <select
            id={`${id}-copyId`} value={fields.copyId} disabled={busy} onChange={(event) => parts.onChange({ copyId: event.target.value })} className={`${FIELD} h-10 w-fit max-w-full`}
            aria-invalid={problems.copyId ? true : undefined} aria-describedby={problems.copyId ? `${id}-copyId-problem` : undefined} data-hosted-day=""
          >
            <option value="">{t('studio.hosted.copies.day.choose')}</option>
            {days.map(({ id: copy, at }) => <option key={copy} value={copy}>{formatDateTime(at)}</option>)}
          </select>
          {problems.copyId && <p id={`${id}-copyId-problem`} role="alert" className="text-label-sm text-destructive">{t(problems.copyId.key, problems.copyId.values)}</p>}
        </div>
      ) : (
        <>
          {line('at', t('studio.hosted.copies.at.label'), { type: 'datetime-local', hint: zone ? t('studio.hosted.copies.at.hint', { zone: zoneName(zone) }) : t('studio.hosted.copies.at.hintPlain') })}
          <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" data-hosted-moments={moments.length}>
            <p>{t('studio.hosted.copies.at.ranges')}</p>
            <ul role="list" className="flex max-h-32 min-w-0 list-disc flex-col gap-0.5 overflow-y-auto ps-5">{moments.map(({ from, to }) => <li key={from}>{formatDateTimeRange(from, to)}</li>)}</ul>
          </div>
        </>
      )}
      <TextArea {...parts} field="reason" label={t('studio.hosted.copies.reason.label')} hint={t('studio.hosted.copies.reason.hint')} rows={2} mono={false} />
      <Refused error={error} under={under} words={copiesProblem} />
    </SettingsDialog>
  )
}

/** What somebody does about the restore that is under way. */
export function RestoreDialog({ step, client, orgId, orgSlug, copies, onCopies, onClose }: CopiesDialogProps & { step: 'yes' | 'no' | 'drop' | 'use' }) {
  const { t } = useTranslation()
  // the page may hear meanwhile that it is over: the dialog stays about the one for which it was opened
  const [one] = useState(copies.restore!)
  const params = { orgId, restoreId: one.id }
  const moment = one.moment ? formatDateTime(one.moment) : t('studio.hosted.copies.newest')
  const name = one.askedBy?.name || t('studio.changes.maker.nobody')
  const common = { name: `hosted-restore-${step}`, busyLabel: t('studio.runtimes.busy'), describe: copiesProblem, onClose }
  const once = useOnce()
  const send = (work: (idempotencyKey: string) => Promise<StudioHostedCopies>) => async () => {
    onCopies(await once(step, work))
    onClose()
  }
  if (step === 'use') {
    return (
      <ConfirmByTyping
        {...common} title={t('studio.hosted.copies.useTitle', { moment })} confirmLabel={t('studio.hosted.copies.useDo')} expected={orgSlug} typeLabel={t('studio.hosted.end.type')}
        description={
          <>
            <p>{t('studio.hosted.copies.useText', { moment })}</p>
            <ul role="list" className="flex list-disc flex-col gap-1 ps-5"><li>{t('studio.hosted.copies.useGone')}</li><li>{t('studio.hosted.copies.useOutside')}</li><li>{t('studio.hosted.copies.useWaits')}</li></ul>
          </>
        }
        onConfirm={send((idempotencyKey) => client.call('studio.hosted.useRestore', { params, body: {} }, { idempotencyKey }))}
      />
    )
  }
  const { title, text, button, danger, work } = {
    yes: { title: 'studio.hosted.copies.yesTitle', text: 'studio.hosted.copies.yesText', button: 'studio.hosted.copies.yes', danger: false, work: (idempotencyKey: string) => client.call('studio.hosted.answerRestore', { params, body: { yes: true } }, { idempotencyKey }) },
    no: { title: 'studio.hosted.copies.noTitle', text: 'studio.hosted.copies.noText', button: 'studio.hosted.copies.no', danger: true, work: (idempotencyKey: string) => client.call('studio.hosted.answerRestore', { params, body: { yes: false } }, { idempotencyKey }) },
    drop: {
      title: one.state === 'asked' ? 'studio.hosted.copies.takeBackTitle' : 'studio.hosted.copies.throwTitle', text: one.state === 'asked' ? 'studio.hosted.copies.takeBackText' : 'studio.hosted.copies.throwText',
      button: one.state === 'asked' ? 'studio.hosted.copies.takeBack' : one.state === 'making' ? 'studio.hosted.copies.stop' : 'studio.hosted.copies.throwAway', danger: one.state !== 'asked',
      work: (idempotencyKey: string) => client.call('studio.hosted.dropRestore', { params, body: {} }, { idempotencyKey }),
    },
  }[step]
  return <ConfirmDialog {...common} title={t(title)} confirmLabel={t(button)} danger={danger} onConfirm={send(work)} description={<p dir="auto" className="wrap-anywhere">{t(text, { name, moment, count: C.lookDays })}</p>} />
}

// ── updates ──────────────────────────────────────────────────────────────────

export function WindowDialog({ client, orgId, copies, onCopies, onClose }: CopiesDialogProps) {
  const { t } = useTranslation()
  const { hostedId, edits, window: hours, update } = copies
  const [was, setWas] = useState(edits)
  const once = useOnce()
  const zones = useMemo(() => timeZones(hours.timeZone), [hours.timeZone])
  const { fields, id, parts, busy, error, under, submit, forget } = useHostedForm<'day' | 'hour' | 'timeZone'>({
    place: `hosted.window.${hostedId}`, was: { day: String(hours.day), hour: String(hours.hour), timeZone: hours.timeZone }, check: () => ({}), of: { timeZone: 'timeZone' }, words: copiesProblem,
    async send({ day, hour, timeZone }) {
      try {
        const body = { day: Number(day), hour: Number(hour), timeZone }
        onCopies(await once(body, (idempotencyKey, seen) => client.call('studio.hosted.setWindow', { params: { orgId }, body: { was: seen, ...body } }, { idempotencyKey }), was))
        onClose()
      } catch (caught) {
        const now = isChanged(caught) ? await client.call('studio.hosted.copies', { params: { orgId } }).catch(() => null) : null
        if (now) {
          onCopies(now)
          setWas(now.edits)
        }
        throw caught
      }
    },
  })
  const close = () => { forget(); onClose() }
  const pick = (field: 'day' | 'hour' | 'timeZone', label: string, options: ReadonlyArray<{ value: string; label: string }>) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{label}</label>
      <select id={`${id}-${field}`} value={fields[field]} disabled={busy} onChange={(event) => parts.onChange({ [field]: event.target.value })} className={`${FIELD} h-10 w-full max-w-full`} data-hosted-window-field={field}>
        {options.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
      </select>
    </div>
  )
  return (
    <SettingsDialog
      name="hosted-window" title={t('studio.hosted.updates.choose')} wide="lg" busy={busy} onClose={close} onSubmit={submit} description={<p>{t('studio.hosted.updates.chooseText', { count: C.noticeHours })}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('common.save')}</PrimaryButton></>}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        {pick('day', t('studio.hosted.updates.day'), dayNames().map((label, value) => ({ value: String(value), label })))}
        {pick('hour', t('studio.hosted.updates.hour'), Array.from({ length: 24 }, (_, value) => ({ value: String(value), label: hourName(value) })))}
        {pick('timeZone', t('studio.hosted.updates.zone'), zones.map((value) => ({ value, label: zoneName(value) })))}
      </div>
      <p className="text-label-sm text-secondary">{t('studio.hosted.updates.holes', { count: C.securityNoticeHours })}</p>
      {update?.state === 'announced' && !update.isSecurity && <p className="text-label-sm text-secondary">{t('studio.hosted.updates.moves', { version: update.to })}</p>}
      <Refused error={error} under={under} words={copiesProblem} />
    </SettingsDialog>
  )
}

export function NowDialog({ client, orgId, copies, onCopies, onClose }: CopiesDialogProps) {
  const { t } = useTranslation()
  const [one] = useState(copies.update!)
  const once = useOnce()
  return (
    <ConfirmDialog
      name="hosted-update-now" title={t('studio.hosted.updates.nowTitle', { version: one.to })} confirmLabel={t('studio.hosted.updates.nowDo')} busyLabel={t('studio.runtimes.busy')} describe={copiesProblem} onClose={onClose}
      description={<><p>{t('studio.hosted.updates.nowText')}</p><p>{t('studio.hosted.updates.nowElse', { time: windowWords(t, one.beginsAt, copies.window.timeZone) })}</p></>}
      onConfirm={async () => {
        onCopies(await once('now', (idempotencyKey) => client.call('studio.hosted.updateNow', { params: { orgId, updateId: one.id }, body: {} }, { idempotencyKey })))
        onClose()
      }}
    />
  )
}
