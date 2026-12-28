/**
 * DFT-3: the question of a difference, answered on one screen: what each side says, "Which one is right?" with an answer for each side
 * and what it changes, what the agent thinks under them, and the ways past it. The page and the sheet beside a document draw the same.
 *
 * - No answer is chosen before: the agent's opinion is a line of its own, and the first answer looks like the others.
 * - An answer is one press. "Somebody else must say", "It is not a difference" and handing it over ask for a person or a reason first,
 *   in their own place, so none of them needs more than one confirmation.
 * - A press is sent with the version that the person saw. Whoever is second reads who was first (409 `decided`, `changed`, `gone`),
 *   and the page shows the difference as it is now.
 * - After an answer it says who decided what, with the links and Next. Only who gave the answer takes it back here; for the others that
 *   stands in the menu of the page.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CircleCheck, Clock, LoaderCircle, Sparkles, Users } from 'lucide-react'
import type { DecideDifferenceBody, Difference } from '@nexgile/platform-client'
import { browserTimeZone, formatDate, formatDateTime, formatList, formatNumber, startSentence } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { documentPath } from '../agent/chat/answer-changes'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { ShellLink } from '../components/parts'
import { PersonInput } from '../components/PersonPicker'
import { SPECS_AREA, SPECS_LABEL, SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { Pickable } from '../org-people'
import { differencePath, projectPath, workItemPath } from '../paths'
import { useProjectPeople, type ProjectPerson } from '../project-people'
import { specsProblem } from '../specs-errors'
import { askAboutDifference } from './ask-agent'
import { answersOf, opinionSide, rightOf, sideName, type AnswerView, type Words } from './model'
import { SIDE_ICONS, SideCards } from './SideCards'

export interface DifferenceViewProps {
  client: SpecsClient
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'guest'>
  project: { id: string; key: string; guest?: boolean | undefined }
  difference: Difference
  /** What an action answered. */
  onChanged(difference: Difference): void
  reload(): Promise<void>
  /** The next one that waits; null when there is none, undefined where nobody goes through them. */
  next?: { href: string; onPress(): void } | null
  /** The view stands in the side sheet. */
  isInside?: boolean
}

type T = (key: string, values?: Record<string, unknown>) => string
/** `the requirement`, `the requirement and the code`. */
const names = (d: Difference, places: AnswerView['wrong'], t: T): string => formatList([...new Set(places.map((p) => sayName(sideName(d, p), t)))])
const sayName = ({ key, values }: Words, t: T) => t(key, values)

export function DifferenceView(props: DifferenceViewProps) {
  const { client, org, project, difference: d, onChanged, reload, isInside = false } = props
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? null
  const params = { orgId: org.orgId, projectId: project.id, number: d.number }
  const [doing, setDoing] = useState<string | null>(null)
  const isBusy = useRef(false)
  const [notice, setNotice] = useState<Words | null>(null)
  const [until, setUntil] = useState<string | null>(null)
  const result = useRef<HTMLHeadingElement>(null)
  const asked = useRef<HTMLDivElement>(null)
  /** What this person just did: the focus goes to what was done. */
  const done = useRef<'answer' | 'ask' | null>(null)

  /** One at a time. What the server says about it, or the words why not. */
  const run = useCallback(
    async (name: string, call: () => Promise<Difference | null>, does: 'answer' | 'ask' | null = null): Promise<boolean> => {
      if (isBusy.current) return false
      isBusy.current = true
      setDoing(name)
      setNotice(null)
      try {
        const now = await call()
        done.current = does
        if (now) onChanged(now)
        return true
      } catch (error) {
        const reason = reasonOf(error)
        const lost = reason === 'decided' || reason === 'changed' || reason === 'gone' ? reason : null
        const problem = specsProblem(error)
        // read first, so that the words stand beside what they are about
        if (lost || problem.gone || problem.notAllowed) await reload()
        if (!problem.silent) setNotice(lost ? { key: `specs.differences.lost.${lost}` } : problem)
        return false
      } finally {
        isBusy.current = false
        setDoing(null)
      }
    },
    [onChanged, reload],
  )
  const decide = (name: string, body: DecideDifferenceBody) => run(name, () => client.call('specs.differences.decide', { params, body: { ...body, version: d.version } }), body.answer === 'asked' ? 'ask' : 'answer')
  const isWaiting = d.state === 'open' || d.state === 'asked'
  useEffect(() => {
    const to = done.current === 'ask' ? asked.current : done.current === 'answer' && !isWaiting ? result.current : null
    if (!to) return
    done.current = null
    to.focus({ preventScroll: true })
    to.scrollIntoView({ block: 'nearest' })
  }, [d, isWaiting])

  const putOff = (isOff: boolean) =>
    run('later', async () => {
      const answer = await client.call('specs.projects.putOff', { params: { orgId: org.orgId, projectId: project.id, kind: 'difference', id: d.id }, body: { putOff: isOff, timeZone: browserTimeZone() ?? 'UTC' } })
      setUntil(answer.until)
      return null
    })

  const mayAnswer = d.may.codeWrong || d.may.textWrong || d.may.notADifference || d.may.ask
  return (
    <div className="flex min-w-0 flex-col gap-5" data-difference={d.number} data-difference-state={d.state} data-difference-version={d.version}>
      <SideCards difference={d} isInside={isInside} />
      {notice && (
        <p role="alert" className="rounded-lg border border-info/50 bg-info-tint px-3 py-2.5 text-label-sm wrap-anywhere" data-difference-notice={notice.key}>
          {t(notice.key, notice.values)}
        </p>
      )}
      {!isWaiting && <Result {...props} t={t} me={me} doing={doing} headingRef={result} onTakeBack={() => void run('reopen', () => client.call('specs.differences.reopen', { params }))} />}
      {isWaiting && d.asked && d.state === 'asked' && <Asked d={d} t={t} me={me} boxRef={asked} />}
      {isWaiting && mayAnswer && <Answers {...props} t={t} me={me} doing={doing} decide={decide} />}
      {isWaiting && <Opinion d={d} t={t} client={client} org={org} project={project} />}
      {isWaiting && mayAnswer && (
        <OtherWays
          d={d}
          t={t}
          client={client}
          org={org}
          project={project}
          doing={doing}
          until={until}
          onNot={(reason) => decide('not', { answer: 'not_a_difference', reason })}
          onHandOver={(userId) => run('handOver', () => client.call('specs.differences.handOver', { params, body: { userId } }))}
          onLater={d.waitsForMe || until ? (isOff) => void putOff(isOff) : null}
        />
      )}
      {isWaiting && !mayAnswer && <WhoCan {...props} t={t} />}
    </div>
  )
}

// ── the answers ───────────────────────────────────────────────────────────────

const CARD = 'relative flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1'
const PRESS = 'min-h-9 min-w-0 max-w-full text-center wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'

function Spinner({ t }: { t: T }) {
  return (
    <>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      <span role="status" className="sr-only">{t('specs.pieces.waiting')}</span>
    </>
  )
}

/** What the press does, on its button: which sides then change. */
export function answerWords(d: Difference, answer: AnswerView, t: T): { title: string; does: string; press: string } {
  const { lead, wrong } = answer
  const name = startSentence(sayName(sideName(d, lead), t))
  const code = wrong.some((p) => p.kind === 'code')
  const texts = wrong.filter((p) => p.kind !== 'code')
  const press = !code ? (texts.length > 1 ? t('specs.differences.answers.changeTexts') : t(`specs.differences.answers.change.${texts[0]!.kind}`)) : texts.length > 0 ? t('specs.differences.answers.changeOthers') : t('specs.differences.answers.fixCode')
  const says = lead.says === null && lead.readable ? t('specs.differences.answers.saysNothing', { side: name }) : lead.value ? t('specs.differences.answers.value', { side: name, value: lead.value }) : name
  return { title: says, does: t('specs.differences.answers.hasToChange', { count: new Set(wrong.map((p) => sayName(sideName(d, p), t))).size, sides: startSentence(names(d, wrong, t)) }), press }
}

function Answers({ client, org, project, difference: d, isInside, t, me, doing, decide }: DifferenceViewProps & { t: T; me: string | null; doing: string | null; decide(name: string, body: DecideDifferenceBody): Promise<boolean> }) {
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const answers = answersOf(d)
  const [isAsking, setAsking] = useState(false)
  const count = answers.length + (d.may.ask ? 1 : 0)
  useNumberKeys(box, count)
  const between = !d.places.some((p) => p.kind === 'code')
  return (
    <section ref={box} aria-labelledby={`${id}-title`} className="@container flex min-w-0 flex-col gap-3" data-difference-answers="">
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t(between ? 'specs.differences.answers.whichText' : 'specs.differences.answers.which')}</h2>
      {answers.length < 2 && <p className="text-label-sm text-foreground/80" data-difference-one-side="">{t('specs.differences.answers.oneSide')}</p>}
      <ul className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 ${isAsking ? 'items-start' : ''} ${count === 2 || count === 4 ? '@xl:grid-cols-[repeat(2,minmax(0,1fr))]' : '@3xl:grid-cols-[repeat(3,minmax(0,1fr))]'}`}>
        {answers.map((answer, i) => {
          const words = answerWords(d, answer, t)
          const Icon = SIDE_ICONS[answer.lead.kind]
          const name = `answer-${i}`
          return (
            <li key={answer.right ?? answer.lead.kind} className={CARD} data-difference-answer={answer.answer} data-answer-right={answer.right}>
              <h3 id={`${id}-${i}`} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">{words.title}</span>
                <NumberKey n={i + 1} />
              </h3>
              <p id={`${id}-${i}-does`} className="text-label-sm text-foreground/80">{words.does} {t(answer.answer === 'code_wrong' ? 'specs.differences.answers.endsWithCode' : 'specs.differences.answers.endsWithText')}</p>
              <div className="mt-auto flex min-w-0 flex-wrap items-center gap-2 pt-1">
                <SecondaryButton
                  className={PRESS}
                  disabled={doing !== null || !answer.isAllowed}
                  aria-busy={doing === name || undefined}
                  aria-describedby={`${id}-${i} ${id}-${i}-does`}
                  onClick={() => void decide(name, { answer: answer.answer, ...(answer.right === undefined ? {} : { right: answer.right }) })}
                  data-difference-press={answer.answer}
                  data-answer-key={i + 1}
                >
                  {doing === name && <Spinner t={t} />}
                  {words.press}
                </SecondaryButton>
              </div>
              {!answer.isAllowed && <p className="text-label-sm text-foreground/80" data-difference-not-allowed="">{t(answer.answer === 'code_wrong' ? 'specs.differences.answers.mayNotCode' : 'specs.differences.answers.mayNotText')}</p>}
            </li>
          )
        })}
        {d.may.ask && (
          <li className={CARD} data-difference-answer="asked">
            <h3 id={`${id}-ask`} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
              <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{t('specs.differences.answers.somebodyElse')}</span>
              <NumberKey n={count} />
            </h3>
            {isAsking ? (
              <PersonForm
                client={client}
                org={org}
                project={project}
                t={t}
                label={t('specs.differences.answers.askWhom')}
                without={[me, d.state === 'asked' ? (d.asked?.person.userId ?? null) : null]}
                words={t('specs.differences.answers.askWords')}
                press={t('specs.differences.answers.askSend')}
                isBusy={doing === 'ask'}
                isLocked={doing !== null}
                onCancel={() => setAsking(false)}
                onPress={async (userId, words) => {
                  if (await decide('ask', { answer: 'asked', userId, ...(words ? { words } : {}) })) setAsking(false)
                }}
              />
            ) : (
              <>
                <p id={`${id}-ask-does`} className="text-label-sm text-foreground/80">{t('specs.differences.answers.asks')}</p>
                <div className="mt-auto pt-1">
                  <SecondaryButton className={PRESS} disabled={doing !== null} aria-describedby={`${id}-ask ${id}-ask-does`} onClick={() => setAsking(true)} data-difference-press="asked" data-answer-key={count}>
                    {t('specs.differences.answers.ask')}
                  </SecondaryButton>
                </div>
              </>
            )}
          </li>
        )}
      </ul>
      {!isInside && count > 1 && <p className="text-label-sm text-foreground/70 max-sm:hidden pointer-coarse:hidden" data-difference-keys="">{t('specs.differences.answers.keys', { last: formatNumber(count) })}</p>}
    </section>
  )
}

const NumberKey = ({ n }: { n: number }) => (
  <kbd aria-hidden="true" className="ms-auto shrink-0 rounded-sm border border-border px-1.5 text-caption text-foreground/70 max-sm:hidden pointer-coarse:hidden">{formatNumber(n)}</kbd>
)

/** 1, 2, 3: the focus goes to that answer's button, and Enter presses it. A number alone decides nothing. */
function useNumberKeys(box: RefObject<HTMLElement | null>, count: number): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const n = Number(event.key)
      if (!Number.isInteger(n) || n < 1 || n > count) return
      const at = event.target
      if (at instanceof HTMLElement && (at.isContentEditable || at.closest('input, textarea, select, [role="menu"], [role="listbox"], [role="dialog"], [data-agent-drawer]'))) return
      if (document.querySelector(':modal')) return
      const own = box.current
      if (!own || own.closest('[inert]')) return
      const button = own.querySelector<HTMLButtonElement>(`[data-answer-key="${n}"]`)
      if (!button) return
      event.preventDefault()
      button.focus()
      button.scrollIntoView({ block: 'nearest' })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [box, count])
}

// ── a person, and a few words ─────────────────────────────────────────────────

const WORDS_MAX = 1000
/** Those who may answer, without those who only have a part of the project: they may not see every side. */
const choicesOf = (people: readonly ProjectPerson[]): Pickable[] => people.filter((p) => !p.onPart).map(({ userId, displayName }) => ({ userId, displayName, email: null }))

function PersonForm({ client, org, project, t, label, without, words, press, isBusy, isLocked, onCancel, onPress }: Pick<DifferenceViewProps, 'client' | 'org' | 'project'> & { t: T; label: string; without: ReadonlyArray<string | null>; words?: string; press: string; isBusy: boolean; isLocked: boolean; onCancel(): void; onPress(userId: string, words: string): Promise<void> }) {
  const id = useId()
  const { assignees, isRead } = useProjectPeople(client, org.orgId, { id: project.id, guest: project.guest as never })
  const [person, setPerson] = useState<Pickable | null>(null)
  const [text, setText] = useState('')
  const [isTried, setTried] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    // with its buttons, which can stand below the edge of the page
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const left = new Set(without.filter((one): one is string => one !== null))
  const choices = choicesOf(assignees)
  const isNobody = isRead === true && choices.every((p) => left.has(p.userId))
  const send = () => {
    setTried(true)
    if (!person) return field.current?.focus()
    void onPress(person.userId, text.trim())
  }
  return (
    <form
      ref={form}
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!isLocked) send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }}
      data-difference-person-form=""
    >
      <PersonInput<Pickable>
        people={isRead ? { status: 'ready', value: { people: choices, truncated: false } } : { status: 'loading' }}
        exclude={left}
        hint={t(isNobody ? 'specs.differences.person.nobody' : 'specs.differences.person.hint')}
        busy={isBusy}
        label={label}
        value={person}
        onChange={setPerson}
        onEnter={send}
        inputRef={field}
        {...(isTried && !person ? { problem: t('specs.differences.person.choose') } : {})}
      />
      {words && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-words`} className={SPECS_LABEL}>{words}</label>
          <textarea id={`${id}-words`} rows={2} maxLength={WORDS_MAX} value={text} readOnly={isBusy} onChange={(event) => setText(event.target.value)} className={SPECS_AREA} data-difference-words="" />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className={PRESS} disabled={isLocked} aria-busy={isBusy || undefined} data-difference-person-send="">
          {isBusy && <Spinner t={t} />}
          {press}
        </PrimaryButton>
        <SecondaryButton className={PRESS} disabled={isBusy} onClick={onCancel} data-difference-cancel="">{t('specs.differences.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

// ── what the agent thinks ─────────────────────────────────────────────────────

function Opinion({ d, t, client, org, project }: { d: Difference; t: T } & Pick<DifferenceViewProps, 'client' | 'org' | 'project'>) {
  const mayAsk = guestMayAsk(org.guest, useAgentReadiness(org.guest ? client as never : null, org.orgId, project.id))
  const isOn = useFlag('specs.agent_chat', org.orgId)
  const side = opinionSide(d)
  const canAsk = mayAsk && isOn
  if (!d.opinion && !canAsk) return null
  const reason = d.opinion?.reason
  return (
    <section aria-label={t('specs.differences.opinion.label')} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-accent/25 bg-accent-tint px-4 py-3" data-difference-opinion={d.opinion?.side ?? 'none'}>
      <p className="flex min-w-0 flex-1 basis-80 items-start gap-2 text-label-sm">
        <Sparkles aria-hidden="true" className="mt-px size-4 shrink-0 text-accent" />
        <span className="min-w-0 wrap-anywhere">
          {d.opinion ? (
            <>
              <b className="font-semibold">{t('specs.differences.opinion.label')}:</b>{' '}
              {side ? t('specs.differences.opinion.side', { side: sayName(sideName(d, side), t) }) : d.opinion.side === 'unsure' ? t('specs.differences.opinion.unsure') : ''} {reason}
            </>
          ) : (
            t('specs.differences.opinion.none')
          )}
        </span>
      </p>
      {canAsk && (
        <SecondaryButton className="min-h-8 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11" onClick={(event) => void askAboutDifference({ org, project, difference: d, from: event.currentTarget, t })} data-difference-ask-agent="">
          {t('specs.differences.opinion.ask')}
        </SecondaryButton>
      )}
    </section>
  )
}

// ── the other ways ────────────────────────────────────────────────────────────

type Way = 'not' | 'handOver'

function OtherWays({ d, t, client, org, project, doing, until, onNot, onHandOver, onLater }: { d: Difference; t: T; doing: string | null; until: string | null; onNot(reason: string): Promise<boolean>; onHandOver(userId: string): Promise<boolean>; onLater: ((isOff: boolean) => void) | null } & Pick<DifferenceViewProps, 'client' | 'org' | 'project'>) {
  const id = useId()
  const [open, setOpen] = useState<Way | null>(null)
  const [reason, setReason] = useState('')
  const [isTried, setTried] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const last = useRef<Way | null>(null)
  useEffect(() => {
    if (open === 'not') {
      field.current?.focus({ preventScroll: true })
      form.current?.scrollIntoView({ block: 'nearest' })
    }
    // closed: the focus goes back to what opened it
    if (open === null && last.current) buttons.current?.querySelector<HTMLElement>(`[data-difference-way="${last.current}"]`)?.focus()
    last.current = open
  }, [open])
  const quiet = `${SPECS_LINK_ACTION} min-h-9 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`
  const isMissing = isTried && reason.trim() === ''
  if (open === 'not') {
    return (
      <form
        ref={form}
        className={CARD}
        onSubmit={(event) => {
          event.preventDefault()
          setTried(true)
          if (reason.trim() === '') return field.current?.focus()
          if (doing === null) void onNot(reason.trim())
        }}
        onKeyDown={(event) => event.key === 'Escape' && (event.preventDefault(), event.stopPropagation(), setOpen(null))}
        data-difference-not=""
      >
        <label htmlFor={`${id}-reason`} className={SPECS_LABEL}>{t('specs.differences.not.why')}</label>
        <textarea ref={field} id={`${id}-reason`} rows={2} maxLength={WORDS_MAX} value={reason} readOnly={doing !== null} onChange={(event) => setReason(event.target.value)} aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`} className={SPECS_AREA} data-difference-reason="" />
        {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.differences.not.missing')}</p>}
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.differences.not.hint')}</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          <PrimaryButton type="submit" className={PRESS} disabled={doing !== null} aria-busy={doing === 'not' || undefined} data-difference-not-send="">
            {doing === 'not' && <Spinner t={t} />}
            {t('specs.differences.not.send')}
          </PrimaryButton>
          <SecondaryButton className={PRESS} disabled={doing !== null} onClick={() => setOpen(null)} data-difference-cancel="">{t('specs.differences.cancel')}</SecondaryButton>
        </div>
      </form>
    )
  }
  if (open === 'handOver') {
    return (
      <div className={CARD} data-difference-hand-over="">
        <PersonForm
          client={client}
          org={org}
          project={project}
          t={t}
          label={t('specs.differences.handOver.whom')}
          without={[d.responsible?.userId ?? null]}
          press={t('specs.differences.handOver.send')}
          isBusy={doing === 'handOver'}
          isLocked={doing !== null}
          onCancel={() => setOpen(null)}
          onPress={async (userId) => {
            if (await onHandOver(userId)) setOpen(null)
          }}
        />
      </div>
    )
  }
  return (
    <div ref={buttons} className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
        {d.may.notADifference && <button type="button" className={quiet} disabled={doing !== null} onClick={() => setOpen('not')} data-difference-way="not">{t('specs.differences.not.open')}</button>}
        {d.may.handOver && <button type="button" className={quiet} disabled={doing !== null} onClick={() => setOpen('handOver')} data-difference-way="handOver">{t('specs.differences.handOver.open')}</button>}
        {onLater && !until && <button type="button" className={quiet} disabled={doing !== null} onClick={() => onLater(true)} data-difference-way="later">{t('specs.differences.later.press')}</button>}
        {onLater && until && (
          <p role="status" className="flex flex-wrap items-center gap-x-2 text-label-sm" data-difference-later="">
            <Clock aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.differences.later.until', { date: formatDate(until) })}
            <button type="button" className={quiet} disabled={doing !== null} onClick={() => onLater(false)} data-difference-way="today">{t('specs.differences.later.back')}</button>
          </p>
        )}
      </div>
      <p className="text-label-sm text-foreground/70" data-difference-responsible="">{lookedAfter(d, t)}</p>
    </div>
  )
}

function lookedAfter(d: Difference, t: T): string {
  if (!d.responsible) return t('specs.differences.responsible.nobody')
  return d.responsible.name ? t('specs.differences.responsible.person', { name: d.responsible.name }) : t('specs.differences.responsible.left')
}

function Asked({ d, t, me, boxRef }: { d: Difference; t: T; me: string | null; boxRef: Ref<HTMLDivElement> }) {
  const { person, by, at, words } = d.asked!
  const unnamed = t('specs.members.unnamed')
  const isMe = me !== null && person.userId === me
  const isByMe = me !== null && by.userId === me
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm" data-difference-asked={isMe ? 'me' : 'other'} ref={boxRef} tabIndex={-1}>
      <p className="font-medium wrap-anywhere">{t(isMe ? 'specs.differences.asked.you' : isByMe ? 'specs.differences.asked.byYou' : 'specs.differences.asked.person', { by: by.name ?? unnamed, name: person.name ?? unnamed, when: formatDateTime(at) })}</p>
      {words && <blockquote dir="auto" className="border-s-2 border-border ps-2 wrap-anywhere whitespace-pre-line text-foreground/80">{words}</blockquote>}
    </div>
  )
}

/** For who only reads: who answers it. */
function WhoCan({ client, org, project, difference: d, t }: DifferenceViewProps & { t: T }) {
  const { assignees } = useProjectPeople(client, org.orgId, { id: project.id, guest: project.guest as never })
  const people = assignees.flatMap((p) => p.displayName ?? [])
  const shown = people.slice(0, 3)
  const list = people.length > shown.length ? [...shown, t('specs.differences.whoCan.more', { count: people.length - shown.length })] : shown
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm" data-difference-who-can="">
      <p className="font-medium">{t('specs.differences.whoCan.read')}</p>
      <p className="wrap-anywhere text-foreground/80">{list.length > 0 ? t('specs.differences.whoCan.people', { names: formatList(list) }) : t('specs.differences.whoCan.roles')} {lookedAfter(d, t)}</p>
    </div>
  )
}

// ── what was done ─────────────────────────────────────────────────────────────

function Result({ org, project, difference: d, next, isInside, t, me, doing, headingRef, onTakeBack }: DifferenceViewProps & { t: T; me: string | null; doing: string | null; headingRef: Ref<HTMLHeadingElement>; onTakeBack(): void }) {
  const isMine = me !== null && d.decision?.by.userId === me
  const isGone = d.state === 'gone'
  const { title, lines } = resultWords(d, me, { orgSlug: org.slug, projectKey: project.key }, t)
  return (
    <section aria-labelledby={`difference-${d.number}-result`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-success/40 bg-success-tint p-4" data-difference-result={d.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 ref={headingRef} id={`difference-${d.number}-result`} tabIndex={-1} className="flex min-w-0 items-start gap-2 rounded-sm text-label-lg font-semibold outline-none">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span className="min-w-0 wrap-anywhere">{title}</span>
        </h2>
        {lines.map((line, i) => <div key={i} className="ps-6 text-label-sm wrap-anywhere">{line}</div>)}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 ps-6">
        {next && (
          <ShellLink
            href={next.href}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              next.onPress()
            }}
            className={`inline-flex items-center justify-center gap-2 rounded-md bg-accent-solid px-4 text-label font-medium text-on-accent no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${PRESS}`}
            data-difference-next="after"
          >
            {t('specs.differences.next')}
            <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
          </ShellLink>
        )}
        {next === null && !isInside && <ShellLink href={projectPath(org.slug, project.key)} className={`${SPECS_LINK} text-label-sm`} data-difference-home="">{t('specs.differences.home')}</ShellLink>}
        {isMine && !isGone && d.may.reopen && (
          <button type="button" className={`${SPECS_LINK_ACTION} min-h-9 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`} disabled={doing !== null} aria-busy={doing === 'reopen' || undefined} onClick={onTakeBack} data-difference-take-back="">
            {t('specs.differences.takeBack')}
          </button>
        )}
      </div>
    </section>
  )
}

/** What was decided or happened, by whom and when, and where it goes on. */
export function resultWords(d: Difference, me: string | null, place: { orgSlug: string; projectKey: string }, t: T): { title: string; lines: ReactNode[] } {
  const lines: ReactNode[] = []
  const { decision, ended } = d
  const link = (href: string, words: string) => <ShellLink key={href} href={href} className={SPECS_LINK}>{words}</ShellLink>
  let title: string
  if (d.state === 'gone') {
    title = t(ended?.why === 'same' ? 'specs.differences.ended.same' : ended?.why === 'not_merged' ? 'specs.differences.ended.notMerged' : 'specs.differences.ended.agree', { number: d.pullRequest?.number ?? '' })
    if (ended) {
      const when = formatDateTime(ended.at)
      const commit = ended.commit?.slice(0, 7)
      const document = ended.document
      const path = document && documentPath({ documentId: document.id, specSlug: document.specSlug, kind: document.kind as never, name: document.name ?? '' }, place)
      if (ended.sameAs) lines.push(link(differencePath(place.orgSlug, place.projectKey, ended.sameAs), t('specs.differences.ended.other', { number: ended.sameAs })))
      if (commit) lines.push(<>{t('specs.differences.ended.byCommit', { when })} {ended.commitUrl ? <a href={ended.commitUrl} target="_blank" rel="noopener noreferrer nofollow" className={SPECS_LINK}>{commit}<span className="sr-only"> {t('specs.sources.newTab')}</span></a> : commit}</>)
      else if (document) lines.push(<>{t('specs.differences.ended.byText', { when })} {path ? link(path, document.specTitle ?? document.title) : (document.specTitle ?? document.title)}</>)
      else if (!ended.sameAs) lines.push(when)
    }
    if (decision) lines.push(<span className="text-foreground/80">{decidedBy(d, me, t)}</span>)
  } else {
    const right = rightOf(d)
    title = d.state === 'not_a_difference' ? t('specs.differences.decided.not') : right ? t('specs.differences.decided.right', { side: startSentence(sayName(sideName(d, right), t)) }) : t(d.state === 'code_wrong' ? 'specs.differences.decided.codeWrong' : 'specs.differences.decided.textWrong')
    if (decision) lines.push(decidedBy(d, me, t))
    if (d.state !== 'not_a_difference') {
      const answer = answersOf(d).find((a) => a.answer === d.state && (right ? a.lead === right || a.right === right.position : true))
      if (answer) lines.push(<>{answerWords(d, answer, t).does} {t(d.state === 'code_wrong' ? 'specs.differences.answers.endsWithCode' : 'specs.differences.answers.endsWithText')}</>)
    }
  }
  if (decision?.reason) lines.push(<blockquote dir="auto" className="border-s-2 border-border ps-2 whitespace-pre-line text-foreground/80">{decision.reason}</blockquote>)
  if (d.item) lines.push(<>{t('specs.differences.decided.item')} {link(workItemPath(place.orgSlug, place.projectKey, d.item.key), `${d.item.key} ${d.item.title}`)}</>)
  return { title, lines }
}

function decidedBy(d: Difference, me: string | null, t: T): string {
  const { by, at } = d.decision!
  const when = formatDateTime(at)
  return me !== null && by.userId === me ? t('specs.differences.decided.byYou', { when }) : t('specs.differences.decided.by', { name: by.name ?? t('specs.members.unnamed'), when })
}
