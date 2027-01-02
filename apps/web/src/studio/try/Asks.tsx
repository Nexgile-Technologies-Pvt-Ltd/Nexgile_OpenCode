/**
 * What a try asks a person (STU-10): whether an action may be done, or a question of the package. The person who tries the draft answers for
 * everybody, and nothing here reaches an approval of real work.
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FlaskConical } from 'lucide-react'
import { STUDIO_TRY_FILE_LIMITS, type StudioTryFile } from '@nexgile/platform-client'
import { answerOf, fieldsOf, wordsOf, type FieldDetails, type FormField, type Written } from '@nexgile/agent-spec/answers'
import { isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { Step } from '@nexgile/agent-spec/schema'
import { asksToPress, loadOf, pressOf, type TryAsk, type TryLoad, type TryPress } from '@nexgile/agent-spec/studio-link'
import { numberKeys } from '@nexgile/ui/number-keys'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { FilesField } from '../given/FilesField'
import { asSent, isGiven, problemOf, type GivenFile, type Takes } from '../given/given'
import { isSending, useFileDesk, useIsNotHere, useKeptFiles } from '../given/kept-files'
import { notNow, OFF } from '../not-now'
import { FIELD, LABEL } from '../tests/parts'
import { isGroup, isText, keepUnsent, unsentOf, useUnsentText } from '../unsent'
import { amountWords, conditionWords, roleWords } from '../words'
import { WhatComes } from './Comes'
import { Refused, Shown } from './parts'
import { isOpen, wordsOfTool } from './steps'
import type { SaidToTry } from './seen'
import { useSaying, type Say, type Saying } from './use-saying'
import { ASK_STATES } from './words'

interface AskProps {
  ask: TryAsk
  model: PackageModel
  /** Everything that was said to the try. */
  said: readonly SaidToTry[]
  /** Null: this person may only look, or the try is over. */
  onSay: Say | null
  /** The step works on a computer: what it asks is done there, and nobody can take it over in a try. */
  isAtComputer?: boolean
  /** The step of the package that asks the question. */
  step?: Step | null
}

const EFFECTS: Readonly<Record<'reversible' | 'compensated' | 'final', string>> = { reversible: 'studio.canvas.effect.reversible', compensated: 'studio.canvas.effect.compensated', final: 'studio.canvas.effect.final' }

/** Who asks when it is not the action of the package. */
const CHECKS: Readonly<Record<string, string>> = { 'answered-check': 'studio.try.ask.byAnswered', 'came-back': 'studio.try.ask.byCameBack', 'changed-back-check': 'studio.try.ask.byChangedBack', 'claim-check': 'studio.try.ask.byClaim', 'state-check': 'studio.try.ask.byState', 'content-check': 'studio.try.ask.byContent', 'danger-check': 'studio.try.ask.byDanger', 'day-check': 'studio.try.ask.byOtherDay', 'received-check': 'studio.try.ask.byCameIn', 'no-reply-check': 'studio.try.ask.byNobodyReads', 'passed-on-check': 'studio.try.ask.byPassedOn', 'days-check': 'studio.try.ask.byDays', 'died-check': 'studio.try.ask.byDied', 'documents-check': 'studio.try.ask.byDocuments', 'language-check': 'studio.try.ask.byLanguage', 'letter-check': 'studio.try.ask.byLetter', 'one-of-several-check': 'studio.try.ask.bySeveral', 'promise-check': 'studio.try.ask.byPromised', 'speaks-for-check': 'studio.try.ask.bySpeaksFor', 'many-messages': 'studio.try.ask.byManyMessages', 'papers-check': 'studio.try.ask.byPapers', 'phone-check': 'studio.try.ask.byPhone', 'reach-check': 'studio.try.ask.byReach', 'unanswered-check': 'studio.try.ask.byUnanswered', 'reading-check': 'studio.try.ask.byReading', 'reads-alike-check': 'studio.try.ask.byReadsAlike', 'address-check': 'studio.try.ask.byAddress', 'said-no': 'studio.try.ask.bySaidNo', 'system-check': 'studio.try.ask.bySystem', 'taken-back-check': 'studio.try.ask.byTakenBack', 'test-check': 'studio.try.ask.byRealPeople' }

/** Why a person has to say yes before an agent presses something on its computer. */
const PRESSES: Readonly<Record<TryPress['for'], string>> = { send: 'studio.try.press.send', buy: 'studio.try.press.buy', delete: 'studio.try.press.delete', terms: 'studio.try.press.terms' }

/** How many people outside the company a real run asks: by the question of a step, or by the approval of an action. */
function outsideOf({ ask: { about }, model, step }: Pick<AskProps, 'ask' | 'model' | 'step'>): number {
  if (about.kind === 'question') return step?.kind === 'ask' ? (step.outside?.people.length ?? 0) : 0
  // what a check of the area asks goes to people of the area alone
  const approval = about.askedBy.startsWith('action:') && Object.hasOwn(model.actions, about.action) ? model.actions[about.action]!.approval : undefined
  return approval && 'by' in approval ? (approval.outside?.people.length ?? 0) : 0
}

/** The frame of a question: marked as a test, so that nobody takes it for real work. */
function Frame({ ask, model, step, children }: Pick<AskProps, 'ask' | 'model' | 'step'> & { children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [outside, who, time] = [outsideOf({ ask, model, step }), roleWords(ask.role), formatDateTime(ask.until)]
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-3 rounded-md border p-3 ${isOpen(ask) ? 'border-accent bg-fill-selected' : 'border-border'}`} data-try-ask={ask.id} data-ask-state={ask.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
          <span className="inline-flex items-center gap-1 rounded-full border border-[color:var(--info-solid)] px-2 font-medium" data-marked-test=""><FlaskConical aria-hidden="true" className="size-3.5" />{t('studio.try.ask.test')}</span>
          <span dir="auto" className="text-secondary wrap-anywhere">{t(ASK_STATES[ask.state])}</span>
        </p>
        <h4 id={id} dir="auto" className="font-semibold wrap-anywhere">{askTitle(t, ask, model)}</h4>
        <p dir="auto" className="text-secondary wrap-anywhere">{ask.own ? t('studio.try.ask.own', { time }) : outside > 0 ? t('studio.try.ask.outside', { count: outside, number: formatNumber(outside), who, time }) : t('studio.try.ask.who', { who, time })}</p>
      </div>
      {children}
    </section>
  )
}

/** What became of the last answer, as long as the question is open. */
function Told({ saying }: { saying: Saying }) {
  const { t } = useTranslation()
  return (
    <>
      <p role="status" data-press-result="" className="text-secondary empty:sr-only" data-said="">{saying.isWaiting && t('studio.try.ask.sent')}</p>
      {!saying.isWaiting && saying.last?.problem != null && <Notice><span dir="auto" className="wrap-anywhere" data-said-problem="">{saying.last.problem}</span></Notice>}
      <Refused error={saying.error} />
    </>
  )
}

const about = (said: readonly SaidToTry[], ask: string): SaidToTry[] => said.filter(({ what }) => what.do !== 'go_on' && what.ask === ask)
/** Where an answer stays that nobody has sent yet. */
const unsentAbout = ({ id }: TryAsk): string => `try.ask.${id}`
const isWritten = (kept: unknown): kept is Written => isGroup(kept) && Object.values(kept).every((one) => isText(one) || (Array.isArray(one) && one.every(isText)))

/** The files in the fields of a question, each by the name of its field. */
type Given = Readonly<Record<string, readonly GivenFile[]>>
const isGivenAll = (kept: unknown): kept is Given => isGroup(kept) && Object.values(kept).every((files) => Array.isArray(files) && files.every(isGiven))
const takesOf = ({ types, maxBytes }: FormField): Takes => ({ most: 1, types, maxBytes: Math.min(maxBytes ?? Infinity, STUDIO_TRY_FILE_LIMITS.fileBytes) })

const nobody: Say = () => Promise.reject(new Error('Nobody may answer.'))

export function askTitle(t: TFunction, ask: TryAsk, model: PackageModel): string {
  const { about, title } = ask
  if (about.kind === 'question') return title
  const load = loadOf(ask)
  if (load) return t('studio.try.load.title', { name: load.name })
  if (!asksToPress(ask)) return t('studio.try.ask.may', { action: wordsOfTool(model, { kind: 'action', id: about.action }).title })
  const press = pressOf(ask)
  return press ? t('studio.try.press.title', { on: press.on }) : title
}

/** What would be pressed on the computer of an agent, and what stands in the form that would be sent. All of it comes from a page outside. */
function Press({ press: { for: reason, fields, says, to, address } }: { press: TryPress }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-try-press={reason}>
      <p>{t(PRESSES[reason])}</p>
      {fields.length > 0 && (
        <dl className="grid min-w-0 gap-x-3 gap-y-1 sm:grid-cols-[minmax(6rem,auto)_1fr]">
          {fields.map(({ name, value }, nth) => (
            <div key={nth} className="contents">
              <dt dir="auto" className="text-secondary wrap-anywhere">{name}</dt>
              <dd dir="auto" className="wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {says.map((line, nth) => <p key={nth} dir="auto" className="wrap-anywhere">{t('studio.try.press.says', { text: line })}</p>)}
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.try.press.at', { address })}</p>
      {to !== null && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.try.press.to', { address: to })}</p>}
    </div>
  )
}

/** The package that an agent wants to load on its workbench, and why. The reason is in its own words, so it is a quote. */
function Load({ load: { from, name, why } }: { load: TryLoad }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-try-load={from}>
      <p dir="auto" className="wrap-anywhere">{t('studio.try.load.from', { name, from: t(`studio.changes.word.packages.${from}`) })}</p>
      <p className="text-secondary">{t('studio.try.load.why')}</p>
      <blockquote dir="auto" className="border-s-2 border-border ps-3 wrap-anywhere">{why}</blockquote>
    </div>
  )
}

export function Ask(props: AskProps) {
  return props.ask.about.kind === 'approval' ? <Approval {...props} about={props.ask.about} /> : <Question {...props} about={props.ask.about} />
}

function Approval({ ask, about: { action, input, shows, amount, effect, askedBy, because, given, needed }, model, step, said, onSay }: AskProps & { about: Extract<TryAsk['about'], { kind: 'approval' }> }) {
  const { t } = useTranslation()
  const id = useId()
  const mine = about(said, ask.id)
  const saying = useSaying(onSay ?? nobody, mine)
  const [reason, setReason] = useUnsentText(unsentAbout(ask))
  const [isRefusing, setRefusing] = useState(reason !== '')
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const [press, load] = [pressOf(ask), loadOf(ask)]
  const { input: fields } = wordsOfTool(model, { kind: 'action', id: action })
  // a yes that was heard counts with the next step that comes: until then another press would be the yes of a second person
  const isWaiting = saying.isWaiting || mine.filter(({ what, problem }) => what.do === 'decide' && what.answer === 'yes' && problem === null).length > given || mine.some(({ what, problem }) => what.do === 'decide' && what.answer === 'no' && problem === null)
  const refuse = (event: FormEvent) => {
    event.preventDefault()
    if (isWaiting) return
    if (reason.trim() === '') {
      setMissing(true)
      field.current?.focus()
      return
    }
    void saying.say({ do: 'decide', ask: ask.id, answer: 'no', reason: reason.trim() }).then((isSent) => { if (isSent) keepUnsent(unsentAbout(ask), null) })
  }
  return (
    <Frame ask={ask} model={model} step={step}>
      {shows && <WhatComes shows={shows} />}
      {press ? <Press press={press} /> : load ? <Load load={load} /> : <Shown label={t('studio.try.ask.would')} value={input} fields={fields} name="would" />}
      <ul className="flex list-disc flex-col gap-1 ps-5">
        {amount && <li>{t('studio.try.ask.amount', { amount: amountWords(amount.value, amount.currency) })}</li>}
        <li>{t(EFFECTS[effect])}</li>
        <li dir="auto" className="wrap-anywhere" data-asked-by={askedBy}>{Object.hasOwn(CHECKS, askedBy) ? t(CHECKS[askedBy]!) : asksToPress(ask) ? t('studio.try.press.always') : load ? t('studio.try.load.always') : because === null ? t('studio.try.ask.always') : t('studio.try.ask.when', { when: conditionWords(t, because, 'action') })}</li>
        {needed > 1 && <li data-yes-given={given}>{t('studio.try.ask.twoPeople', { given, needed })}</li>}
      </ul>
      {isOpen(ask) && onSay && (
        <>
          {!isRefusing && (
            <div className="flex flex-wrap gap-2">
              <PrimaryButton {...notNow(isWaiting, () => void saying.say({ do: 'decide', ask: ask.id, answer: 'yes', reason: null }))} className={OFF} data-say-yes="">{t('studio.try.ask.yes')}</PrimaryButton>
              <SecondaryButton {...notNow(isWaiting, () => { setRefusing(true); setTimeout(() => { field.current?.focus(); field.current?.form?.scrollIntoView({ block: 'nearest' }) }) })} className={OFF} data-say-no="">{t('studio.try.ask.no')}</SecondaryButton>
            </div>
          )}
          {isRefusing && (
            <form noValidate onSubmit={refuse} className="flex min-w-0 flex-col gap-2">
              <label htmlFor={`${id}-reason`} className={LABEL}>{t('studio.try.ask.reason')}</label>
              <textarea
                ref={field} id={`${id}-reason`} dir="auto" rows={2} maxLength={2_000} value={reason} disabled={isWaiting} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined}
                onChange={(event) => { setReason(event.target.value); setMissing(false) }} className={`${FIELD} w-full py-1.5`} data-no-reason=""
              />
              {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.try.ask.reasonMissing')}</p>}
              <div className="flex flex-wrap gap-2">
                <PrimaryButton type="submit" aria-disabled={isWaiting || undefined} className={OFF} data-send-no="">{t('studio.try.ask.sendNo')}</PrimaryButton>
                <SecondaryButton {...notNow(isWaiting, () => setRefusing(false))} className={OFF}>{t('studio.try.ask.back')}</SecondaryButton>
              </div>
            </form>
          )}
          <Told saying={{ ...saying, isWaiting }} />
        </>
      )}
    </Frame>
  )
}

function Question({ ask, about: { text, form, details }, model, step, said, onSay, isAtComputer = false }: AskProps & { about: Extract<TryAsk['about'], { kind: 'question' }> }) {
  const { t } = useTranslation()
  const mine = about(said, ask.id)
  const saying = useSaying(onSay ?? nobody, mine)
  const [written, setWritten] = useState<Written>(() => unsentOf(unsentAbout(ask), isWritten) ?? {})
  const write = (next: Written) => {
    setWritten(next)
    keepUnsent(unsentAbout(ask), next)
  }
  const [given, setGiven] = useState<Given>(() => unsentOf(`${unsentAbout(ask)}.files`, isGivenAll) ?? {})
  const give = (next: Given) => {
    setGiven(next)
    keepUnsent(`${unsentAbout(ask)}.files`, next)
  }
  const kept = useKeptFiles(useFileDesk()?.kept ?? null)
  const [isTooEarly, setTooEarly] = useState(false)
  const [unclear, setUnclear] = useState<readonly string[]>([])
  const isWaiting = saying.isWaiting || (saying.last !== null && saying.last.problem === null)
  const fields = fieldsOf(form, details as Record<string, FieldDetails>)
  const answer = (event: FormEvent) => {
    event.preventDefault()
    if (isWaiting) return
    if (isSending(kept)) return setTooEarly(true)
    const read = answerOf(fields, written)
    const all = fields.flatMap((field) => (given[field.name] ?? []).map((file) => ({ field, file })))
    const wrong = [...read.unclear, ...all.filter(({ field, file }) => problemOf(file, takesOf(field), kept.files) !== null).map(({ field }) => field.name)]
    setUnclear(wrong)
    if (wrong.length > 0) return
    const files = all.flatMap(({ field, file }): StudioTryFile[] => ('number' in file ? [] : [asSent(file, [field.name])]))
    void saying.say({ do: 'answer', ask: ask.id, answer: read.answer, ...(files.length > 0 && { files }) }).then((isSent) => {
      if (!isSent) return
      keepUnsent(unsentAbout(ask), null)
      keepUnsent(`${unsentAbout(ask)}.files`, null)
    })
  }
  return (
    <Frame ask={ask} model={model} step={step}>
      <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{text}</p>
      {isAtComputer && isOpen(ask) && <p data-nobody-takes-over="">{t('studio.try.ask.noHands')}</p>}
      {isOpen(ask) && onSay && (
        <form noValidate onSubmit={answer} className="flex min-w-0 flex-col gap-3" data-try-question="">
          {fields.map((field) => (
            <AnswerField key={field.name} field={field} value={written[field.name] ?? (field.kind === 'many' ? [] : '')} isUnclear={unclear.includes(field.name)} disabled={isWaiting} onWrite={(value) => { write({ ...written, [field.name]: value }); setUnclear([]) }} files={given[field.name] ?? NO_FILES} onFiles={(files) => { give({ ...given, [field.name]: files }); setUnclear([]) }} />
          ))}
          <p role="status" data-press-result="" className="text-secondary empty:sr-only">{isTooEarly && isSending(kept) && t('studio.files.waits')}</p>
          <PrimaryButton type="submit" aria-disabled={isWaiting || undefined} className={`w-fit ${OFF}`} data-send-answer="">{t('studio.try.ask.answer')}</PrimaryButton>
          <Told saying={{ ...saying, isWaiting }} />
        </form>
      )}
    </Frame>
  )
}

const NO_FILES: readonly GivenFile[] = []
const INPUTS = { date: 'date', 'date-time': 'datetime-local', time: 'time', email: 'email', uri: 'url' } as const

interface AnswerFieldProps {
  field: FormField
  value: string | readonly string[]
  isUnclear: boolean
  disabled: boolean
  onWrite(value: string | readonly string[]): void
  /** Of a field that takes a file. */
  files: readonly GivenFile[]
  onFiles(files: readonly GivenFile[]): void
}

function AnswerField({ field, value, isUnclear, disabled, onWrite, files, onFiles }: AnswerFieldProps) {
  const { t } = useTranslation()
  const desk = useFileDesk()
  const isNotHere = useIsNotHere()
  const id = useId()
  const { name, kind, title, description, isRequired, options, currency } = field
  const label = <><span dir="auto" className="wrap-anywhere">{title}</span>{currency && ` (${currency})`}{!isRequired && <span className="font-normal"> {t('studio.try.input.optional')}</span>}</>
  const hint = description && <p id={`${id}-hint`} dir="auto" className="text-label-sm text-secondary wrap-anywhere">{description}</p>
  const wrong = isUnclear && <p id={`${id}-wrong`} className="text-label-sm text-destructive">{t('studio.try.ask.unclear')}</p>
  const described = [description && `${id}-hint`, isUnclear && `${id}-wrong`].filter(Boolean).join(' ') || undefined
  if (kind === 'file' && desk) {
    return (
      <fieldset className="min-w-0" data-answer-field={name}>
        <legend className={`mb-1 ${LABEL}`}>{label}</legend>
        {hint}
        <FilesField desk={desk} field={name} title={title} takes={takesOf(field)} value={files} onChange={onFiles} disabled={disabled} describedBy={description ? `${id}-hint` : undefined} isWrong={isUnclear} />
      </fieldset>
    )
  }
  if (kind === 'file') return <div className="flex min-w-0 flex-col gap-1" data-answer-field={name}><p className={LABEL}>{label}</p><p className="text-secondary" data-no-file="">{t(isNotHere ? 'studio.files.askNotHere' : 'studio.try.ask.noFile')}</p></div>
  if (kind === 'yes_no' || kind === 'many' || (kind === 'choice' && options.length <= 5)) {
    const many = typeof value === 'string' ? [] : value
    const shown = kind === 'yes_no' ? [{ one: 'yes', words: t('studio.tests.value.yes') }, { one: 'no', words: t('studio.tests.value.no') }] : options.map((one) => ({ one, words: wordsOf(field, one) }))
    return (
      <fieldset aria-describedby={described} data-answer-field={name} className="min-w-0">
        <legend className={`mb-1 ${LABEL}`}>{label}</legend>
        {hint}
        {shown.map(({ one, words }) => (
          <label key={one} className="flex min-h-7 items-center gap-2">
            <input
              type={kind === 'many' ? 'checkbox' : 'radio'} name={`${id}-${name}`} value={one} disabled={disabled} className="size-4 shrink-0" checked={kind === 'many' ? many.includes(one) : value === one}
              onChange={(event) => onWrite(kind === 'many' ? (event.target.checked ? [...many, one] : many.filter((other) => other !== one)) : one)}
            />
            <span dir="auto" className="min-w-0 wrap-anywhere">{words}</span>
          </label>
        ))}
      </fieldset>
    )
  }
  const common = { id, disabled, value: typeof value === 'string' ? value : '', 'aria-required': isRequired || undefined, 'aria-invalid': isUnclear || undefined, 'aria-describedby': described, onChange: (event: { target: { value: string } }) => onWrite(event.target.value) }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-answer-field={name}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      {hint}
      {kind === 'choice' ? (
        <select {...common} className={`${FIELD} h-9 w-full`}>
          <option value="">{t('studio.tests.value.choose')}</option>
          {options.map((one) => <option key={one} value={one}>{wordsOf(field, one)}</option>)}
        </select>
      ) : kind === 'text' ? <textarea {...common} dir="auto" rows={2} className={`${FIELD} w-full resize-y py-1.5`} />
      : kind === 'integer' || kind === 'decimal' ? <input {...common} {...numberKeys({ isWhole: kind === 'integer', least: field.least })} autoComplete="off" className={`${FIELD} h-9 w-full`} />
      : isCheckedNumber(kind) ? <input {...common} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} className={`${FIELD} h-9 w-full`} />
      : <input {...common} type={INPUTS[kind]} className={`${FIELD} h-9 w-full`} />}
      {wrong}
    </div>
  )
}
