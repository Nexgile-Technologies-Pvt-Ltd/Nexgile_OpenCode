/**
 * The questions as the person who is asked answers them (SCP-6): one at a time, stored with **Next**, so that somebody can
 * stop anywhere and go on another day, on another device. It opens at the first question that waits. "I do not know" and
 * "Somebody else knows this" are answers too. The end lists what was said, and each answer can be changed until the last
 * day. Members and people outside the organisation have the same sheet; it says nothing of the project but the
 * introduction the sender wrote.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { QUESTION_SET_LIMITS, type AnswerQuestionBody, type Member, type MyQuestion, type MyQuestionSet } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { shortName } from '../../shell/display'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { useShellTitle } from '../../shell/titles'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { describedBy, FIELD, Labelled } from '../demands/parts'
import { dayWords } from '../deputies/model'
import { useOneAction } from '../hooks/useOneAction'
import { useUnsaved } from '../hooks/useUnsaved'
import { ProgressBar } from '../rule-checks/ProgressBar'
import { answerForm, answerOf, charsOf, givenWords, isTyped, lastDayKey, nextWaiting, oneLine, questionSetsProblem, type AnswerForm, type Fault } from './model'
import { useWords } from './parts'

/** The two requests of the sheet; a guest has routes of their own. Both must keep their identity between renders. */
export interface AnswerSource {
  load(): Promise<MyQuestionSet>
  answer(askId: string, body: AnswerQuestionBody): Promise<MyQuestion>
}
/** How often a page that is left open looks whether the questions are still there. */
const RECHECK_MS = 60_000
const L = QUESTION_SET_LIMITS
const INVALID = 'aria-[invalid]:border-destructive'

type Loaded = { status: 'loading' } | { status: 'ready'; set: MyQuestionSet } | { status: 'gone' } | { status: 'error'; error: unknown }

export interface AnswerSheetProps {
  source: AnswerSource
  orgName: string
  /** The organisation's people, for who else knows an answer; null: the reader is no member and writes a name. */
  people: PeopleLoad | null
  /** Asked for when somebody first says that another person knows. */
  onNeedPeople?(): void
  me: string | null
  /** Above the title: the way back to the other things that were shared. */
  above?: ReactNode
}

export function AnswerSheet({ source, orgName, people, onNeedPeople, me, above }: AnswerSheetProps) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  /** The question that is shown; null: the overview. */
  const [at, setAt] = useState<number | null>(null)
  /** The answers that were begun and not stored, by question: whoever looks at another question finds the words again. */
  const [begun, setBegun] = useState<Readonly<Record<string, AnswerForm>>>({})
  const begin = useCallback((askId: string, form: AnswerForm | null) => setBegun((now) => {
    if (form) return { ...now, [askId]: form }
    if (!(askId in now)) return now
    const { [askId]: _gone, ...rest } = now
    return rest
  }), [])
  const round = useRef(0)
  const status = useRef<Loaded['status']>('loading')
  status.current = state.status

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const set = await source.load()
        if (mine !== round.current) return
        setState({ status: 'ready', set })
        if (!quiet) setAt(set.open ? nextWaiting(set.items) : null)
        else if (!set.open) setAt(null)
      } catch (error) {
        if (mine !== round.current) return
        if (questionSetsProblem(error).gone) setState({ status: 'gone' })
        // a quiet read that failed otherwise keeps what is shown
        else if (!quiet) setState({ status: 'error', error })
      }
    },
    [source],
  )
  useEffect(() => {
    void load(false)
    const again = () => {
      if (status.current === 'ready' || status.current === 'gone') void load(true)
    }
    const timer = setInterval(again, RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      round.current += 1
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const set = state.status === 'ready' ? state.set : null
  useUnsaved(set?.open === true && Object.keys(begun).length > 0)
  useShellTitle(set ? 'specs.questionSets.mine.pageTitle' : null, set ? { title: shortName(set.title, 80) } : undefined)
  const until = set ? dayWords(set.dueOn, i18n.language || 'en') : ''
  const untilKey = set ? lastDayKey(set, new Date(serverNow())) : null
  const answered = set?.items.filter((q) => q.state !== 'waiting').length ?? 0
  const question = set && at !== null ? set.items[at] : undefined
  /** The answer as the server stored it, and the question after it. */
  const stored = (next: MyQuestion) => {
    round.current += 1
    begin(next.askId, null)
    setState((now) => (now.status === 'ready' ? { status: 'ready', set: { ...now.set, items: now.set.items.map((q) => (q.askId === next.askId ? next : q)) } } : now))
  }
  return (
    <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-5 px-4 py-6 font-sans text-foreground sm:py-8" data-answer-sheet={state.status} data-answered={answered}>
      {above}
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label-sm text-foreground/70 wrap-anywhere" dir="auto">{orgName}</p>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere" dir="auto">{set ? set.title : t('specs.questionSets.mine.title')}</h1>
        {set && (
          <p className="text-label-sm text-foreground/70 wrap-anywhere" data-answer-until={set.dueOn}>
            {[set.askedByName && t('specs.questionSets.mine.askedBy', { name: set.askedByName }), untilKey && t(untilKey, { date: until })].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.questionSets.mine.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={questionSetsProblem(state.error)} onRetry={() => void load(false)} />}
      {state.status === 'gone' && <div data-answer-gone=""><Notice tone="info">{t('specs.questionSets.mine.gone')}</Notice></div>}
      {set && set.intro && (question ? answered === 0 : true) && <p className="text-label whitespace-pre-wrap wrap-anywhere" dir="auto" data-answer-intro="">{set.intro}</p>}
      {set && !set.open && <div data-answer-closed=""><Notice tone="info">{t(set.readOnly ? 'specs.questionSets.mine.resting' : 'specs.questionSets.mine.closed')}</Notice></div>}
      {set && set.open && set.items.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm" data-answer-at={at === null ? 'overview' : at + 1}>{at === null ? t('specs.questionSets.mine.answered', { count: set.items.length, done: answered }) : t('specs.questionSets.mine.at', { n: at + 1, of: set.items.length })}</p>
          <ProgressBar done={answered} of={set.items.length} label={t('specs.questionSets.progress')} text={t('specs.questionSets.mine.answered', { count: set.items.length, done: answered })} />
        </div>
      )}
      {set && question && at !== null && (
        <OneQuestion
          key={question.askId}
          question={question}
          begun={begun[question.askId]}
          onBegun={begin}
          people={people}
          onNeedPeople={onNeedPeople}
          me={me}
          isFirst={at === 0}
          isLast={nextWaiting(set.items.map((q, i) => (i === at ? { state: 'answered' as const } : q)), at) === null}
          onBack={() => setAt(at - 1)}
          onOverview={() => setAt(null)}
          onNext={(next) => {
            if (next) stored(next)
            // the question that was just answered waits no more, whatever the state still says
            setAt(nextWaiting(set.items.map((q, i) => (i === at ? { state: 'answered' as const } : q)), at))
          }}
          onAnswer={(body) => source.answer(question.askId, body)}
          onStale={() => void load(true)}
        />
      )}
      {set && !question && <Overview set={set} begun={begun} until={until} onChange={setAt} />}
    </div>
  )
}

interface OneQuestionProps {
  question: MyQuestion
  /** What was typed here before the person looked at another question. */
  begun: AnswerForm | undefined
  /** Null: what stands here is what is stored. */
  onBegun(askId: string, form: AnswerForm | null): void
  people: PeopleLoad | null
  onNeedPeople?: (() => void) | undefined
  me: string | null
  isFirst: boolean
  /** No other question waits: this one is followed by the overview. */
  isLast: boolean
  onBack(): void
  onOverview(): void
  /** Null: nothing was changed. */
  onNext(stored: MyQuestion | null): void
  onAnswer(body: AnswerQuestionBody): Promise<MyQuestion>
  onStale(): void
}

function OneQuestion({ question: q, begun, onBegun, people, onNeedPeople, me, isFirst, isLast, onBack, onOverview, onNext, onAnswer, onStale }: OneQuestionProps) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<AnswerForm>(() => begun ?? answerForm(q))
  const [fault, setFault] = useState<{ fault: Fault; field: string } | null>(null)
  const [noteOpen, setNoteOpen] = useState(form.note !== '')
  const [passing, setPassing] = useState(false)
  const [typedPassing, setTypedPassing] = useState(false)
  const { busy, problem, run } = useOneAction(questionSetsProblem)
  const text = useRef<HTMLHeadingElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const typed = isTyped(q, form)
  useUnsaved(typedPassing)
  useEffect(() => onBegun(q.askId, typed ? form : null), [onBegun, q.askId, typed, form])
  // the page's own heading has the focus when it opens; from question to question the new one gets it
  useEffect(() => {
    if (isFocusLost()) text.current?.focus()
  }, [])
  const change = (over: Partial<AnswerForm>) => {
    setForm((now) => ({ ...now, ...over }))
    setFault(null)
  }
  const send = (body: AnswerQuestionBody) =>
    void run(async () => {
      try {
        onNext(await onAnswer(body))
      } catch (error) {
        const { stale, gone } = questionSetsProblem(error)
        if (stale || gone) onStale()
        throw error
      }
    })
  const next = () => {
    if (q.state === 'answered' && !typed) return onNext(null)
    const answer = answerOf(q, form)
    if ('fault' in answer) {
      setFault(answer)
      requestAnimationFrame(() => area.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-answer-choices] input')?.focus())
      return
    }
    send(answer.body)
  }
  const note = oneNote(form.note)
  const wrong = (field: string) => (fault?.field === field ? t(fault.fault.key, fault.fault.values) : null)
  const choosing = q.kind === 'choice' || q.kind === 'choices'
  return (
    <div ref={area} className="flex min-w-0 flex-col gap-4" data-answer-question={q.askId} data-answer-kind={q.kind} data-answer-state={q.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 ref={text} id={`${id}-q`} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none wrap-anywhere" dir="auto" data-answer-text="">{q.text}</h2>
        {q.help && <p id={`${id}-help`} className="text-label-sm whitespace-pre-wrap text-foreground/70 wrap-anywhere" dir="auto">{q.help}</p>}
        {q.state === 'unknown' && <p className="text-label-sm">{t('specs.questionSets.mine.saidUnknown')}</p>}
        {q.state === 'passed' && <p className="text-label-sm wrap-anywhere">{t(q.who ? 'specs.questionSets.mine.saidWho' : 'specs.questionSets.mine.saidPassed', { who: q.who ?? '' })}</p>}
      </div>
      {passing ? (
        <PassOn people={people} me={me} busy={busy} note={note} onTyped={setTypedPassing} onClose={() => { setPassing(false); setTypedPassing(false) }} onPass={send} />
      ) : (
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            next()
          }}
        >
          {choosing && (
            <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-labelledby={`${id}-q`} aria-describedby={[q.help ? `${id}-help` : '', fault?.field === 'chosen' ? `${id}-fault` : ''].filter(Boolean).join(' ') || undefined} data-answer-choices="">
              {q.kind === 'choices' && <legend className="mb-1 text-label-sm text-foreground/70">{t('specs.questionSets.mine.several')}</legend>}
              {q.options.map((option, n) => (
                <Option key={n} type={q.kind === 'choice' ? 'radio' : 'checkbox'} name={`${id}-o`} checked={form.chosen.includes(n)} onChange={(on) => change(q.kind === 'choice' ? { chosen: [n], isOther: false } : { chosen: on ? [...form.chosen, n].sort((a, b) => a - b) : form.chosen.filter((x) => x !== n) })} data={String(n)}>
                  <span dir="auto">{option}</span>
                </Option>
              ))}
              <Option type={q.kind === 'choice' ? 'radio' : 'checkbox'} name={`${id}-o`} checked={form.isOther} onChange={(on) => change(q.kind === 'choice' ? { chosen: [], isOther: true } : { isOther: on })} data="other">
                {t('specs.questionSets.mine.other')}
              </Option>
              {form.isOther && (
                <Labelled id={`${id}-other`} label={t('specs.questionSets.mine.otherWhat')} fault={wrong('other')}>
                  <input id={`${id}-other`} type="text" dir="auto" autoComplete="off" value={form.other} onChange={(e) => change({ other: e.target.value })} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-other`, { fault: wrong('other') })} data-answer-other="" />
                </Labelled>
              )}
              {fault?.field === 'chosen' && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{wrong('chosen')}</p>}
            </fieldset>
          )}
          {q.kind === 'number' && (
            <Labelled id={`${id}-number`} label={q.unit ? t('specs.questionSets.mine.numberOf', { unit: q.unit }) : t('specs.questionSets.mine.number')} fault={wrong('number')}>
              <input id={`${id}-number`} type="text" inputMode="decimal" autoComplete="off" value={form.number} disabled={busy} onChange={(e) => change({ number: e.target.value })} className={`${FIELD} max-w-60 ${INVALID}`} {...describedBy(`${id}-number`, { fault: wrong('number') })} data-answer-number="" />
            </Labelled>
          )}
          {q.kind === 'text' && (
            <Labelled id={`${id}-words`} label={t('specs.questionSets.mine.words')} fault={wrong('words')}>
              <textarea id={`${id}-words`} rows={5} dir="auto" value={form.words} disabled={busy} onChange={(e) => change({ words: e.target.value })} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-words`, { fault: wrong('words') })} data-answer-words="" />
            </Labelled>
          )}
          {noteOpen ? (
            <Labelled id={`${id}-note`} label={t('specs.questionSets.mine.note')} hint={t('specs.questionSets.mine.noteHint')} fault={wrong('note')}>
              <textarea id={`${id}-note`} rows={3} dir="auto" value={form.note} disabled={busy} onChange={(e) => change({ note: e.target.value })} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-note`, { hint: id, fault: wrong('note') })} data-answer-note="" />
            </Labelled>
          ) : (
            <button type="button" className="w-fit rounded-sm text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => { setNoteOpen(true); requestAnimationFrame(() => area.current?.querySelector<HTMLElement>('[data-answer-note]')?.focus()) }} data-answer-note-open="">{t('specs.questionSets.mine.addNote')}</button>
          )}
          <SpecsProblemNotice problem={problem} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-answer-next="">{t(busy ? 'specs.questionSets.form.saving' : isLast ? 'specs.questionSets.mine.finish' : 'specs.questionSets.mine.next')}</PrimaryButton>
            {!isFirst && <SecondaryButton onClick={onBack} disabled={busy} data-answer-back="">{t('specs.questionSets.mine.back')}</SecondaryButton>}
            <SecondaryButton onClick={onOverview} disabled={busy} data-answer-overview="">{t('specs.questionSets.mine.overview')}</SecondaryButton>
          </div>
          <div className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-4">
            <SecondaryButton
              onClick={() => {
                if (charsOf(note) > L.noteChars) return setFault({ fault: { key: 'specs.questionSets.form.tooLong', values: { max: L.noteChars } }, field: 'note' })
                send({ answer: 'unknown', ...(note ? { note } : {}) })
              }}
              disabled={busy}
              data-answer-unknown=""
            >
              {t('specs.questionSets.mine.unknown')}
            </SecondaryButton>
            <SecondaryButton
              onClick={() => {
                onNeedPeople?.()
                setPassing(true)
              }}
              disabled={busy}
              data-answer-pass=""
            >
              {t('specs.questionSets.mine.pass')}
            </SecondaryButton>
          </div>
        </form>
      )}
      {passing && <SpecsProblemNotice problem={problem} />}
    </div>
  )
}

const oneNote = (text: string) => text.trim()

function Option({ type, name, checked, onChange, data, children }: { type: 'radio' | 'checkbox'; name: string; checked: boolean; onChange(on: boolean): void; data: string; children: ReactNode }) {
  return (
    <label className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-label ${checked ? 'border-accent bg-accent-tint' : 'border-[color:var(--border-control)]'}`}>
      <input type={type} name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 shrink-0 accent-accent-solid" data-answer-option={data} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </label>
  )
}

/** Who else knows: a member of the organisation, who gets the question at once, or a name for the sender. */
function PassOn({ people, me, busy, note, onTyped, onClose, onPass }: { people: PeopleLoad | null; me: string | null; busy: boolean; note: string; onTyped(typed: boolean): void; onClose(): void; onPass(body: AnswerQuestionBody): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [how, setHow] = useState<'member' | 'name'>(people ? 'member' : 'name')
  const [person, setPerson] = useState<Member | null>(null)
  const [who, setWho] = useState('')
  const [tried, setTried] = useState(false)
  const field = useRef<HTMLFormElement>(null)
  useEffect(() => {
    field.current?.querySelector<HTMLElement>('input[type="text"], [role="combobox"]')?.focus()
  }, [how])
  const name = oneLine(who)
  const nameFault = charsOf(name) > L.whoChars ? t('specs.questionSets.form.tooLong', { max: L.whoChars }) : null
  return (
    <form
      ref={field}
      noValidate
      className="flex min-w-0 flex-col gap-4 rounded-md border border-border p-4"
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => {
        event.preventDefault()
        setTried(true)
        const more = note ? { note } : {}
        if (how === 'member') {
          if (person) onPass({ answer: 'passed', to: person.userId, ...more })
        } else if (!nameFault) onPass({ answer: 'passed', ...(name ? { who: name } : {}), ...more })
      }}
      data-answer-passing={how}
    >
      <h3 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.questionSets.mine.pass')}</h3>
      {people && (
        <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1" disabled={busy}>
          <legend className="sr-only">{t('specs.questionSets.mine.passHow')}</legend>
          {(['member', 'name'] as const).map((h) => (
            <label key={h} className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-how`} checked={how === h} onChange={() => setHow(h)} data-answer-pass-how={h} />
              {t(h === 'member' ? 'specs.questionSets.mine.passMember' : 'specs.questionSets.mine.passName')}
            </label>
          ))}
        </fieldset>
      )}
      {how === 'member' && people ? (
        <div className="flex min-w-0 flex-col gap-1">
          <PersonInput people={people} exclude={new Set(me ? [me] : [])} busy={busy} label={t('specs.questionSets.mine.passTo')} value={person} onChange={(p) => { setPerson(p); onTyped(p !== null) }} {...(tried && !person ? { problem: t('specs.questionSets.ask.noPerson') } : {})} />
          <p className="text-label-sm text-foreground/70">{t('specs.questionSets.mine.passToHint')}</p>
        </div>
      ) : (
        <Labelled id={`${id}-who`} label={t('specs.questionSets.mine.who')} hint={t('specs.questionSets.mine.whoHint')} fault={tried ? nameFault : null}>
          <input id={`${id}-who`} type="text" dir="auto" autoComplete="off" value={who} disabled={busy} onChange={(e) => { setWho(e.target.value); onTyped(e.target.value.trim() !== '') }} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-who`, { hint: id, fault: tried ? nameFault : null })} data-answer-who="" />
        </Labelled>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-answer-pass-send="">{t(busy ? 'specs.questionSets.form.saving' : 'specs.questionSets.mine.passSend')}</PrimaryButton>
        <SecondaryButton onClick={onClose} disabled={busy} data-answer-pass-close="">{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** Everything that was said, each answer with the way to change it (unit tests render it with `react-dom/server`). */
export function Overview({ set, begun = {}, until, onChange }: { set: MyQuestionSet; begun?: Readonly<Record<string, unknown>>; until: string; onChange(at: number): void }) {
  const { t } = useTranslation()
  const { number, list } = useWords()
  const heading = useRef<HTMLHeadingElement>(null)
  const waiting = set.items.filter((q) => q.state === 'waiting').length
  useEffect(() => {
    if (isFocusLost()) heading.current?.focus()
  }, [])
  const words = (q: MyQuestion) =>
    q.state === 'waiting' ? t('specs.questionSets.mine.noAnswer') : q.state === 'unknown' ? t('specs.questionSets.mine.unknown') : q.state === 'passed' ? t(q.who ? 'specs.questionSets.mine.saidWho' : 'specs.questionSets.mine.saidPassed', { who: q.who ?? '' }) : givenWords(q, q.given, number, list)
  return (
    <section className="flex min-w-0 flex-col gap-3" data-answer-overview-of={set.items.length} data-answer-waiting={waiting}>
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{t(!set.open ? 'specs.questionSets.mine.yours' : waiting === 0 ? 'specs.questionSets.mine.thanks' : 'specs.questionSets.mine.overview')}</h2>
      {set.open && <p className="text-label-sm text-foreground/70">{waiting === 0 ? t('specs.questionSets.mine.changeUntil', { date: until }) : t('specs.questionSets.mine.stillWaiting', { count: waiting })}</p>}
      {set.open && waiting > 0 && <PrimaryButton className="w-fit" onClick={() => onChange(nextWaiting(set.items)!)} data-answer-go-on="">{t('specs.questionSets.mine.goOn')}</PrimaryButton>}
      <ol className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
        {set.items.map((q, i) => (
          <li key={q.askId} className="flex min-w-0 flex-wrap items-start justify-between gap-2 p-3 text-label-sm sm:p-4" data-answer-said={q.state}>
            <div className="flex min-w-0 flex-1 basis-52 flex-col gap-0.5">
              <p className="font-medium wrap-anywhere" dir="auto">{i + 1}. {q.text}</p>
              <p className={`whitespace-pre-wrap wrap-anywhere ${q.state === 'answered' ? '' : 'text-foreground/70'}`} dir="auto" data-answer-given="">{words(q)}</p>
              {q.note && <p className="border-l-2 border-border pl-2 whitespace-pre-wrap text-foreground/70 wrap-anywhere" dir="auto">{q.note}</p>}
              {set.open && q.askId in begun && <p className="font-medium" data-answer-begun="">{t('specs.questionSets.mine.begun')}</p>}
            </div>
            {set.open && <SecondaryButton className="px-3" aria-label={t(q.state === 'waiting' ? 'specs.questionSets.mine.answerOf' : 'specs.questionSets.mine.changeOf', { question: q.text })} onClick={() => onChange(i)} data-answer-change={i + 1}>{t(q.state === 'waiting' ? 'specs.questionSets.mine.answer' : 'specs.questionSets.mine.change')}</SecondaryButton>}
          </li>
        ))}
      </ol>
    </section>
  )
}
