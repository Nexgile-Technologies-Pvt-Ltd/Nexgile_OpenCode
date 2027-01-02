/**
 * OLD-5: one rule of a sample, for a person who knows the matter: its words in large letters, the lines of code it was read in and what
 * calls them, and what the old handbook says of it. Five buttons grade it, also the keys 1 to 5. **Nearly** and **The handbook is right**
 * open a field with what is right. The parent gives each rule its own card (`key`), so nothing typed for one is sent for another.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RULE_GRADES, RULE_SAMPLE_LIMITS, type CodeUsesAnswer, type GradeRuleBody, type OldSpecsOfRule, type RequirementSourceCode, type RuleGrade, type RuleToGrade } from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { useFlag } from '../../shell/flags'
import { nameProps } from '../../shell/display'
import { ChangedWords, wordings } from '../components/ChangedWords'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { UsesPanel, usesOfCode, type UsesPlace } from '../code-uses/UsesPanel'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { HandbookOfRule } from '../old-specs/RuleHandbook'
import { featurePath } from '../paths'
import { isAnswering, SETTLE_MS } from '../rule-checks/keys'
import { changesRule, correctionOf } from '../rule-checks/model'
import { CodePlaces, codePlacesOf } from '../rule-checks/RuleCode'
import { specsProblem } from '../specs-errors'
import { firstWords, GRADE_KEYS, GRADED_KEYS, gradeOfKey, isWritten, type SampleProblem, type WrittenGrade } from './model'

export interface GradeCardProps {
  rule: RuleToGrade
  /** Rules to grade, by what is known now. */
  size: number
  /** Of them, those that the person can be given now, this one too; null: not said. */
  left: number | null
  client: SpecsClient
  place: UsesPlace
  keysOn: boolean
  /** An answer is on its way. */
  busy: boolean
  problem: SampleProblem | null
  /** Puts the focus on the rule when it appears. */
  focus: boolean
  /** What the person said before, when they change it; the way back to it. */
  before: { answer: RuleGrade; right: string | null; onKeep(): void } | null
  /** What was begun here before the person changed the answer about another rule. */
  begun?: GradeForm | undefined
  /** What is being written; null: nothing. */
  onForm?(form: GradeForm | null): void
  onGrade(body: GradeRuleBody): void
}

/** At most so many callers have their name in the line. */
const NAMED = 2

/** "Called by PCLM100 and the night job": quietly, where the code graph answers at once. Else a person can open it, and wake the graph. */
function CalledBy({ client, place, code }: { client: SpecsClient; place: UsesPlace; code: RequirementSourceCode }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const uses = usesOfCode(code)
  const isOn = useFlag('cloud.code_graph', place.orgId) && uses?.repository != null
  const { state } = useLoaded<CodeUsesAnswer | null>(`called-by:${isOn}:${uses?.repository}:${uses?.name}:${uses?.file}`, () =>
    isOn ? client.call('specs.codeUses.get', { params: { orgId: place.orgId, projectId: place.projectId }, query: { repository: uses!.repository!, symbol: uses!.name, ...(uses!.file ? { match: uses!.file } : {}), steps: 1, tests: 'false' } }) : Promise.resolve(null),
  )
  if (!isOn) return null
  if (state.status === 'loading') return <div data-answer-waits="" />
  const answer = state.status === 'ready' && state.data?.state === 'answered' && state.data.target !== null ? state.data : null
  const panel = <UsesPanel place={place} client={client} name={uses!.name} repository={uses!.repository} file={uses!.file} heading="h4" />
  if (!answer) return panel
  const names = [...new Set(answer.uses.filter((u) => u.how === 'calls' || u.how === 'runs').map((u) => u.name))]
  if (names.length === 0) {
    // a file has no callers, and a constant is read: neither is code that nothing uses
    if (answer.total > 0 || answer.target?.what === 'file') return panel
    return <p className="text-foreground/70" data-grade-called="0">{t('specs.ruleSamples.card.calledByNone')}</p>
  }
  const more = names.length - NAMED
  const shown = more > 0 ? [...names.slice(0, NAMED), t('specs.ruleSamples.card.calledByMore', { count: more, number: formatNumber(more, { locale }) })] : names
  return <p className="min-w-0 text-foreground/70 wrap-anywhere" data-grade-called={names.length}>{t('specs.ruleSamples.card.calledBy', { names: formatList(shown, { locale }) })}</p>
}

function InTheCode({ client, place, rule }: { client: SpecsClient; place: UsesPlace; rule: RuleToGrade }) {
  const { t } = useTranslation()
  const { feature, ref } = rule
  const { state, reload, refresh } = useLoaded(`grade-code:${rule.id}`, () => (feature && ref && rule.now !== 'gone' ? client.call('specs.sources.list', { params: { orgId: place.orgId, documentId: feature.id }, query: { anchor: ref } }).then((s) => s.items) : Promise.resolve([])))
  useProjectEventsOf(place.orgId, place.projectId, (event) => changesRule(event, feature?.id), refresh)
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-grade-code="">
      <h3 className="font-medium">{t('specs.oldSpecs.difference.inCode')}</h3>
      {rule.now === 'code' && <p className="min-w-0 wrap-anywhere" data-grade-code-changed="">{t('specs.ruleSamples.card.codeChanged')}</p>}
      {state.status === 'loading' ? (
        <SkeletonRows rows={2} label={t('specs.ruleChecks.card.codeLoading')} />
      ) : state.status === 'error' ? (
        <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />
      ) : (
        <>
          <CodePlaces sources={state.data} />
          {codePlacesOf(state.data).slice(0, 1).map((s) => <CalledBy key={s.id} client={client} place={place} code={s.code!} />)}
        </>
      )}
    </section>
  )
}

/** The words that go with a grade, as they are written. */
export interface GradeForm {
  answer: WrittenGrade
  right: string
}

export function GradeCard({ rule, size, left, client, place, keysOn, busy, problem, focus, before, begun, onForm, onGrade }: GradeCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const appeared = useRef(Date.now())
  const [form, setForm] = useState<GradeForm | null>(begun ?? null)
  useEffect(() => onForm?.(form), [onForm, form])
  const handbook = useLoaded<OldSpecsOfRule | null>(`grade-handbook:${rule.id}`, () => (rule.ruleId ? client.call('specs.oldSpecs.ofRule', { params: { orgId: place.orgId, projectId: place.projectId, ruleId: rule.ruleId } }) : Promise.resolve(null)))
  const said = handbook.state.status === 'ready' ? handbook.state.data : null
  const other = rule.nowText ?? rule.newWords
  const words = useMemo(() => (other === null ? null : wordings(rule.text, other)), [rule.text, other])

  useEffect(() => {
    if (focus) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the rule appears
  }, [])

  // what it stands on is another one now: as new to the reader as another rule
  useEffect(() => {
    appeared.current = Date.now()
  }, [rule.now, other])

  const choose = (answer: RuleGrade) => {
    // the second half of a double click or a key pressed twice is about the rule that was here before
    if (busy || Date.now() - appeared.current < SETTLE_MS) return
    if (isWritten(answer)) setForm({ answer, right: before?.answer === answer && before.right !== null ? before.right : firstWords(answer, rule, said) })
    else onGrade({ answer })
  }
  const latest = useRef(choose)
  latest.current = choose
  const isWriting = form !== null
  useEffect(() => {
    if (!keysOn || isWriting) return
    const onKey = (event: KeyboardEvent) => {
      const answer = gradeOfKey(event.key)
      if (!answer || !isAnswering(event)) return
      event.preventDefault()
      latest.current(answer)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [keysOn, isWriting])
  const close = () => {
    const from = form?.answer
    setForm(null)
    // the buttons are back: the focus goes to the one that opened the form
    requestAnimationFrame(() => buttons.current?.querySelector<HTMLElement>(`[data-grade="${from}"]`)?.focus())
  }
  // a grade does something in the project only while the rule has the words that are graded
  const confirms = rule.now === 'same' || rule.now === 'code'
  const hasHandbook = handbook.state.status === 'error' || said?.looked === true
  return (
    <article className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} aria-labelledby={`${id}-rule`} aria-busy={busy || undefined} data-grade-rule={rule.id} data-grade-place={rule.place}>
      <header className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="min-w-0 text-label-lg font-semibold wrap-anywhere" id={`${id}-title`}>{rule.ref ? t('specs.ruleSamples.card.title', { rule: rule.ref }) : t('specs.ruleSamples.card.titleOnly')}</p>
          <p className="shrink-0 text-label-sm text-foreground/70 tabular-nums" data-grade-of={size}>{t('specs.ruleSamples.card.of', { place: formatNumber(rule.place, { locale }), size: formatNumber(Math.max(size, rule.place), { locale }) })}{left !== null && <span data-grade-left={left}> · {t('specs.ruleSamples.card.leftForYou', { count: left, number: formatNumber(left, { locale }) })}</span>}</p>
        </div>
        <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">
          {rule.feature ? <ShellLink href={featurePath(place.orgSlug, place.projectKey, rule.feature.name)} className={SPECS_LINK}><span {...nameProps(rule.feature.title, 160)} dir="auto" /></ShellLink> : <span dir="auto">{rule.title}</span>}
          {rule.heading && <span dir="auto"> · {rule.heading}</span>}
        </p>
      </header>
      {before && (
        <p className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm wrap-anywhere" data-grade-before={before.answer}>{t('specs.ruleSamples.card.changing', { answer: t(GRADED_KEYS[before.answer]) })}</p>
      )}
      <h3 ref={heading} id={`${id}-rule`} tabIndex={-1} aria-describedby={`${id}-title`} className="min-w-0 rounded-sm text-xl leading-snug font-medium wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" dir="auto" data-grade-text="">{ruleWords(rule.text)}</h3>
      {rule.now === 'words' && words && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-grade-now="words">
          <p className="font-medium">{t('specs.ruleSamples.card.wordsChanged')}</p>
          <p className="min-w-0 wrap-anywhere">{t('specs.ruleSamples.card.wordsNow')} <span dir="auto"><ChangedWords parts={words.after} /></span></p>
        </div>
      )}
      {rule.newWords !== null && words && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-grade-new-words="">
          <p className="font-medium">{t('specs.ruleSamples.card.newWords')}</p>
          <p className="min-w-0 wrap-anywhere">{t('specs.ruleSamples.card.newWordsAre')} <span dir="auto"><ChangedWords parts={words.after} /></span></p>
        </div>
      )}
      {rule.now === 'gone' && <p className="min-w-0 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" data-grade-now="gone">{t('specs.ruleSamples.card.gone')}</p>}
      <div className="@container min-w-0">
        <div className={`grid min-w-0 gap-3 ${hasHandbook ? '@xl:grid-cols-2' : ''}`}>
          <InTheCode client={client} place={place} rule={rule} />
          {handbook.state.status === 'error' && <SpecsProblemNotice problem={specsProblem(handbook.state.error)} onRetry={handbook.reload} />}
          {said?.looked && <div className="min-w-0 text-label-sm" data-grade-handbook=""><HandbookOfRule said={said} at={place} handbookOnly /></div>}
        </div>
      </div>
      <SpecsProblemNotice problem={problem} />
      {form ? (
        <RightForm rule={ruleWords(rule.text)} form={form} busy={busy} onForm={setForm} onCancel={close} onSend={(right) => onGrade({ answer: form.answer, right })} />
      ) : (
        <div ref={buttons} className="flex min-w-0 flex-col gap-2">
          <div role="group" aria-label={t('specs.ruleSamples.card.question')} className="flex min-w-0 flex-col gap-2 min-[480px]:flex-row min-[480px]:flex-wrap" data-grade-answers="">
            {RULE_GRADES.map((answer, i) => {
              const Button = answer === 'right' ? PrimaryButton : SecondaryButton
              return (
                <Button key={answer} className={`min-h-11 gap-2 px-3 ${answer === 'unknown' ? 'min-[480px]:ms-auto' : ''}`} disabled={busy} aria-disabled={busy} onClick={() => choose(answer)} aria-keyshortcuts={keysOn ? String(i + 1) : undefined} aria-describedby={confirms && answer === 'right' ? `${id}-right` : undefined} data-grade={answer}>
                  {keysOn && <kbd aria-hidden="true" className="rounded-sm border border-current/40 px-1.5 font-mono text-label-sm [@media(pointer:coarse)]:hidden">{i + 1}</kbd>}
                  {t(GRADE_KEYS[answer])}
                </Button>
              )
            })}
          </div>
          {confirms && <p id={`${id}-right`} className="text-label-sm text-foreground/70" data-grade-does="">{t('specs.ruleSamples.card.rightDoes')}</p>}
          {before && <SecondaryButton className="min-h-11 w-fit" disabled={busy} onClick={before.onKeep} data-grade-keep="">{t('specs.ruleSamples.card.keep')}</SecondaryButton>}
        </div>
      )}
      <p role="status" className="text-label-sm text-foreground/70 empty:hidden" data-grade-busy={busy ? '' : undefined}>{busy ? t('specs.ruleSamples.card.sending') : ''}</p>
    </article>
  )
}

const PROBLEMS = { same: 'specs.ruleSamples.write.same', empty: 'specs.ruleSamples.write.empty', long: 'specs.ruleChecks.wrong.long' } as const
const LABELS = { nearly: 'specs.ruleSamples.write.nearly', handbook: 'specs.ruleSamples.write.handbook' } as const satisfies Record<WrittenGrade, string>
const HINTS = { nearly: 'specs.ruleSamples.write.nearlyHint', handbook: 'specs.ruleSamples.write.handbookHint' } as const satisfies Record<WrittenGrade, string>

/** What is right, as one line. Enter sends it, Escape goes back to the buttons. */
function RightForm({ rule, form, busy, onForm, onCancel, onSend }: { rule: string; form: { answer: WrittenGrade; right: string }; busy: boolean; onForm(form: { answer: WrittenGrade; right: string }): void; onCancel(): void; onSend(right: string): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null)
  useEffect(() => {
    const el = field.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const send = () => {
    if (busy) return
    const { right, same } = correctionOf(form.right, rule)
    const wrong = !right ? 'empty' : same ? 'same' : right.length > RULE_SAMPLE_LIMITS.rightChars ? 'long' : null
    setProblem(wrong)
    if (wrong) field.current?.focus()
    else onSend(right!)
  }
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || busy) return
        event.preventDefault()
        onCancel()
      }}
      data-grade-form={form.answer}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-right`} className="text-label font-medium">{t(LABELS[form.answer])}</label>
        <textarea
          ref={field}
          id={`${id}-right`}
          rows={3}
          dir="auto"
          enterKeyHint="done"
          value={form.right}
          readOnly={busy}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
          onChange={(event) => {
            onForm({ ...form, right: event.target.value })
            setProblem(null)
          }}
          onKeyDown={(event) => {
            // a rule is one line of a document: Enter sends it
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }}
          className="w-full min-w-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-grade-right=""
        />
        {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-grade-problem={problem}>{t(PROBLEMS[problem], { max: formatNumber(RULE_SAMPLE_LIMITS.rightChars, { locale: i18n.language || 'en' }) })}</p>}
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t(HINTS[form.answer])}</p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" disabled={busy} aria-disabled={busy} data-grade-send="">{t('specs.ruleSamples.write.send')}</PrimaryButton>
        <SecondaryButton className="min-h-11" disabled={busy} onClick={onCancel} data-grade-cancel="">{t('specs.ruleChecks.back')}</SecondaryButton>
      </div>
    </form>
  )
}
