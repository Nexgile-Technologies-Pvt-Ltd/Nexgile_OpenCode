/**
 * RUL-3.2: one rule and the question whether it is right, for a person who knows the work and not the software. The rule
 * stands large between the rules next to it, with what changed since it was sent and why it was concluded.
 *
 * Four buttons answer, also the keys 1 to 4. **Not right** opens a field with the rule's own words to correct, **Not my
 * area** asks who knows; an answer that was not stored comes back here with what the person had written. The parent gives
 * each rule its own card (`key`), so nothing typed for one rule is ever sent for another.
 *
 * A rule that the person confirmed, and whose code changed since (RUL-7, `check.proposal`), stands beside what the agent
 * reads in the code now, and the question is which of the two is right.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FEATURE_RULE_LIMITS, type AnswerRuleCheckBody, type Member, type RuleCheck, type RuleCheckAnswer } from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ChangedWords, wordings } from '../components/ChangedWords'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { useOnlyReadWords } from '../components/only-read'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { answerOfKey, SETTLE_MS } from './keys'
import { ANSWER_WORDS, correctionOf } from './model'
import type { Returned } from './queue'

/** What a form of the card holds. */
export interface Draft {
  form: 'wrong' | 'not_mine'
  right: string
  /** What the software does today: the same as the rule, what is right, or the person does not know. */
  today: 'rule' | 'right' | 'unknown'
  person: Member | null
  /** Whom an answer that came back had named: found again once the names are there. */
  wanted: string | null
}

const EMPTY = { today: 'unknown', person: null, wanted: null } as const

/** The agent's words, or that the rule is gone: an answer about a proposal without words of the person's own. */
const isProposed = (check: RuleCheck, body: AnswerRuleCheckBody): boolean => check.proposal !== null && body.answer === 'wrong' && (body.right ?? null) === check.proposal.text

/** The form an answer that came back opens again, with what was in it. */
export function draftOf(check: RuleCheck, back: Returned | null): Draft | null {
  const body = back?.body
  if (body && isProposed(check, body)) return null
  if (body?.answer === 'wrong') return { ...EMPTY, form: 'wrong', right: ruleWords(body.right ?? check.rule.text), today: body.codeWrong === undefined ? 'unknown' : body.codeWrong ? 'rule' : 'right' }
  if (body?.answer === 'not_mine') return { ...EMPTY, form: 'not_mine', right: ruleWords(check.rule.text), wanted: body.passTo ?? null }
  return null
}

export interface RuleCardProps {
  check: RuleCheck
  back: Returned | null
  /** Whether the person may answer in this project. */
  mayAnswer: boolean
  keysOn: boolean
  people: PeopleLoad
  me: string
  featureHref: string
  code: ReactNode
  /** Puts the focus on the rule when it appears. */
  focus: boolean
  onAnswer(body: AnswerRuleCheckBody): void
  /** What was begun here before the person looked at something else on the page. */
  begun?: Draft | undefined
  /** What is being written; null: nothing. */
  onDraft?(draft: Draft | null): void
  /** The person writes about this rule (true), or not any more. */
  onWriting(writing: boolean): void
  /** Who can be passed a rule is read once somebody asks for it. */
  onNeedPeople(): void
  /** An answer that is there stays as it is; null while the rule waits. */
  onKeep: (() => void) | null
}

export function RuleCard({ check, back, mayAnswer, keysOn, people, me, featureHref, code, focus, begun, onDraft, onAnswer, onWriting, onNeedPeople, onKeep }: RuleCardProps) {
  const { t, i18n } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const appeared = useRef(0)
  const [draft, setDraft] = useState<Draft | null>(() => begun ?? draftOf(check, back))
  const { rule, proposal } = check
  const words = wordings(rule.text, proposal?.text ?? null)
  const choices: readonly Choice[] = proposal ? ['proposed', 'right', 'unknown', 'not_mine'] : ['right', 'wrong', 'unknown', 'not_mine']

  useEffect(() => {
    if (focus) heading.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the rule appears
  }, [])
  // other words of the same rule, or other code, are as new to the reader as another rule
  useEffect(() => {
    appeared.current = Date.now()
  }, [rule.text, proposal?.text, check.changed?.code])
  const writing = draft !== null
  useEffect(() => onDraft?.(draft), [onDraft, draft])
  useEffect(() => {
    onWriting(writing)
    if (draft?.form === 'not_mine') onNeedPeople()
    return () => onWriting(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a form opens or closes
  }, [writing, draft?.form])

  const choose = (answer: Choice) => {
    // the second half of a double click or a key pressed twice is about the rule that was here before
    if (Date.now() - appeared.current < SETTLE_MS) return
    if (answer === 'right') onAnswer({ answer, text: rule.text })
    else if (answer === 'proposed') onAnswer({ answer: 'wrong', text: rule.text, ...(proposal?.text ? { right: proposal.text } : {}) })
    else if (answer === 'unknown') onAnswer({ answer })
    else setDraft((d) => (d?.form === answer ? d : { ...EMPTY, form: answer, right: ruleWords(rule.text) }))
  }
  const latest = useRef(choose)
  latest.current = choose
  useEffect(() => {
    if (!keysOn || !mayAnswer || writing) return
    const onKey = (event: KeyboardEvent) => {
      if (!answerOfKey(event)) return
      event.preventDefault()
      latest.current(choices[Number(event.key) - 1]!)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the choices are others only with another proposal
  }, [keysOn, mayAnswer, writing, proposal === null])

  const close = () => {
    const from = draft?.form
    setDraft(null)
    // the buttons are back: the focus goes to the one that opened the form
    requestAnimationFrame(() => buttons.current?.querySelector<HTMLElement>(`[data-answer="${from}"]`)?.focus())
  }
  const asked = check.passedBy ? t('specs.ruleChecks.card.passedBy', { name: check.passedBy.name ?? t('specs.ruleChecks.somebody') }) : null
  return (
    <article className={`${SPECS_PANEL} flex min-w-0 flex-col gap-5 p-4 sm:p-6`} aria-labelledby={`${id}-rule`} data-rule-check={check.id} data-rule-check-ref={rule.ref ?? ''}>
      <header className="flex min-w-0 flex-col gap-1 text-label-sm text-foreground/70">
        <p className="min-w-0 wrap-anywhere">
          {t('specs.ruleChecks.card.about')}{' '}
          <ShellLink href={featureHref} className="font-medium text-foreground underline underline-offset-2" data-rule-check-feature={check.feature.name}><span {...nameProps(check.feature.title, 160)} dir="auto" /></ShellLink>
          {rule.heading && <span dir="auto"> · {rule.heading}</span>}
          {rule.ref && <span> · <span className="font-mono">{rule.ref}</span></span>}
        </p>
        {asked && <p className="min-w-0 wrap-anywhere" data-rule-check-passed="">{asked}</p>}
      </header>
      {check.answer && (
        <p className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm wrap-anywhere" data-rule-check-earlier={check.answer.state}>
          {t('specs.ruleChecks.card.changing', { answer: t(ANSWER_WORDS[check.answer.state]), date: formatDate(check.answer.at, { locale: i18n.language || 'en' }) })}
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-3">
        <Neighbour words={check.before} label={t('specs.ruleChecks.card.before')} name="before" />
        <div className="flex min-w-0 flex-col gap-1 border-s-4 border-accent ps-3 sm:ps-4">
          <p className="text-label-sm font-medium" id={`${id}-question`}>{t(proposal ? 'specs.ruleChecks.proposal.question' : 'specs.ruleChecks.card.question')}</p>
          {proposal && <p className="text-label-sm text-foreground/70" data-rule-check-confirmed="">{proposal.confirmedAt ? t('specs.ruleChecks.proposal.confirmed', { date: formatDate(proposal.confirmedAt, { locale: i18n.language || 'en' }) }) : t('specs.ruleChecks.proposal.before')}</p>}
          <h2 ref={heading} id={`${id}-rule`} tabIndex={-1} aria-describedby={`${id}-question`} className="min-w-0 rounded-sm text-xl leading-snug font-semibold wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" dir="auto" data-rule-check-text=""><ChangedWords parts={words.before} /></h2>
        </div>
        {proposal && (
          <div className="flex min-w-0 flex-col gap-1 border-s-4 border-accent ps-3 sm:ps-4" data-rule-check-proposal={proposal.suggestionId}>
            <p className="text-label-sm text-foreground/70">{t(proposal.text === null ? 'specs.ruleChecks.proposal.gone' : 'specs.ruleChecks.proposal.now')}</p>
            {proposal.text !== null && <p className="min-w-0 text-xl leading-snug font-semibold wrap-anywhere" dir="auto"><ChangedWords parts={words.after} /></p>}
            {proposal.why && <p className="min-w-0 text-label-sm wrap-anywhere"><span className="text-foreground/70">{t('specs.ruleChecks.proposal.why')}</span> <span dir="auto">{proposal.why}</span></p>}
          </div>
        )}
        <Neighbour words={check.after} label={t('specs.ruleChecks.card.after')} name="after" />
      </div>
      {check.changed && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-accent px-3 py-2 text-label-sm" data-rule-check-changed="">
          {check.changed.from !== null && (
            <>
              <p className="font-medium">{t(check.answer ? 'specs.ruleChecks.card.changedSinceAnswer' : 'specs.ruleChecks.card.changed')}</p>
              <p className="min-w-0 wrap-anywhere">{t('specs.ruleChecks.card.changedFrom')} <span dir="auto">{check.changed.from}</span></p>
            </>
          )}
          {check.changed.code && <p>{t('specs.ruleChecks.card.changedCode')}</p>}
        </div>
      )}
      {check.concluded && (
        <div className="min-w-0 text-label-sm" data-rule-check-concluded="">
          <p className="font-medium">{t('specs.ruleChecks.card.concluded')}</p>
          <p className="min-w-0 wrap-anywhere" dir="auto">{check.concluded}</p>
        </div>
      )}
      {check.observed && (
        <div className="min-w-0 text-label-sm" data-rule-check-observed="">
          <p className="font-medium">{t('specs.ruleChecks.card.observed')}</p>
          <p className="min-w-0 wrap-anywhere" dir="auto">{check.observed}</p>
        </div>
      )}
      {code}
      {back && <ReturnedNotice back={back} />}
      {!mayAnswer ? (
        <p className="text-label-sm" data-rule-check-read-only="">{onlyRead ?? t('specs.ruleChecks.card.mayNot')}</p>
      ) : draft ? (
        draft.form === 'wrong' ? (
          <WrongForm rule={ruleWords(rule.text)} draft={draft} onDraft={setDraft} onCancel={close} onSend={(right, codeWrong) => onAnswer({ answer: 'wrong', text: rule.text, right, ...(codeWrong === undefined ? {} : { codeWrong }) })} />
        ) : (
          <WhoForm draft={draft} people={people} me={me} onDraft={setDraft} onCancel={close} onSend={(passTo) => onAnswer({ answer: 'not_mine', ...(passTo ? { passTo } : {}) })} />
        )
      ) : (
        <div ref={buttons} className="flex min-w-0 flex-col gap-2">
          <div role="group" aria-labelledby={`${id}-question`} className="grid min-w-0 grid-cols-1 gap-2 min-[400px]:grid-cols-2 lg:grid-cols-4" data-rule-check-answers="">
            {choices.map((answer, i) => {
              // of two wordings none is the usual one
              const Button = answer === 'right' && !proposal ? PrimaryButton : SecondaryButton
              return (
                <Button key={answer} className="min-h-11 gap-2 px-3" onClick={() => choose(answer)} aria-keyshortcuts={keysOn ? String(i + 1) : undefined} data-answer={answer}>
                  {keysOn && <kbd aria-hidden="true" className="rounded-sm border border-current/40 px-1.5 font-mono text-label-sm">{i + 1}</kbd>}
                  {t(proposal && answer === 'right' ? 'specs.ruleChecks.proposal.old' : proposal?.text === null && answer === 'proposed' ? 'specs.ruleChecks.proposal.isGone' : BUTTONS[answer])}
                </Button>
              )
            })}
          </div>
          {proposal && <SecondaryButton className="min-h-11 w-fit" onClick={() => choose('wrong')} data-answer="wrong">{t('specs.ruleChecks.proposal.neither')}</SecondaryButton>}
          {onKeep && <SecondaryButton className="w-fit" onClick={onKeep} data-rule-check-keep="">{t('specs.ruleChecks.card.keep')}</SecondaryButton>}
        </div>
      )}
    </article>
  )
}

/** `proposed`: what the agent reads in the code now is right. */
type Choice = RuleCheckAnswer | 'proposed'

const BUTTONS: Readonly<Record<Choice, string>> = {
  proposed: 'specs.ruleChecks.proposal.new',
  right: 'specs.ruleChecks.answers.right',
  wrong: 'specs.ruleChecks.answers.wrong',
  unknown: 'specs.ruleChecks.answers.unknown',
  not_mine: 'specs.ruleChecks.answers.notMine',
}

function Neighbour({ words, label, name }: { words: string | null; label: string; name: 'before' | 'after' }) {
  if (words === null) return null
  return (
    <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-rule-check-neighbour={name}>
      <span className="font-medium">{label}</span> <span dir="auto">{words}</span>
    </p>
  )
}

function ReturnedNotice({ back }: { back: Returned }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-rule-check-returned="">
      <p className="text-label-sm font-medium">{t('specs.ruleChecks.card.returned')}</p>
      <SpecsProblemNotice problem={back.problem} />
    </div>
  )
}

interface FormProps {
  draft: Draft
  onDraft(draft: Draft): void
  onCancel(): void
}

/** Escape closes the form; the browser's own use of the key inside it (a list of names) has stopped it before. */
function AnswerForm({ name, onCancel, onSubmit, children }: { name: string; onCancel(): void; onSubmit(): void; children: ReactNode }) {
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-sunken p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.preventDefault()
        onCancel()
      }}
      data-answer-form={name}
    >
      {children}
    </form>
  )
}

function WrongForm({ rule, draft, onDraft, onCancel, onSend }: FormProps & { rule: string; onSend(right: string | null, codeWrong: boolean | undefined): void }) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [problem, setProblem] = useState<'same' | 'empty' | 'long' | null>(null)
  useEffect(() => {
    const el = field.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const codeWrong = draft.today === 'unknown' ? undefined : draft.today === 'rule'
  const send = () => {
    const { right, same } = correctionOf(draft.right, rule)
    const wrong = !right ? 'empty' : same ? 'same' : right.length > FEATURE_RULE_LIMITS.ruleChars ? 'long' : null
    setProblem(wrong)
    if (wrong) field.current?.focus()
    else onSend(right, codeWrong)
  }
  return (
    <AnswerForm name="wrong" onCancel={onCancel} onSubmit={send}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-right`} className="text-label font-medium">{t('specs.ruleChecks.wrong.label')}</label>
        <textarea
          ref={field}
          id={`${id}-right`}
          rows={3}
          dir="auto"
          enterKeyHint="done"
          value={draft.right}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
          onChange={(event) => {
            onDraft({ ...draft, right: event.target.value })
            setProblem(null)
          }}
          onKeyDown={(event) => {
            // a rule is one line of a document: Enter sends it
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }}
          className="w-full min-w-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-answer-right=""
        />
        {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-answer-problem={problem}>{t(PROBLEMS[problem], { max: FEATURE_RULE_LIMITS.ruleChars })}</p>}
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.ruleChecks.wrong.hint')}</p>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 text-label font-medium">{t('specs.ruleChecks.wrong.today')}</legend>
        {(['rule', 'right', 'unknown'] as const).map((today) => (
          <label key={today} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-today`} className="mt-0.5 shrink-0" checked={draft.today === today} onChange={() => onDraft({ ...draft, today })} data-answer-today={today} />
            <span className="min-w-0 wrap-anywhere">{t(TODAY[today])}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" data-answer-send="">{t('specs.ruleChecks.wrong.send')}</PrimaryButton>
        <SecondaryButton className="min-h-11" onClick={() => onSend(null, codeWrong)} data-answer-only-wrong="">{t('specs.ruleChecks.wrong.only')}</SecondaryButton>
        <SecondaryButton className="min-h-11" onClick={onCancel} data-answer-cancel="">{t('specs.ruleChecks.back')}</SecondaryButton>
      </div>
    </AnswerForm>
  )
}

const PROBLEMS = { same: 'specs.ruleChecks.wrong.same', empty: 'specs.ruleChecks.wrong.empty', long: 'specs.ruleChecks.wrong.long' } as const
const TODAY: Readonly<Record<Draft['today'], string>> = { rule: 'specs.ruleChecks.wrong.todayRule', right: 'specs.ruleChecks.wrong.todayRight', unknown: 'specs.ruleChecks.wrong.todayUnknown' }

function WhoForm({ draft, people, me, onDraft, onCancel, onSend }: FormProps & { people: PeopleLoad; me: string; onSend(passTo: string | null): void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [missing, setMissing] = useState(false)
  const ready = people.status === 'ready'
  // the field is off until the names are there
  useEffect(() => {
    if (!ready) return
    const wanted = people.value.people.find((p) => p.userId === draft.wanted)
    if (wanted) onDraft({ ...draft, person: wanted, wanted: null })
    input.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the names are there
  }, [ready])
  const send = () => {
    setMissing(!draft.person)
    if (draft.person) onSend(draft.person.userId)
    else input.current?.focus()
  }
  return (
    <AnswerForm name="not_mine" onCancel={onCancel} onSubmit={send}>
      <PersonInput
        label={t('specs.ruleChecks.notMine.label')}
        people={people}
        exclude={new Set([me])}
        busy={false}
        value={draft.person}
        onChange={(person) => {
          onDraft({ ...draft, person, wanted: null })
          setMissing(false)
        }}
        onEnter={send}
        problem={missing ? t('specs.ruleChecks.notMine.missing') : undefined}
        inputRef={input}
      />
      <p className="text-label-sm text-foreground/70">{t('specs.ruleChecks.notMine.hint')}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" data-answer-send="">{t('specs.ruleChecks.notMine.send')}</PrimaryButton>
        <SecondaryButton className="min-h-11" onClick={() => onSend(null)} data-answer-nobody="">{t('specs.ruleChecks.notMine.nobody')}</SecondaryButton>
        <SecondaryButton className="min-h-11" onClick={onCancel} data-answer-cancel="">{t('specs.ruleChecks.back')}</SecondaryButton>
      </div>
    </AnswerForm>
  )
}
