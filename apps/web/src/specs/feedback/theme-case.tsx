/**
 * The **Business case** section of a theme's page (SCP-8): what the theme is worth, what it costs, and the decision.
 *
 * - Everyone who reads the theme reads the case; people who may triage start one, change it while it is open, and decide
 *   yes, no or later (with a date), always with a reason. A decided case is read only until someone opens it again with
 *   a new reason; every decision stays in the history.
 * - Each number says where it comes from: given, by an item or a person, or a guess. A case without an amount for its
 *   value, or without a way to measure it, says "Value not measurable yet".
 * - A yes offers **Create spec** (the case becomes the spec's introduction and first source), and asks once the theme
 *   shipped whether the promised value came true. A no offers a drafted answer to the people who asked: the person
 *   changes it and sends it themselves.
 * - Two people at once: the second one's words stay in the form, with the choice to save them over the other's or to take
 *   the case as it is.
 *
 * Every text is shown as text, never as HTML. While `specs.theme_cases` is off a case can be read and nothing changes it;
 * a theme without one shows no section then.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  createIdempotencyKey,
  THEME_CASE_COST_SIZES,
  THEME_CASE_LIMITS,
  THEME_CASE_OPEN_STATES,
  THEME_CASE_RESULTS,
  type ThemeCase,
  type ThemeCaseDetail,
  type ThemeCaseResultKind,
  type ThemeCaseState,
  type ThemeCaseTextField,
  type ThemeDetail,
} from '@nexgile/platform-client'
import { Check, Copy, Scale } from 'lucide-react'
import { unlessGone } from '../specs-errors'
import { formatDate, formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_PANEL } from '../components/specs-styles'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { compareCasesPath, feedbackPath } from '../paths'
import { requestTitle } from '../tests/draft-with-agent'
import {
  amountWords,
  basisWords,
  CASE_FIELD_KEYS,
  CASE_FIELD_ORDER,
  CASE_HINT_KEYS,
  CASE_STATE_KEYS,
  CHOICE_KEYS,
  choicesOf,
  caseProblem,
  charsOf,
  DECISION_KEYS,
  draftOf,
  fieldsOf,
  laterRange,
  noAnswerDraft,
  RESULT_KEYS,
  SIZE_KEYS,
  sourcePath,
  textMax,
  type CaseDraft,
  type CaseField,
  type CaseNumber,
  type CaseProblem,
  type CostKind,
  type DecisionChoice,
  type NumberDraft,
} from './case-model'
import { draftCaseShown, draftCaseWithAgent } from './draft-case'
import { FeedbackProblemNotice, SELECT, TEXTAREA } from './parts'

/** The date of a "later": a UTC day, whatever time zone the person is in. */
export const laterWords = (day: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC' })

export function CaseStateBadge({ state, laterOn }: { state: ThemeCaseState; laterOn?: string | null }) {
  const { t } = useTranslation()
  const tone = state === 'to_decide' ? 'border-accent/50 bg-accent/10' : state === 'no' ? 'border-border text-foreground/70' : 'border-border bg-foreground/[0.04]'
  return (
    <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${tone}`} data-case-state={state}>
      {state === 'later' && laterOn ? t('specs.cases.state.laterOn', { date: laterWords(laterOn) }) : t(CASE_STATE_KEYS[state])}
    </span>
  )
}

/** A number with where it comes from: "1,200 · Given by FB-12" (a link), "40 hours a month · Guess". */
export function CaseNumberView({ number, orgSlug, projectKey }: { number: CaseNumber; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const href = number.basis === 'given' ? sourcePath(orgSlug, projectKey, number.from) : null
  const words = basisWords(number, t)
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1" data-case-number="">
      <span className="min-w-0 break-words font-medium">{amountWords(number)}</span>
      <span className={`min-w-0 break-words rounded border px-1.5 text-label-sm ${number.basis === 'guess' ? 'border-dashed border-foreground/40' : 'border-border'}`} data-case-basis={number.basis}>
        {href ? <ShellLink href={href} className="underline underline-offset-2">{words}</ShellLink> : words}
      </span>
    </span>
  )
}

/** One field of a case as it is read; `empty` when it says nothing. */
export function CaseValue({ field, value, orgSlug, projectKey, empty }: { field: CaseField; value: ThemeCase; orgSlug: string; projectKey: string; empty: ReactNode }) {
  const { t } = useTranslation()
  const v = value[field]
  if (field === 'valueAmount' && !value.valueMeasurable) {
    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-2">
        {value.valueAmount && <CaseNumberView number={value.valueAmount} orgSlug={orgSlug} projectKey={projectKey} />}
        <span className="rounded-full border border-dashed border-foreground/40 px-2 py-0.5 text-label-sm" data-case-unmeasurable="">{t('specs.cases.unmeasurable')}</span>
      </span>
    )
  }
  if (v === null) return <>{empty}</>
  if (typeof v === 'string') return <span className="whitespace-pre-wrap break-words">{v}</span>
  if ('size' in v) return <span>{t(SIZE_KEYS[v.size])}</span>
  return <CaseNumberView number={v} orgSlug={orgSlug} projectKey={projectKey} />
}

type Mode = 'read' | 'edit' | 'decide' | 'result' | 'answer'

export interface ThemeCaseSectionProps {
  client: SpecsClient
  orgId: string
  projectId: string
  orgSlug: string
  projectKey: string
  theme: ThemeDetail
  canTriage: boolean
  /** The case as the server answered it (null: removed). */
  onCase(next: ThemeCaseDetail | null): void
  /** Read the theme again: the case changed in a way this page does not know. */
  onReload(): void
  onCreateSpec(): void
  /** A spec or a work item is being made from the page. */
  creating?: boolean
}

export function ThemeCaseSection(props: ThemeCaseSectionProps) {
  const { client, orgId, projectId, orgSlug, projectKey, theme, canTriage } = props
  const { t } = useTranslation()
  const id = useId()
  const c = theme.case
  const [mode, setMode] = useState<Mode>('read')
  // the case the open form began with: the page may read the theme again meanwhile (the agent's draft was applied), and
  // saving then says that the case changed instead of writing over it
  const [base, setBase] = useState<ThemeCaseDetail | null>(c)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CaseProblem | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const write = canTriage && theme.casesOn

  // `#case`: the notifications and the Compare page lead here
  useEffect(() => {
    if (window.location.hash !== '#case') return
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [])

  if (!c && !theme.casesOn) return null

  const params = { orgId, themeId: theme.id }
  /**
   * Closes a form: the focus goes back to the section, which the button that opened it may have left. The form is longer
   * than the case, so without the scroll its Save button would leave the reader far below the case.
   */
  const close = () => {
    setMode('read')
    setProblem(null)
    heading.current?.scrollIntoView({ block: 'nearest' })
    heading.current?.focus({ preventScroll: true })
  }
  const open = (next: Mode) => {
    setProblem(null)
    setBase(c)
    setMode(next)
  }
  async function send(call: () => Promise<ThemeCaseDetail | null>) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      props.onCase(await call())
      close()
    } catch (error) {
      const found = caseProblem(error)
      setProblem(found)
      // the case, or the theme with it, went away in another window: show what there is
      if (found.gone) props.onReload()
    } finally {
      setBusy(false)
    }
  }

  const isOpen = c !== null && c.decision === null
  const canRemove = write && isOpen && c.decisions.length === 0
  return (
    <section id="case" className={`${SPECS_PANEL} flex min-w-0 scroll-mt-20 flex-col gap-3 p-4 sm:p-5`} aria-labelledby={`${id}-heading`} data-theme-case={c?.state ?? 'none'}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-heading`} ref={heading} tabIndex={-1} className={`${SPECS_HEADING} scroll-my-20 outline-none`}><Scale aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.cases.heading')}</h3>
        {c && <CaseStateBadge state={c.state} laterOn={c.laterOn} />}
        {c && <ShellLink href={compareCasesPath(orgSlug, projectKey)} className="text-label-sm underline underline-offset-2" data-case-compare="">{t('specs.cases.compareLink')}</ShellLink>}
      </div>

      {mode === 'edit' ? (
        <CaseForm
          initial={base}
          busy={busy}
          problem={problem}
          onCancel={close}
          onSave={(draft, over) => {
            const found = fieldsOf(draft)
            if ('problem' in found) return setProblem(found.problem)
            const updatedAt = over !== undefined ? over : (base?.updatedAt ?? null)
            const asked = { state: draft.state, ...found.fields }
            void send(() => sendUnlessSo<ThemeCaseDetail>(asked, async () => (await client.call('specs.themeCases.save', { params, body: { ...asked, updatedAt } })).case, async (current) => current as ThemeCaseDetail))
          }}
          onReload={() => {
            close()
            props.onReload()
          }}
        />
      ) : (
        <>
          {!c ? (
            <p className="text-label-sm text-foreground/70" data-case-empty="">{write ? t('specs.cases.empty') : t('specs.cases.emptyRead')}</p>
          ) : (
            <>
              {c.decision && <DecisionBox c={c} />}
              <dl className="grid grid-cols-[11rem_1fr] gap-x-3 gap-y-2 text-label-sm max-md:grid-cols-1 max-md:gap-y-1">
                {CASE_FIELD_ORDER.map((field) => (
                  <div key={field} className="contents" data-case-field={field}>
                    <dt className="font-medium max-md:mt-1">{t(CASE_FIELD_KEYS[field])}</dt>
                    <dd className="min-w-0 break-words">
                      <CaseValue field={field} value={c} orgSlug={orgSlug} projectKey={projectKey} empty={<span className="text-foreground/70">{t('specs.cases.notWritten')}</span>} />
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}

          {mode === 'read' && problem && <FeedbackProblemNotice problem={asNotice(problem)} />}

          {write && mode === 'read' && (
            <div className="flex flex-wrap gap-2" data-case-actions="">
              {!c && <PrimaryButton onClick={() => open('edit')} disabled={busy} data-case-start="">{t('specs.cases.start')}</PrimaryButton>}
              {isOpen && <PrimaryButton onClick={() => open('decide')} disabled={busy} data-case-decide="">{t('specs.cases.decide')}</PrimaryButton>}
              {c?.state === 'yes' && (
                <PrimaryButton onClick={props.onCreateSpec} disabled={busy || props.creating} data-case-create-spec="">{t('specs.feedback.theme.createSpec')}</PrimaryButton>
              )}
              {c?.state === 'no' && <PrimaryButton onClick={() => open('answer')} disabled={busy} data-case-answer="">{t('specs.cases.answer.open')}</PrimaryButton>}
              {isOpen && <SecondaryButton onClick={() => open('edit')} disabled={busy} data-case-edit="">{t('specs.cases.edit')}</SecondaryButton>}
              {c && !isOpen && <SecondaryButton onClick={() => open('decide')} disabled={busy} data-case-change-decision="">{t('specs.cases.changeDecision')}</SecondaryButton>}
              {(!c || isOpen) && draftCaseShown(orgId) && (
                <SecondaryButton
                  disabled={busy}
                  onClick={(event) => void draftCaseWithAgent({ orgId, projectId, client, from: event.currentTarget, request: t('specs.cases.agentRequest', { theme: theme.key, title: requestTitle(theme.title) }) }).catch(() => undefined)}
                  data-case-draft=""
                >
                  {t('specs.cases.draftWithAgent')}
                </SecondaryButton>
              )}
              {canRemove && <RemoveCase busy={busy} onRemove={() => void send(async () => unlessGone(client.call('specs.themeCases.remove', { params })).then(() => null))} />}
            </div>
          )}
          {write && mode === 'read' && c?.state === 'yes' && <p className="text-label-sm text-foreground/70">{t('specs.cases.createSpecHint')}</p>}

          {mode === 'decide' && c && (
            <DecideForm
              c={c}
              busy={busy}
              problem={problem}
              onCancel={close}
              onReload={() => {
                close()
                props.onReload()
              }}
              onDecide={(body) => void send(async () => (await client.call('specs.themeCases.decide', { params, body: { ...body, updatedAt: c.updatedAt } }, { idempotencyKey: createIdempotencyKey() })).case)}
            />
          )}

          {mode === 'answer' && c && <NoAnswer theme={theme} c={c} inboxHref={feedbackPath(orgSlug, projectKey, `?theme=${theme.id}`)} onClose={close} />}

          {c && (c.resultDue || c.result) && (
            <ResultBox
              c={c}
              write={write}
              busy={busy}
              problem={mode === 'result' ? problem : null}
              asking={mode === 'result'}
              onAsk={() => open('result')}
              onCancel={close}
              onAnswer={(body) => void send(async () => (await client.call('specs.themeCases.result', { params, body })).case)}
            />
          )}

          {c && c.decisions.length > 0 && <History c={c} />}
        </>
      )}
    </section>
  )
}

/** A problem without a field of its own, as the pages' notice takes it. */
function asNotice(problem: CaseProblem) {
  const { field: _field, current: _current, ...rest } = problem
  return rest
}

function DecisionBox({ c }: { c: ThemeCaseDetail }) {
  const { t } = useTranslation()
  const d = c.decision!
  return (
    <div className="flex flex-col gap-1 rounded-md bg-foreground/[0.04] p-3 text-label-sm" data-case-decision={d.decision}>
      <p className="font-medium">{t(DECISION_KEYS[d.decision], { name: d.decidedByName ?? t('specs.feedback.item.deletedUser'), date: d.laterOn ? laterWords(d.laterOn) : '' })}</p>
      {d.reason && <p className="whitespace-pre-wrap break-words" data-case-reason="">{d.reason}</p>}
      <p className="text-foreground/70">{formatDateTime(d.decidedAt)}</p>
    </div>
  )
}

/** Every decision, newest first: a changed one stays with its reason. */
function History({ c }: { c: ThemeCaseDetail }) {
  const { t } = useTranslation()
  return (
    <details className="text-label-sm" data-case-history="">
      <summary className="w-fit cursor-pointer rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.cases.history.heading', { count: c.decisions.length })}</summary>
      <ol className="mt-2 flex flex-col gap-2">
        {c.decisions.map((d) => (
          <li key={d.id} className="flex flex-col gap-0.5 border-l-2 border-border pl-3" data-case-history-entry={d.decision}>
            <span>{t(DECISION_KEYS[d.decision], { name: d.decidedByName ?? t('specs.feedback.item.deletedUser'), date: d.laterOn ? laterWords(d.laterOn) : '' })}</span>
            {d.reason && <span className="whitespace-pre-wrap break-words">{d.reason}</span>}
            <span className="text-foreground/70">{formatDateTime(d.decidedAt)}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

/** Removing asks once more, in place: a case nobody decided about has no history to keep. */
function RemoveCase({ busy, onRemove }: { busy: boolean; onRemove(): void }) {
  const { t } = useTranslation()
  const [asked, setAsked] = useState(false)
  if (!asked) return <SecondaryButton disabled={busy} onClick={() => setAsked(true)} data-case-remove="">{t('specs.cases.remove')}</SecondaryButton>
  return (
    <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.cases.removeAsk')}>
      <span className="text-label-sm">{t('specs.cases.removeAsk')}</span>
      <SecondaryButton autoFocus disabled={busy} onClick={onRemove} data-case-remove-confirm="">{t('specs.cases.removeConfirm')}</SecondaryButton>
      <SecondaryButton disabled={busy} onClick={() => setAsked(false)}>{t('specs.feedback.new.cancel')}</SecondaryButton>
    </span>
  )
}

/** The sentence under a field. */
function FieldError({ id, problem, field }: { id: string; problem: CaseProblem | null; field: NonNullable<CaseProblem['field']> }) {
  const { t } = useTranslation()
  if (problem?.field !== field) return null
  return <p id={`${id}-${field}-error`} className="text-label-sm text-destructive" data-case-error={field}>{t(problem.key, problem.values)}</p>
}

const errorProps = (id: string, problem: CaseProblem | null, field: NonNullable<CaseProblem['field']>, hint?: string) => ({
  'aria-invalid': problem?.field === field ? true : undefined,
  'aria-describedby': [hint, problem?.field === field ? `${id}-${field}-error` : null].filter(Boolean).join(' ') || undefined,
})

const INPUT = `${SELECT} w-full`

/** The two choices after "someone else changed this case": the person's words are still in the form. */
function ConflictChoice({ problem, busy, onReload, onOver }: { problem: CaseProblem | null; busy: boolean; onReload(): void; onOver?: (updatedAt: string | null) => void }) {
  const { t } = useTranslation()
  if (!problem?.conflict) return null
  const current = problem.current
  // over a case that was decided meanwhile nothing can be saved
  const over = onOver && problem.key === 'specs.cases.errors.conflict' && !current?.decision
  return (
    <div className="flex flex-col items-start gap-2" data-case-conflict="">
      <Notice>{t(current?.decision ? 'specs.cases.errors.decided' : problem.key)}</Notice>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton disabled={busy} onClick={onReload} data-case-conflict-reload="">{t('specs.cases.conflict.reload')}</SecondaryButton>
        {over && <SecondaryButton disabled={busy} onClick={() => onOver(current?.updatedAt ?? null)} data-case-conflict-over="">{t('specs.cases.conflict.over')}</SecondaryButton>}
      </div>
    </div>
  )
}

function CaseForm({ initial, busy, problem, onSave, onCancel, onReload }: { initial: ThemeCaseDetail | null; busy: boolean; problem: CaseProblem | null; onSave(draft: CaseDraft, over?: string | null): void; onCancel(): void; onReload(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const [draft, setDraft] = useState<CaseDraft>(() => draftOf(initial))
  const [local, setLocal] = useState<CaseProblem | null>(null)
  const shown = local ?? problem
  const set = (patch: Partial<CaseDraft>) => setDraft((d) => ({ ...d, ...patch }))
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('select, textarea')?.focus()
  }, [])
  // the field a refusal names gets the focus, so its sentence is heard
  useEffect(() => {
    if (shown?.field) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [shown])

  const textField = (field: ThemeCaseTextField, rows: number) => {
    const used = charsOf(draft[field])
    const max = textMax(field)
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{t(CASE_FIELD_KEYS[field])}</label>
        <p id={`${id}-${field}-hint`} className="text-label-sm text-foreground/70">{t(CASE_HINT_KEYS[field])}</p>
        <textarea
          id={`${id}-${field}`}
          name={field}
          rows={rows}
          value={draft[field]}
          onChange={(event) => set({ [field]: event.target.value })}
          className={`${TEXTAREA} ${shown?.field === field ? 'border-destructive' : 'border-border'}`}
          {...errorProps(id, shown, field, `${id}-${field}-hint`)}
        />
        {used > max * 0.9 && <p className={`text-label-sm ${used > max ? 'text-destructive' : 'text-foreground/70'}`}>{t('specs.cases.used', { used: formatNumber(used), max: formatNumber(max) })}</p>}
        <FieldError id={id} problem={shown} field={field} />
      </div>
    )
  }

  const numberFields = (field: 'people' | 'valueAmount' | 'cost') => {
    const n = draft[field]
    const change = (patch: Partial<NumberDraft>) => set({ [field]: { ...n, ...patch } })
    return (
      <div className="flex flex-col gap-1.5" role="group" aria-label={t(CASE_FIELD_KEYS[field])} data-case-number-field={field}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-32 flex-col gap-1">
            <label htmlFor={`${id}-${field}-amount`} className="text-label-sm font-medium">{field === 'people' ? t(CASE_FIELD_KEYS.people) : t('specs.cases.number.amount')}</label>
            <input id={`${id}-${field}-amount`} type="number" inputMode={field === 'people' ? 'numeric' : 'decimal'} min={0} step={field === 'people' ? 1 : 'any'} value={n.amount} onChange={(event) => change({ amount: event.target.value })} className={INPUT} {...errorProps(id, shown, field)} />
          </div>
          {field !== 'people' && (
            <div className="flex w-44 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-${field}-unit`} className="text-label-sm font-medium">{t('specs.cases.number.unit')}</label>
              <input id={`${id}-${field}-unit`} value={n.unit} maxLength={THEME_CASE_LIMITS.unitChars} autoComplete="off" placeholder={t(field === 'cost' ? 'specs.cases.number.costUnitHint' : 'specs.cases.number.valueUnitHint')} onChange={(event) => change({ unit: event.target.value })} className={INPUT} />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-${field}-basis`} className="text-label-sm font-medium">{t('specs.cases.number.basis')}</label>
            <select id={`${id}-${field}-basis`} value={n.basis} onChange={(event) => change({ basis: event.target.value as NumberDraft['basis'] })} className={INPUT}>
              <option value="guess">{t('specs.cases.basis.guess')}</option>
              <option value="given">{t('specs.cases.basis.given')}</option>
            </select>
          </div>
          {n.basis === 'given' && (
            <div className="flex w-52 max-w-full flex-col gap-1">
              <label htmlFor={`${id}-${field}-from`} className="text-label-sm font-medium">{t('specs.cases.number.from')}</label>
              <input id={`${id}-${field}-from`} value={n.from} maxLength={THEME_CASE_LIMITS.fromChars} autoComplete="off" placeholder={t('specs.cases.number.fromHint')} onChange={(event) => change({ from: event.target.value })} className={INPUT} />
            </div>
          )}
        </div>
        <FieldError id={id} problem={shown} field={field} />
      </div>
    )
  }

  return (
    <form
      ref={form}
      noValidate
      aria-busy={busy}
      className="flex flex-col gap-4"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        // what a number field holds that is no number reads as empty: it must not be lost without a word
        const bad = [...event.currentTarget.elements].find((e): e is HTMLInputElement => e instanceof HTMLInputElement && e.validity.badInput)
        if (bad) return setLocal({ key: 'specs.cases.errors.number', field: (['people', 'valueAmount', 'cost'] as const).find((f) => bad.id === `${id}-${f}-amount`) ?? 'people' })
        setLocal(null)
        onSave(draft)
      }}
      data-case-form=""
    >
      <div className="flex w-fit flex-col gap-1">
        <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('specs.cases.field.state')}</label>
        <select id={`${id}-state`} value={draft.state} onChange={(event) => set({ state: event.target.value as CaseDraft['state'] })} className={SELECT} data-case-set-state="">
          {THEME_CASE_OPEN_STATES.map((s) => <option key={s} value={s}>{t(CASE_STATE_KEYS[s])}</option>)}
        </select>
      </div>
      {textField('problem', 3)}
      {textField('audience', 2)}
      {numberFields('people')}
      {textField('value', 3)}
      <div className="flex flex-col gap-1.5">
        <p className="text-label-sm font-medium">{t(CASE_FIELD_KEYS.valueAmount)}</p>
        {numberFields('valueAmount')}
      </div>
      {textField('measure', 2)}
      <div className="flex flex-col gap-2">
        <div className="flex w-fit flex-col gap-1">
          <label htmlFor={`${id}-cost-kind`} className="text-label-sm font-medium">{t(CASE_FIELD_KEYS.cost)}</label>
          <select id={`${id}-cost-kind`} value={draft.costKind} onChange={(event) => set({ costKind: event.target.value as CostKind })} className={SELECT} data-case-cost-kind="">
            <option value="">{t('specs.cases.notWritten')}</option>
            {THEME_CASE_COST_SIZES.map((s) => <option key={s} value={s}>{t(SIZE_KEYS[s])}</option>)}
            <option value="amount">{t('specs.cases.size.amount')}</option>
          </select>
        </div>
        {draft.costKind === 'amount' && numberFields('cost')}
      </div>
      {textField('risks', 3)}
      {textField('doNothing', 2)}
      <ConflictChoice problem={shown} busy={busy} onReload={onReload} onOver={(updatedAt) => onSave(draft, updatedAt)} />
      {shown && !shown.field && !shown.conflict && <FeedbackProblemNotice problem={asNotice(shown)} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-case-save="">{busy ? t('specs.feedback.theme.saving') : t('specs.feedback.theme.save')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy} data-case-cancel="">{t('specs.feedback.new.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

function DecideForm({ c, busy, problem, onDecide, onCancel, onReload }: { c: ThemeCaseDetail; busy: boolean; problem: CaseProblem | null; onDecide(body: { decision: DecisionChoice; reason: string; laterOn?: string }): void; onCancel(): void; onReload(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const [choice, setChoice] = useState<DecisionChoice | null>(null)
  const [reason, setReason] = useState('')
  const [laterOn, setLaterOn] = useState('')
  const [local, setLocal] = useState<CaseProblem | null>(null)
  const shown = local ?? problem
  const choices = choicesOf(c)
  const range = laterRange()
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input')?.focus()
  }, [])
  useEffect(() => {
    if (shown?.field) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [shown])
  return (
    <form
      ref={form}
      noValidate
      aria-busy={busy}
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        const text = reason.trim()
        if (!choice) return setLocal({ key: 'specs.cases.errors.choose', field: 'decision' })
        if (choice === 'later' && (!laterOn || laterOn < range.min || laterOn > range.max)) return setLocal({ key: 'specs.cases.errors.laterOn', field: 'laterOn' })
        if (!text) return setLocal({ key: 'specs.cases.errors.reasonMissing', field: 'reason' })
        if (charsOf(text) > THEME_CASE_LIMITS.reasonChars) return setLocal({ key: 'specs.feedback.errors.maxChars', values: { max: formatNumber(THEME_CASE_LIMITS.reasonChars) }, field: 'reason' })
        setLocal(null)
        onDecide({ decision: choice, reason: text, ...(choice === 'later' ? { laterOn } : {}) })
      }}
      data-case-decide-form=""
    >
      <fieldset className="flex flex-col gap-2" {...(shown?.field === 'decision' ? { 'aria-describedby': `${id}-decision-error` } : {})}>
        <legend className="mb-1 text-label-sm font-medium">{t(c.decision ? 'specs.cases.decideForm.change' : 'specs.cases.decideForm.legend')}</legend>
        {choices.map((x) => (
          <label key={x} className="flex w-fit items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-decision`} value={x} checked={choice === x} onChange={() => setChoice(x)} className="mt-0.5" {...(shown?.field === 'decision' ? { 'aria-invalid': true } : {})} data-case-choice={x} />
            <span>{t(x === 'later' && c.state === 'later' ? 'specs.cases.decideForm.laterAgain' : CHOICE_KEYS[x])}</span>
          </label>
        ))}
        <FieldError id={id} problem={shown} field="decision" />
      </fieldset>
      {choice === 'later' && (
        <div className="flex w-fit flex-col gap-1">
          <label htmlFor={`${id}-laterOn`} className="text-label-sm font-medium">{t('specs.cases.decideForm.laterOn')}</label>
          <input id={`${id}-laterOn`} type="date" min={range.min} max={range.max} value={laterOn} onChange={(event) => setLaterOn(event.target.value)} className={SELECT} {...errorProps(id, shown, 'laterOn')} data-case-later-on="" />
          <FieldError id={id} problem={shown} field="laterOn" />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t(c.decisions.some((d) => d.reason) ? 'specs.cases.decideForm.newReason' : 'specs.cases.decideForm.reason')}</label>
        <textarea id={`${id}-reason`} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={`${TEXTAREA} ${shown?.field === 'reason' ? 'border-destructive' : 'border-border'}`} {...errorProps(id, shown, 'reason')} data-case-reason-input="" />
        <FieldError id={id} problem={shown} field="reason" />
      </div>
      <ConflictChoice problem={shown} busy={busy} onReload={onReload} />
      {shown && !shown.field && !shown.conflict && <FeedbackProblemNotice problem={asNotice(shown)} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-case-decide-save="">{busy ? t('specs.feedback.theme.saving') : t('specs.cases.decideForm.save')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** After the theme shipped: whether what the case promised came true. */
function ResultBox({ c, write, busy, problem, asking, onAsk, onCancel, onAnswer }: { c: ThemeCaseDetail; write: boolean; busy: boolean; problem: CaseProblem | null; asking: boolean; onAsk(): void; onCancel(): void; onAnswer(body: { result: ThemeCaseResultKind; note: string | null }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [result, setResult] = useState<ThemeCaseResultKind | null>(c.result?.result ?? null)
  const [note, setNote] = useState(c.result?.note ?? '')
  const [local, setLocal] = useState<CaseProblem | null>(null)
  const shown = local ?? problem
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3 text-label-sm" data-case-result={c.result?.result ?? 'due'}>
      <h4 className="font-semibold">{t('specs.cases.result.heading')}</h4>
      {!asking ? (
        <>
          {c.result ? (
            <>
              <p>{t('specs.cases.result.said', { result: t(RESULT_KEYS[c.result.result]), name: c.result.byName ?? t('specs.feedback.item.deletedUser'), date: formatDate(c.result.at) })}</p>
              {c.result.note && <p className="whitespace-pre-wrap break-words">{c.result.note}</p>}
            </>
          ) : (
            <p className="text-foreground/70">{t('specs.cases.result.open')}</p>
          )}
          {write && <SecondaryButton className="w-fit" disabled={busy} onClick={onAsk} data-case-result-open="">{t(c.result ? 'specs.cases.result.change' : 'specs.cases.result.answer')}</SecondaryButton>}
        </>
      ) : (
        <form
          noValidate
          aria-busy={busy}
          className="flex flex-col gap-3"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            if (!result) return setLocal({ key: 'specs.cases.errors.choose', field: 'decision' })
            if (charsOf(note.trim()) > THEME_CASE_LIMITS.reasonChars) return setLocal({ key: 'specs.feedback.errors.maxChars', values: { max: formatNumber(THEME_CASE_LIMITS.reasonChars) }, field: 'note' })
            setLocal(null)
            onAnswer({ result, note: note.trim() || null })
          }}
          data-case-result-form=""
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{t('specs.cases.result.question')}</legend>
            {THEME_CASE_RESULTS.map((r, i) => (
              <label key={r} className="flex w-fit items-center gap-2">
                <input type="radio" name={`${id}-result`} value={r} checked={result === r} autoFocus={result === r || (result === null && i === 0)} onChange={() => setResult(r)} data-case-result-choice={r} />
                <span>{t(RESULT_KEYS[r])}</span>
              </label>
            ))}
            <FieldError id={id} problem={shown} field="decision" />
          </fieldset>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-note`} className="font-medium">{t('specs.cases.result.note')}</label>
            <textarea id={`${id}-note`} rows={2} value={note} onChange={(event) => setNote(event.target.value)} className={`${TEXTAREA} ${shown?.field === 'note' ? 'border-destructive' : 'border-border'}`} {...errorProps(id, shown, 'note')} data-case-result-note="" />
            <FieldError id={id} problem={shown} field="note" />
          </div>
          {shown && !shown.field && <FeedbackProblemNotice problem={asNotice(shown)} />}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-case-result-save="">{busy ? t('specs.feedback.theme.saving') : t('specs.feedback.theme.save')}</PrimaryButton>
            <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
    </div>
  )
}

/** A drafted answer to the people who asked: to change and to send by hand. The app never sends it. */
function NoAnswer({ theme, c, inboxHref, onClose }: { theme: ThemeDetail; c: ThemeCaseDetail; inboxHref: string; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(() => noAnswerDraft(theme, c, t))
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  useEffect(() => {
    area.current?.focus()
  }, [])
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3 text-label-sm" data-case-answer-draft="">
      <label htmlFor={`${id}-answer`} className="font-medium">{t('specs.cases.answer.label')}</label>
      <p id={`${id}-answer-hint`} className="text-foreground/70">{t('specs.cases.answer.hint')}</p>
      <textarea
        id={`${id}-answer`}
        ref={area}
        rows={9}
        value={text}
        aria-describedby={`${id}-answer-hint`}
        onChange={(event) => {
          setText(event.target.value)
          setCopied(null)
        }}
        className={`${TEXTAREA} border-border`}
        data-case-answer-text=""
      />
      {theme.counts.total > 0 && (
        <p>
          <ShellLink href={inboxHref} className="underline underline-offset-2" data-case-answer-people="">{t('specs.cases.answer.people', { count: theme.counts.total })}</ShellLink>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton
          className="gap-2"
          onClick={() => {
            const failed = () => {
              setCopied('failed')
              area.current?.select()
            }
            if (!navigator.clipboard) return failed()
            void navigator.clipboard.writeText(text).then(() => setCopied('yes'), failed)
          }}
          data-case-answer-copy=""
        >
          {copied === 'yes' ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <Copy aria-hidden="true" className="size-4 shrink-0" />}
          {t('specs.cases.answer.copy')}
        </PrimaryButton>
        <SecondaryButton onClick={onClose}>{t('specs.cases.answer.close')}</SecondaryButton>
        <span aria-live="polite">{copied === 'yes' ? t('specs.cases.answer.copied') : copied === 'failed' ? t('specs.cases.answer.copyFailed') : ''}</span>
      </div>
    </div>
  )
}
