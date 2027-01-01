/**
 * Asking for an exception from a rule, and deciding about one (DSI-2). An exception has a reason and a last day, at most
 * two years away; only the rule's owner approves it (the server decides who may).
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STANDARDS_API_LIMITS, type StandardException, type StandardRuleRef } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { DAY_FAULT_KEYS, dayFault, latestUntil, ownerWords, proposedUntil, standardsProblem, utcDay, type StandardsProblem } from './model'
import { RuleLine, useDay } from './parts'
import { shortText } from '../../short-text'

const AREA = 'rounded-md border border-[color:var(--border-control)] bg-background p-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface AskExceptionDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  /** The rules to choose from; one: that one. */
  rules: readonly StandardRuleRef[]
  /** The open design; null: only the whole project can be asked for. */
  document: { id: string } | null
  now?: number
  onAsked(exception: StandardException): void
  onClose(): void
}

export function AskExceptionDialog({ client, orgId, projectId, rules, document, now = serverNow(), onAsked, onClose }: AskExceptionDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [ruleId, setRuleId] = useState(rules[0]?.id ?? '')
  const [whole, setWhole] = useState(document === null)
  const [reason, setReason] = useState('')
  const [until, setUntil] = useState(() => proposedUntil(now))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(null)
  const running = useRef(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const untilRef = useRef<HTMLInputElement>(null)
  const rule = rules.find((r) => r.id === ruleId) ?? null
  const day = dayFault(until, now)
  const noReason = reason.trim() === ''

  async function ask() {
    if (running.current || !rule) return
    setTried(true)
    if (noReason || day) {
      ;(noReason ? reasonRef : untilRef).current?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onAsked(await client.call('specs.standards.ask', { params: { orgId, projectId }, body: { ruleId: rule.id, reason: reason.trim(), until, ...(whole || !document ? {} : { documentId: document.id }) } }))
    } catch (error) {
      setProblem(standardsProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="ask-exception"
      wide
      busy={busy}
      title={t('specs.standards.ask.title')}
      description={<p>{t('specs.standards.ask.intro', { name: ownerWords(rule?.owner ?? null, t) })}</p>}
      onClose={onClose}
      onSubmit={() => void ask()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !rule} aria-disabled={busy || !rule} data-exception-ask-send="">{busy ? t('specs.standards.ask.sending') : t('specs.standards.ask.send')}</PrimaryButton>
        </>
      }
    >
      {rules.length > 1 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-rule`} className="text-label-sm font-medium">{t('specs.standards.ask.rule')}</label>
          <select id={`${id}-rule`} value={ruleId} disabled={busy} onChange={(event) => setRuleId(event.target.value)} className={SPECS_FIELD} data-exception-rule="">
            {rules.map((r) => (
              <option key={r.id} value={r.id}>{t('specs.standards.ask.ruleOption', { number: r.number, file: r.standard, text: shortText(r.text, 80) })}</option>
            ))}
          </select>
        </div>
      )}
      {rule && <RuleLine rule={rule} />}
      {document && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-label-sm font-medium">{t('specs.standards.ask.for')}</legend>
          {([false, true] as const).map((value) => (
            <label key={String(value)} className="flex items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-for`} checked={whole === value} disabled={busy} onChange={() => setWhole(value)} className="size-4 shrink-0 accent-accent-solid" data-exception-for={value ? 'project' : 'design'} />
              {t(value ? 'specs.standards.exception.everyDesign' : 'specs.standards.exception.thisDesign')}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.standards.ask.reason')}</label>
        <textarea
          ref={reasonRef}
          id={`${id}-reason`}
          rows={3}
          value={reason}
          disabled={busy}
          maxLength={STANDARDS_API_LIMITS.reasonChars}
          aria-invalid={tried && noReason ? true : undefined}
          aria-describedby={tried && noReason ? `${id}-reason-error` : undefined}
          onChange={(event) => setReason(event.target.value)}
          className={AREA}
          data-exception-reason=""
        />
        {tried && noReason && <p id={`${id}-reason-error`} className="text-label-sm text-destructive">{t('specs.standards.ask.reasonMissing')}</p>}
      </div>
      <TextField
        ref={untilRef}
        id={`${id}-until`}
        type="date"
        label={t('specs.standards.ask.until')}
        hint={t('specs.standards.ask.untilHint', { days: STANDARDS_API_LIMITS.reminderDays })}
        error={tried && day ? t(DAY_FAULT_KEYS[day]) : null}
        value={until}
        min={utcDay(now)}
        max={latestUntil(now)}
        disabled={busy}
        onChange={(event) => setUntil(event.target.value)}
        data-exception-until-input=""
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function DecideExceptionDialog({ client, orgId, exception, approve, onDone, onClose }: { client: SpecsClient; orgId: string; exception: StandardException; approve: boolean; onDone(exception: StandardException): void; onClose(changed: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  const day = useDay()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(null)
  const running = useRef(false)
  const words = { about: exception.document?.title ?? t('specs.standards.exception.everyDesign'), project: exception.project.name, day: day(exception.until) }

  async function decide() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onDone(await client.call('specs.standards.decide', { params: { orgId, exceptionId: exception.id }, body: { version: exception.version, approve, ...(note.trim() ? { note: note.trim() } : {}) } }))
    } catch (error) {
      const found = standardsProblem(error)
      // a request somebody else changed meanwhile was decided or taken back: there is nothing to do again
      setProblem(found.changed ? { ...found, key: 'specs.standards.errors.decided' } : found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="decide-exception"
      wide
      busy={busy}
      title={t(approve ? 'specs.standards.decide.approveTitle' : 'specs.standards.decide.rejectTitle', { number: exception.rule.number })}
      description={<p>{t(approve ? 'specs.standards.decide.approveIntro' : 'specs.standards.decide.rejectIntro', words)}</p>}
      onClose={() => onClose(problem?.changed === true)}
      onSubmit={() => void decide()}
      actions={
        <>
          <SecondaryButton onClick={() => onClose(problem?.changed === true)} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || problem?.changed === true} aria-disabled={busy} data-exception-decide={approve ? 'approve' : 'reject'}>{busy ? t('specs.standards.decide.saving') : t(approve ? 'specs.standards.exception.approve' : 'specs.standards.exception.reject')}</PrimaryButton>
        </>
      }
    >
      <RuleLine rule={exception.rule} />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label-sm font-medium">{t('specs.standards.ask.reason')}</p>
        <p className="text-label-sm wrap-anywhere" dir="auto">{exception.reason}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t('specs.standards.decide.note')}</label>
        <textarea id={`${id}-note`} rows={2} value={note} disabled={busy} maxLength={STANDARDS_API_LIMITS.noteChars} onChange={(event) => setNote(event.target.value)} className={AREA} data-exception-note="" />
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Taking a request back, or ending an approved exception before its day. */
export function WithdrawExceptionDialog({ client, orgId, exception, onDone, onClose }: { client: SpecsClient; orgId: string; exception: StandardException; onDone(): void; onClose(): void }) {
  const { t } = useTranslation()
  const ends = exception.state === 'approved'
  return (
    <ConfirmDialog
      name="withdraw-exception"
      title={t(ends ? 'specs.standards.withdraw.endTitle' : 'specs.standards.withdraw.title', { number: exception.rule.number })}
      description={<p>{t(ends ? 'specs.standards.withdraw.endIntro' : 'specs.standards.withdraw.intro')}</p>}
      confirmLabel={t(ends ? 'specs.standards.exception.end' : 'specs.standards.exception.withdraw')}
      busyLabel={t('specs.standards.decide.saving')}
      describe={standardsProblem}
      onConfirm={async () => {
        await unlessGone(client.call('specs.standards.withdraw', { params: { orgId, exceptionId: exception.id } }))
        onDone()
      }}
      onClose={onClose}
    />
  )
}
