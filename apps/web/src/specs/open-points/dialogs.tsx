/**
 * The dialogs of one open point (REG-1): **Decide** (a side, or a third answer, always with the reason), **Dismiss**,
 * **Open again**, the title with its note, and for an assumption (REG-4) **Confirm** and **It was wrong**; those of a rule
 * that looks wrong (RUL-4) are in rule-dialogs.tsx. Each sends the version its reader saw: when someone was faster, the
 * dialog says so, keeps what was typed, and the page behind it shows the point as it is now.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_LIMITS, sentenceAnswer, type DecideOpenPointBody, type OpenPoint, type OpenPointDetail, type UpdateOpenPointBody } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { useAnswered, type AlikeOfPoint, type SameAnswer } from './AlikePoints'
import { ASSUMPTION_FIELDS, ASSUMPTION_LABELS, isQuestion, pointProblem, sideName, type AssumptionField, type PointProblem } from './model'
import { FIELD } from './parts'

const L = OPEN_POINT_LIMITS

/** `DecideOpenPointBody` without the version, which `onSend` adds. */
export type Outcome = DecideOpenPointBody extends infer B ? (B extends { updatedAt: string } ? Omit<B, 'updatedAt'> : never) : never
export type TextChange = Pick<UpdateOpenPointBody, 'title' | 'note' | 'assumed' | 'howToCheck' | 'ifWrong' | 'reliedOnBy' | 'code'>

export interface DialogProps<B> {
  point: OpenPoint
  onClose(): void
  /** Sends it with the version of the point as the page has it now; the same key for the same words sent again. */
  onSend(body: B, idempotencyKey: string): Promise<OpenPointDetail>
  onDone(detail: OpenPointDetail): void
}

/** Of a dialog that decides: the points about the same sentence, which the answer can go to as well, and an answer of one of them to start with. */
export interface AnswerProps {
  alike?: AlikeOfPoint | undefined
  start?: SameAnswer | null | undefined
}

/** One request at a time; a refusal is said in the dialog, which keeps its text. */
export function useSend<B>({ onSend, onDone }: Pick<DialogProps<B>, 'onSend' | 'onDone'>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  const last = useRef<{ body: string; key: string } | null>(null)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function send(body: B) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    const text = JSON.stringify(body)
    if (last.current?.body !== text) last.current = { body: text, key: createIdempotencyKey() }
    try {
      const detail = await onSend(body, last.current.key)
      onDone(detail)
    } catch (error) {
      if (!open.current) return
      const found = pointProblem(error)
      // against the point as it is now, the same words are a new request
      if (found.current) last.current = null
      setProblem(found)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send }
}

export const tooLong = (text: string, max: number) => Array.from(text.trim()).length > max

/** A text of one or more lines, with what is wrong with it under it. */
export function TextArea({ label, hint, value, fault, busy, name, rows = 3, autoFocus = false, onChange }: { label: string; hint?: string; value: string; fault: string | null; busy: boolean; name: string; rows?: number; autoFocus?: boolean; onChange(next: string): void }) {
  const id = useId()
  const said = [fault ? `${id}-fault` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <textarea id={id} rows={rows} dir="auto" autoFocus={autoFocus} value={value} disabled={busy} aria-invalid={fault ? true : undefined} aria-describedby={said || undefined} onChange={(e) => onChange(e.target.value)} className={`${FIELD} py-1.5`} data-point-text={name} />
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      <PersonalDataHint text={value} onHide={onChange} />
    </div>
  )
}

export function Shell({ name, title, intro, submit, busy, problem, onClose, onSubmit, children }: { name: string; title: string; intro: string; submit: string; busy: boolean; problem: PointProblem | null; onClose(): void; onSubmit(): void; children: ReactNode }) {
  const { t } = useTranslation()
  const area = useRef<HTMLDivElement>(null)
  return (
    <SettingsDialog
      name={name}
      title={title}
      description={<p>{intro}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={(_event: FormEvent<HTMLFormElement>) => {
        onSubmit()
        requestAnimationFrame(() => area.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-point-confirm={name}>{busy ? t('specs.openPoints.saving') : submit}</PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        {children}
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}

/** The longest side of a point that still fits a decision, as a start for the person's own words. */
const startOf = (says: string | null) => Array.from(says ?? '').slice(0, L.decisionChars).join('')

export function DecideDialog({ point, alike, start = null, onClose, onSend, onDone }: DialogProps<Outcome> & AnswerProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend({ onSend, onDone })
  /** A side's id, `other` for a third answer, '' while nothing is chosen. */
  const [choice, setChoice] = useState(start?.choice ?? '')
  const [decision, setDecision] = useState(start?.text ?? '')
  /** The words a side gave: they are replaced by another side's while nobody changed them. */
  const [given, setGiven] = useState(start?.text ?? '')
  const [reason, setReason] = useState(start?.reason ?? '')
  const [tried, setTried] = useState(false)
  // a side that went meanwhile cannot be chosen
  const chosen = choice === 'other' || point.sides.some((s) => s.id === choice) ? choice : ''
  const sideId = chosen === 'other' ? null : chosen
  const too = useAnswered(alike, (p) => (chosen === '' ? null : sentenceAnswer({ outcome: 'decided', sideId }, p.sideId, point.sides)), busy, decision)
  const faults = {
    choice: chosen === '' ? t('specs.openPoints.decide.choiceMissing') : null,
    decision: decision.trim() === '' ? t('specs.openPoints.decide.decisionMissing') : tooLong(decision, L.decisionChars) ? t('specs.sources.add.tooLong', { max: L.decisionChars }) : null,
    reason: reason.trim() === '' ? t('specs.openPoints.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null,
  }
  const choose = (next: string) => {
    setChoice(next)
    if (decision.trim() !== '' && decision !== given) return
    const words = next === 'other' ? '' : startOf(point.sides.find((s) => s.id === next)?.says ?? null)
    setDecision(words)
    setGiven(words)
  }
  return (
    <Shell
      name="decide-open-point"
      title={t('specs.openPoints.decide.title', { key: point.key })}
      intro={t('specs.openPoints.decide.intro')}
      submit={too.submit(t('specs.openPoints.decide.submit'))}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (faults.choice || faults.decision || faults.reason) return
        void send({ outcome: 'decided', sideId, decision: decision.trim(), reason: reason.trim(), ...too.also })
      }}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={tried && faults.choice ? `${id}-choice-fault` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.openPoints.decide.which')}</legend>
        {point.sides.map((side, i) => (
          <label key={side.id} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-label-sm hover:bg-foreground/5">
            <input type="radio" name={`${id}-side`} className="mt-1 shrink-0" checked={chosen === side.id} disabled={busy} aria-invalid={tried && faults.choice ? true : undefined} onChange={() => choose(side.id)} data-decide-side={i + 1} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium wrap-anywhere" dir="auto">{t('specs.openPoints.decide.side', { n: i + 1, name: sideName(side, t) })}</span>
              {side.says && <span className="line-clamp-4 whitespace-pre-wrap wrap-anywhere text-foreground/70" dir="auto">{side.says}</span>}
            </span>
          </label>
        ))}
        <label className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-label-sm hover:bg-foreground/5">
          <input type="radio" name={`${id}-side`} className="mt-1 shrink-0" checked={chosen === 'other'} disabled={busy} aria-invalid={tried && faults.choice ? true : undefined} onChange={() => choose('other')} data-decide-side="other" />
          <span className="font-medium">{t('specs.openPoints.decide.other')}</span>
        </label>
        {tried && faults.choice && <p id={`${id}-choice-fault`} role="alert" className="text-label-sm text-destructive">{faults.choice}</p>}
      </fieldset>
      <TextArea name="decision" label={t('specs.openPoints.decide.decision')} hint={t('specs.openPoints.decide.decisionHint')} value={decision} fault={tried ? faults.decision : null} busy={busy} onChange={setDecision} />
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t('specs.openPoints.reasonHint')} value={reason} fault={tried ? faults.reason : null} busy={busy} onChange={setReason} />
      {too.fields}
    </Shell>
  )
}

/**
 * REG-4: an assumption was checked. **Confirm**: what holds may stay as it was assumed, or be said in better words.
 * **It was wrong**: what holds instead. A question for which nothing was assumed is answered. All say how it is known.
 */
export function CheckedDialog({ outcome, point, onClose, onSend, onDone }: DialogProps<Outcome> & { outcome: 'confirmed' | 'wrong' }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const wrong = outcome === 'wrong'
  const question = !wrong && isQuestion(point)
  const [decision, setDecision] = useState(wrong ? '' : startOf(point.assumed))
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const faults = {
    decision: decision.trim() === '' ? t(wrong ? 'specs.openPoints.wrong.decisionMissing' : 'specs.openPoints.decide.decisionMissing') : tooLong(decision, L.decisionChars) ? t('specs.sources.add.tooLong', { max: L.decisionChars }) : null,
    reason: reason.trim() === '' ? t('specs.openPoints.checked.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null,
  }
  return (
    <Shell
      name={wrong ? 'wrong-assumption' : 'confirm-assumption'}
      title={t(wrong ? 'specs.openPoints.wrong.title' : question ? 'specs.openPoints.question.title' : 'specs.openPoints.confirm.title', { key: point.key })}
      intro={t(wrong ? 'specs.openPoints.wrong.intro' : question ? 'specs.openPoints.question.intro' : 'specs.openPoints.confirm.intro')}
      submit={t(wrong ? 'specs.openPoints.wrong.submit' : question ? 'specs.openPoints.question.submit' : 'specs.openPoints.confirm.submit')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!faults.decision && !faults.reason) void send({ outcome, decision: decision.trim(), reason: reason.trim() })
      }}
    >
      {wrong && point.assumed && (
        <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
          <span className="font-medium">{t('specs.openPoints.assumption.assumed')}</span>
          <span className="whitespace-pre-wrap wrap-anywhere" dir="auto">{point.assumed}</span>
        </div>
      )}
      <TextArea name="decision" label={t(wrong ? 'specs.openPoints.wrong.decision' : question ? 'specs.openPoints.question.answer' : 'specs.openPoints.decide.decision')} hint={t(wrong ? 'specs.openPoints.wrong.decisionHint' : question ? 'specs.openPoints.question.answerHint' : 'specs.openPoints.confirm.decisionHint')} value={decision} fault={tried ? faults.decision : null} busy={busy} autoFocus={wrong} onChange={setDecision} />
      <TextArea name="reason" label={t('specs.openPoints.checked.reason')} hint={t('specs.openPoints.checked.reasonHint')} value={reason} fault={tried ? faults.reason : null} busy={busy} autoFocus={!wrong && !question} onChange={setReason} />
    </Shell>
  )
}

/** **Dismiss** (a proposal needs no reason) and **Open again**. */
/** What dismissing a point means. Only a contradiction has sides to speak of. */
export const dismissIntroKey = (kind: OpenPoint['kind']): string =>
  kind === 'oddity' ? 'specs.oddities.dismiss.intro' : kind === 'assumption' ? 'specs.openPoints.dismiss.introAssumption' : 'specs.openPoints.dismiss.intro'

export function ReasonDialog({ outcome, point, alike, onClose, onSend, onDone }: DialogProps<Outcome> & Pick<AnswerProps, 'alike'> & { outcome: 'dismissed' | 'reopened' }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const too = useAnswered(outcome === 'dismissed' ? alike : undefined, () => 'dismissed', busy)
  // a proposal needs no reason; one that somebody accepted does
  const free = outcome === 'dismissed' && point.state === 'proposed' && too.chosen.every((p) => p.state === 'proposed')
  const fault = reason.trim() === '' ? (free ? null : t('specs.openPoints.reasonMissing')) : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null
  const again = outcome === 'reopened'
  return (
    <Shell
      name={again ? 'reopen-open-point' : 'dismiss-open-point'}
      title={t(again ? 'specs.openPoints.reopen.title' : 'specs.openPoints.dismiss.title', { key: point.key })}
      intro={t(again ? 'specs.openPoints.reopen.intro' : dismissIntroKey(point.kind))}
      submit={too.submit(t(again ? 'specs.openPoints.reopen.submit' : 'specs.openPoints.dismiss.submit'))}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (fault) return
        const why = reason.trim()
        void send(outcome === 'reopened' ? { outcome, reason: why } : { outcome, ...(why ? { reason: why } : {}), ...too.also })
      }}
    >
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t(free ? 'specs.sources.add.optional' : 'specs.openPoints.reasonHint')} value={reason} fault={tried ? fault : null} busy={busy} autoFocus onChange={setReason} />
      {too.fields}
    </Shell>
  )
}

export function EditDialog({ point, onClose, onSend, onDone }: DialogProps<TextChange>) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [title, setTitle] = useState(point.title)
  const [note, setNote] = useState(point.note ?? '')
  const assumption = point.kind === 'assumption'
  const [texts, setTexts] = useState<Record<AssumptionField, string>>({ assumed: point.assumed ?? '', howToCheck: point.howToCheck ?? '', ifWrong: point.ifWrong ?? '' })
  const [tried, setTried] = useState(false)
  const textFault = (field: AssumptionField) => (assumption && tooLong(texts[field], L.assumptionChars) ? t('specs.sources.add.tooLong', { max: L.assumptionChars }) : null)
  const faults = {
    title: title.trim() === '' ? t('specs.openPoints.add.titleMissing') : tooLong(title, L.titleChars) ? t('specs.sources.add.tooLong', { max: L.titleChars }) : null,
    note: tooLong(note, L.noteChars) ? t('specs.sources.add.tooLong', { max: L.noteChars }) : null,
  }
  return (
    <Shell
      name="edit-open-point"
      title={t('specs.openPoints.edit.title', { key: point.key })}
      intro={t('specs.openPoints.edit.intro')}
      submit={t('specs.openPoints.save')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (faults.title || faults.note || ASSUMPTION_FIELDS.some(textFault)) return
        void send({ title: title.trim().replace(/\s+/g, ' '), note: note.trim() || null, ...(assumption ? Object.fromEntries(ASSUMPTION_FIELDS.map((f) => [f, texts[f].trim() || null])) : {}) })
      }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.openPoints.add.title')}</label>
        <input id={id} dir="auto" autoFocus autoComplete="off" value={title} disabled={busy} aria-invalid={tried && faults.title ? true : undefined} aria-describedby={tried && faults.title ? `${id}-fault` : undefined} onChange={(e) => setTitle(e.target.value)} className={FIELD} data-point-title="" />
        {tried && faults.title && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{faults.title}</p>}
      </div>
      {assumption && ASSUMPTION_FIELDS.map((field) => <TextArea key={field} name={field} rows={2} label={t(ASSUMPTION_LABELS[field].label)} hint={t(ASSUMPTION_LABELS[field].hint)} value={texts[field]} fault={tried ? textFault(field) : null} busy={busy} onChange={(text) => setTexts((now) => ({ ...now, [field]: text }))} />)}
      <TextArea name="note" label={t('specs.openPoints.add.note')} hint={t('specs.openPoints.add.noteHint')} value={note} fault={tried ? faults.note : null} busy={busy} onChange={setNote} />
    </Shell>
  )
}
