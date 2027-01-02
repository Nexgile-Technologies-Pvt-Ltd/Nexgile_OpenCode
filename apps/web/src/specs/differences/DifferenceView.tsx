/**
 * DFT-3: the question of a difference, answered on one screen: what each side says, "Which one is right?" with an answer for each side
 * and what it changes, what the agent thinks under them, and the ways past it. The page and the sheet beside a document draw the same.
 *
 * - No answer is chosen before: the agent's opinion is a line of its own, and the first answer looks like the others.
 * - An answer is one press. "Somebody else must say", "It is not a difference" and handing it over ask for a person or a reason first,
 *   in their own place, so none of them needs more than one confirmation.
 * - A press is sent with the version that the person saw. Whoever is second reads who was first (409 `decided`, `changed`, `gone`),
 *   and the page shows the difference as it is now.
 * - After an answer it says who decided what and what follows from it (DFT-4), with the links and Next. Only who gave the answer takes it
 *   back here; for the others that stands in the menu of the page.
 * - "Send it to Cowork now" is the answer and the start dialog of the bug in one: the person presses Start there (it costs). Who may not
 *   start anything asks those who may with the same press.
 * - DFT-5: under the agent's opinion it says who is asked: who was asked too because nobody answered, who comes next, and why its person is the
 *   first one. Somebody else can be asked instead, with a line; that line stands above the answers.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CircleCheck, Clock, History, RotateCcw, Sparkles, User, UserPlus, Users } from 'lucide-react'
import { openPointKey, type DecideDifferenceBody, type Difference, type WorkItemDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { browserTimeZone, formatDate, formatDateTime, formatList, formatNumber, startSentence } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useUnsentText } from '../../studio/unsent'
import { documentPath } from '../agent/chat/answer-changes'
import { useMayAsk } from '../agent/may-ask'
import { useWhoCan } from '../components/only-read'
import { ShellLink } from '../components/parts'
import { SPECS_AREA, SPECS_LABEL, SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { RunInCloudDialog } from '../items/RunInCloudDialog'
import { runWords, STATUS_KEYS } from '../items/model'
import { pointProblem, type PointProblem } from '../open-points/model'
import { PointProblemNotice } from '../open-points/parts'
import { differencePath, openPointPath, projectPath, testBugPath, testCasePath, workItemPath } from '../paths'
import { useProjectPeople } from '../project-people'
import { askAboutDifference } from './ask-agent'
import { askedTooWords, firstWords, givenWords, isGiven, nextWords } from './asked'
import { Changes } from './Changes'
import { againWords, coworkOf, followsOf, problemKey, sidesToAsk, type Sentence } from './follows'
import { answersOf, opinionSide, rightOf, sideName, type AnswerView, type Words } from './model'
import { PersonForm, personProblem, PRESS, Spinner, WORDS_MAX } from './PersonForm'
import { bodyOfStays, faultsOfStays, NOT_SAID, StaysFields, type MustStay } from './MustStay'
import { SIDE_ICONS, SideCards } from './SideCards'
import { sayName, sideValue } from './side-words'

export interface DifferenceViewProps {
  client: SpecsClient
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'guest' | 'personal'>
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
/** The names of sides or of people in a sentence. */
const sayAll = (all: readonly Words[], t: T): string => formatList([...new Set(all.map((x) => (x.key === '' ? String(x.values?.name ?? '') : sayName(x, t))))])
const saySentence = ({ key, values, sides }: Sentence, t: T): string => {
  const list = sides && sayAll(sides, t)
  return t(key, { ...values, ...(list === undefined ? {} : { list, sides: startSentence(list) }) })
}
/** What an answer sets in motion, as one text. */
export const followsText = (d: Difference, answer: AnswerView, me: string | null, t: T): string => followsOf(d, answer, me).map((s) => saySentence(s, t)).join(' ')

export function DifferenceView(props: DifferenceViewProps) {
  const { client, org, project, difference: d, onChanged, reload, isInside = false } = props
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? null
  const params = { orgId: org.orgId, projectId: project.id, number: d.number }
  const [doing, setDoing] = useState<string | null>(null)
  const isBusy = useRef(false)
  const [notice, setNotice] = useState<(Words & Pick<PointProblem, 'exists'>) | null>(null)
  const [until, setUntil] = useState<string | null>(null)
  const [cowork, setCowork] = useState<Cowork>(null)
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
        // MAP-5: what the same code is known for already may say the opposite
        const problem = codeOf(error) === 'open_point_exists' ? pointProblem(error) : personProblem(error)
        // read first, so that the words stand beside what they are about
        if (lost || problem.gone || problem.notAllowed) await reload()
        if (!('silent' in problem) || !problem.silent) setNotice(lost ? { key: `specs.differences.lost.${lost}` } : problem)
        return false
      } finally {
        isBusy.current = false
        setDoing(null)
      }
    },
    [onChanged, reload],
  )
  const decide = (name: string, body: DecideDifferenceBody) => run(name, () => client.call('specs.differences.decide', { params, body: { ...body, version: d.version } }), body.answer === 'asked' ? 'ask' : 'answer')
  /** The answer and the start dialog in one press. The dialog opens on the bug that the answer made. */
  const sendToCowork = async (name: string, body: DecideDifferenceBody & { answer: 'code_wrong' }, start: 'may' | 'ask') => {
    setCowork(null)
    let item: WorkItemDetail | null = null
    const isDone = await run(name, async () => {
      const now = await client.call('specs.differences.decide', { params, body: { ...body, ...(start === 'ask' ? { askToStart: true as const } : {}), version: d.version } })
      // the answer stands, also when the bug cannot be read just now: its page has the same dialog
      if (start === 'may' && now.item) item = await client.call('specs.workItems.get', { params: { orgId: org.orgId, key: now.item.key } }).catch(() => null)
      return now
    }, 'answer')
    if (isDone) setCowork(start === 'ask' ? { kind: 'asked' } : item ? { kind: 'dialog', item } : null)
  }
  const isWaiting = d.state === 'open' || d.state === 'asked'
  const isBehind = cowork?.kind === 'dialog'
  useEffect(() => {
    // Nothing behind the start dialog can have the focus: when it came in the same step as the answer, the focus goes there once it is closed
    const to = isBehind ? null : done.current === 'ask' ? asked.current : done.current === 'answer' && !isWaiting ? result.current : null
    if (!to) return
    done.current = null
    to.focus({ preventScroll: true })
    to.scrollIntoView({ block: 'nearest' })
  }, [d, isWaiting, isBehind])

  const takeBack = () => void run('reopen', () => client.call('specs.differences.reopen', { params }))
  const again = () => run('again', () => client.call('specs.differences.work', { params }))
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
      {notice?.exists !== undefined && <PointProblemNotice about="oddity" problem={{ ...notice, exists: notice.exists }} at={{ orgSlug: org.slug, projectKey: project.key }} />}
      {notice && notice.exists === undefined && (
        <p role="alert" className="rounded-lg border border-info/50 bg-info-tint px-3 py-2.5 text-label-sm wrap-anywhere" data-difference-notice={notice.key}>
          {t(notice.key, notice.values)}
        </p>
      )}
      {!isWaiting && <Result {...props} t={t} me={me} doing={doing} headingRef={result} cowork={cowork?.kind === 'asked' || cowork?.kind === 'started' ? cowork.kind : null} onTakeBack={takeBack} onAgain={again} />}
      {!isWaiting && d.changes && (
        <Changes
          projectId={project.id}
          difference={{ ...d, changes: d.changes }}
          place={{ orgSlug: org.slug, projectKey: project.key }}
          doing={doing}
          onAgain={again}
          onTakeTest={(testId) => run('test', () => client.call('specs.differences.takeTest', { params: { ...params, testId } }))}
        />
      )}
      {isWaiting && d.openedAgain && (
        <p className="flex min-w-0 items-start gap-2 text-label-sm text-foreground/80" data-difference-again={d.openedAgain.by}>
          <RotateCcw aria-hidden="true" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{d.openedAgain.problem === null ? t(againWords(d.openedAgain.by).key, { when: formatDateTime(d.openedAgain.at) }) : `${t('specs.differences.again.failed', { when: formatDateTime(d.openedAgain.at) })} ${t(problemKey(d.openedAgain.problem))}`}</span>
        </p>
      )}
      {isWaiting && <DecidedBefore plan={d.plan} orgSlug={org.slug} projectKey={project.key} t={t} />}
      {isWaiting && d.asked && d.state === 'asked' && <Asked d={d} t={t} me={me} boxRef={asked} doing={doing} onTakeBack={takeBack} />}
      {isGiven(d) && <Given d={d} t={t} me={me} boxRef={asked} />}
      {isWaiting && mayAnswer && <Answers {...props} t={t} me={me} doing={doing} decide={decide} sendToCowork={sendToCowork} />}
      {isWaiting && (
        <div className="flex min-w-0 flex-col gap-3">
          <Opinion d={d} t={t} client={client} org={org} project={project} />
          <WhoIsAsked d={d} t={t} me={me} />
        </div>
      )}
      {isWaiting && mayAnswer && (
        <OtherWays
          d={d}
          t={t}
          client={client}
          org={org}
          project={project}
          doing={doing}
          until={until}
          onNot={(reason, mustStay) => decide('not', { answer: 'not_a_difference', reason, ...(mustStay ? { mustStay } : {}) })}
          onHandOver={(userId, words) => run('handOver', () => client.call('specs.differences.handOver', { params, body: { userId, ...(words ? { words } : {}) } }), 'ask')}
          onLater={d.waitsForMe || until ? (isOff) => void putOff(isOff) : null}
        />
      )}
      {isWaiting && !mayAnswer && <WhoCan client={client} org={org} project={project} t={t} />}
      {cowork?.kind === 'dialog' && (
        <RunInCloudDialog
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectKey={project.key}
          itemKey={cowork.item.key}
          projectId={project.id}
          model={cowork.item.model}
          about={runWords(cowork.item)}
          assumptions={cowork.item.assumptions}
          oddities={cowork.item.oddities}
          onClose={() => setCowork(null)}
          onStarted={() => {
            setCowork({ kind: 'started' })
            void reload()
          }}
          onView={() => navigateShell(workItemPath(org.slug, project.key, cowork.item.key))}
        />
      )}
    </div>
  )
}

/** After "Send it to Cowork now": the start dialog of the bug, or what came of it. */
type Cowork = null | { kind: 'dialog'; item: WorkItemDetail } | { kind: 'started' } | { kind: 'asked' }

// ── the answers ───────────────────────────────────────────────────────────────

const CARD = 'relative flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1'

/** An answer's name, and what its button says: which sides then change. */
export function answerWords(d: Difference, answer: AnswerView, t: T): { title: string; press: string } {
  const { lead, wrong } = answer
  const name = startSentence(sayName(sideName(d, lead), t))
  const code = wrong.some((p) => p.kind === 'code')
  const texts = wrong.filter((p) => p.kind !== 'code')
  const press = !code ? (texts.length > 1 ? t('specs.differences.answers.changeTexts') : t(`specs.differences.answers.change.${texts[0]!.kind}`)) : texts.length > 0 ? t('specs.differences.answers.changeOthers') : t('specs.differences.answers.fixCode')
  const says = lead.says === null && lead.readable ? t('specs.differences.answers.saysNothing', { side: name }) : (sideValue(d, lead, t) ?? name)
  return { title: says, press }
}

type AnswersProps = DifferenceViewProps & {
  t: T
  me: string | null
  doing: string | null
  decide(name: string, body: DecideDifferenceBody): Promise<boolean>
  sendToCowork(name: string, body: DecideDifferenceBody & { answer: 'code_wrong' }, start: 'may' | 'ask'): Promise<void>
}

function Answers({ client, org, project, difference: d, isInside, t, me, doing, decide, sendToCowork }: AnswersProps) {
  const who = useWhoCan()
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
          const cowork = coworkOf(d, answer)
          const right = answer.right === undefined ? {} : { right: answer.right }
          return (
            <li key={answer.right ?? answer.lead.kind} className={CARD} data-difference-answer={answer.answer} data-answer-right={answer.right}>
              <h3 id={`${id}-${i}`} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">{words.title}</span>
                <NumberKey n={i + 1} />
              </h3>
              <p id={`${id}-${i}-does`} className="text-label-sm wrap-anywhere text-foreground/80" data-difference-follows="">{followsText(d, answer, me, t)}</p>
              {cowork === 'ask' && <p id={`${id}-${i}-cowork`} className="text-label-sm text-foreground/80" data-difference-asks-to-start="">{t('specs.differences.cowork.asks')}</p>}
              <div className="mt-auto flex min-w-0 flex-wrap items-center gap-2 pt-1">
                <SecondaryButton
                  className={PRESS}
                  disabled={doing !== null || !answer.isAllowed}
                  aria-busy={doing === name || undefined}
                  aria-describedby={`${id}-${i} ${id}-${i}-does`}
                  onClick={() => void decide(name, { answer: answer.answer, ...right })}
                  data-difference-press={answer.answer}
                  data-answer-key={i + 1}
                >
                  {doing === name && <Spinner />}
                  {words.press}
                </SecondaryButton>
                {cowork && (
                  <SecondaryButton
                    className={PRESS}
                    disabled={doing !== null}
                    aria-busy={doing === `${name}-cowork` || undefined}
                    aria-describedby={`${id}-${i} ${id}-${i}-does${cowork === 'ask' ? ` ${id}-${i}-cowork` : ''}`}
                    onClick={() => void sendToCowork(`${name}-cowork`, { answer: 'code_wrong', ...right }, cowork)}
                    data-difference-cowork={cowork}
                  >
                    {doing === `${name}-cowork` && <Spinner />}
                    {t(cowork === 'may' ? 'specs.differences.cowork.now' : 'specs.differences.cowork.ask')}
                  </SecondaryButton>
                )}
              </div>
              {!answer.isAllowed && <p className="text-label-sm text-foreground/80" data-difference-not-allowed="">{who(answer.answer === 'code_wrong' ? 'specs.differences.answers.mayNotCode' : 'specs.differences.answers.mayNotText')}</p>}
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
                orgId={org.orgId}
                project={project}
                label={t('specs.differences.answers.askWhom')}
                without={[me, d.state === 'asked' ? (d.asked?.person.userId ?? null) : null]}
                words={t('specs.differences.answers.askWords')}
                first={d.plan?.ask?.userId ?? null}
                draft={t('specs.differences.answers.askDraft', { question: d.question, sides: startSentence(sayAll(sidesToAsk(d), t)) })}
                press={() => t('specs.differences.answers.askSend')}
                isBusy={doing === 'ask'}
                isLocked={doing !== null}
                onCancel={() => setAsking(false)}
                onPress={async (userId, words) => {
                  if (await decide('ask', { answer: 'asked', userId, ...(words ? { words } : {}) })) setAsking(false)
                }}
              />
            ) : (
              <>
                <p id={`${id}-ask-does`} className="text-label-sm text-foreground/80">{t('specs.differences.answers.asks')}{d.plan?.ask?.name && ` ${t('specs.differences.answers.askThem', { name: d.plan.ask.name })}`}</p>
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
      {count > 0 && (
        <p className="text-label-sm text-foreground/70">
          {t('specs.differences.answers.takeBack')}
          {!isInside && count > 1 && <span className="max-sm:hidden pointer-coarse:hidden" data-difference-keys=""> {t('specs.differences.answers.keys', { last: formatNumber(count) })}</span>}
        </p>
      )}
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

/** QAL-2: the same mistake of the code was decided about already, at another difference or by "Fix the code" at an open point. */
function DecidedBefore({ plan, orgSlug, projectKey, t }: { plan: Difference['plan']; orgSlug: string; projectKey: string; t: T }) {
  const { joins, bugs = [] } = plan ?? {}
  if (!joins && bugs.length === 0) return null
  const all = [
    ...(joins?.difference ? [[differencePath(orgSlug, projectKey, joins.difference), t('specs.differences.sheetTitle', { number: joins.difference })]] : []),
    ...bugs.flatMap((b) => (b.openPoint === null ? [] : [[openPointPath(orgSlug, projectKey, b.openPoint), openPointKey(b.openPoint)]])),
    ...bugs.map((b) => [testBugPath(orgSlug, projectKey, Number(b.key.slice('BUG-'.length))), b.key]),
    ...(joins ? [[workItemPath(orgSlug, projectKey, joins.key), joins.key]] : []),
  ] as Array<[string, string]>
  const links = new Map(all)
  return (
    <p className="flex min-w-0 items-start gap-2 text-label-sm text-foreground/80" data-difference-before="">
      <History aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {t('specs.differences.before.decided')}{' '}
        {[...links].map(([href, words], i) => <Fragment key={href}>{i > 0 && ', '}<ShellLink href={href} className={SPECS_LINK}>{words}</ShellLink></Fragment>)}
      </span>
    </p>
  )
}

// ── what the agent thinks ─────────────────────────────────────────────────────

function Opinion({ d, t, client, org, project }: { d: Difference; t: T } & Pick<DifferenceViewProps, 'client' | 'org' | 'project'>) {
  const mayAsk = useMayAsk(org, project.id, client as never)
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

function OtherWays({ d, t, client, org, project, doing, until, onNot, onHandOver, onLater }: { d: Difference; t: T; doing: string | null; until: string | null; onNot(reason: string, mustStay: MustStay | null): Promise<boolean>; onHandOver(userId: string, words: string): Promise<boolean>; onLater: ((isOff: boolean) => void) | null } & Pick<DifferenceViewProps, 'client' | 'org' | 'project'>) {
  const id = useId()
  const [open, setOpen] = useState<Way | null>(null)
  // there again after another difference, or a look at the page behind the sheet
  const [reason, setReason] = useUnsentText(`difference.not.${d.id}`)
  const [isTried, setTried] = useState(false)
  const maySayStays = d.may.mustStay
  const [stays, setStays] = useState(NOT_SAID)
  const mustStay = maySayStays && stays.is
  const staysFaults = mustStay ? faultsOfStays(stays, t) : null
  const field = useRef<HTMLTextAreaElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const last = useRef<Way | null>(null)
  useEffect(() => {
    if (open === 'not') {
      field.current?.focus({ preventScroll: true })
      form.current?.scrollIntoView({ block: 'nearest' })
    }
    // closed with Cancel: the focus goes back to what opened it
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
          if (staysFaults) return focusSoon(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]'))
          if (doing === null) void onNot(reason.trim(), mustStay ? bodyOfStays(stays) : null).then((isStored) => isStored && setReason(''))
        }}
        onKeyDown={(event) => event.key === 'Escape' && (event.preventDefault(), event.stopPropagation(), setOpen(null))}
        data-difference-not=""
      >
        <label htmlFor={`${id}-reason`} className={SPECS_LABEL}>{t('specs.differences.not.why')}</label>
        <textarea ref={field} id={`${id}-reason`} rows={2} maxLength={WORDS_MAX} value={reason} readOnly={doing !== null} onChange={(event) => setReason(event.target.value)} aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`} className={SPECS_AREA} data-difference-reason="" />
        {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.differences.not.missing')}</p>}
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.differences.not.hint')}</p>
        {maySayStays && <StaysFields stays={stays} faults={isTried ? staysFaults : null} isLocked={doing !== null} t={t} onChange={(next) => setStays((now) => ({ ...now, ...next }))} />}
        <div className="flex min-w-0 flex-wrap gap-2">
          <PrimaryButton type="submit" className={PRESS} disabled={doing !== null} aria-busy={doing === 'not' || undefined} data-difference-not-send="">
            {doing === 'not' && <Spinner />}
            {t(mustStay ? 'specs.differences.not.mustStaySend' : 'specs.differences.not.send')}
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
          orgId={org.orgId}
          project={project}
          label={t('specs.differences.handOver.whom')}
          without={[d.responsible?.userId ?? null]}
          words={t('specs.differences.handOver.words')}
          press={(name) => (name ? t('specs.differences.handOver.send', { name }) : t('specs.differences.handOver.sendNobody'))}
          isBusy={doing === 'handOver'}
          isLocked={doing !== null}
          onCancel={() => setOpen(null)}
          onPress={async (userId, words) => {
            if (!(await onHandOver(userId, words))) return
            // the focus goes to what was done
            last.current = null
            setOpen(null)
          }}
        />
      </div>
    )
  }
  return (
    <div ref={buttons} className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
      {d.may.notADifference && <button type="button" className={quiet} disabled={doing !== null} onClick={() => setOpen('not')} data-difference-way="not">{t('specs.differences.not.open')}</button>}
      {d.may.handOver && !org.personal && <button type="button" className={quiet} disabled={doing !== null} onClick={() => setOpen('handOver')} data-difference-way="handOver">{t('specs.differences.handOver.open')}</button>}
      {onLater && !until && <button type="button" className={quiet} disabled={doing !== null} onClick={() => onLater(true)} data-difference-way="later">{t('specs.differences.later.press')}</button>}
      {onLater && until && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-label-sm" data-difference-later="">
          <Clock aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.differences.later.until', { date: formatDate(until) })}
          <button type="button" className={quiet} disabled={doing !== null} onClick={() => onLater(false)} data-difference-way="today">{t('specs.differences.later.back')}</button>
        </p>
      )}
    </div>
  )
}

// ── who is asked ──────────────────────────────────────────────────────────────

/** Who was asked too because nobody answered, who is next, and why its person is asked first. */
function WhoIsAsked({ d, t, me }: { d: Difference; t: T; me: string | null }) {
  const next = nextWords(d, me, t)
  const first = firstWords(d, me, t)
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm text-foreground/80 empty:hidden" data-difference-who="">
      {askedTooWords(d, me, t).map((words) => (
        <p key={words} className="flex min-w-0 items-start gap-2" data-difference-asked-too="">
          <UserPlus aria-hidden="true" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{words}</span>
        </p>
      ))}
      {next && (
        <p className="flex min-w-0 items-start gap-2" data-difference-asked-next="">
          <Clock aria-hidden="true" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{next}</span>
        </p>
      )}
      {first && (
        <p className="flex min-w-0 items-start gap-2" data-difference-responsible="">
          <User aria-hidden="true" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{first}</span>
        </p>
      )}
    </div>
  )
}

/** Somebody gave it to its person: who, when, and the line for them. */
function Given({ d, t, me, boxRef }: { d: Difference; t: T; me: string | null; boxRef: Ref<HTMLDivElement> }) {
  const { userId, words } = d.responsible!
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm" data-difference-given={me !== null && userId === me ? 'me' : 'other'} ref={boxRef} tabIndex={-1}>
      <p className="font-medium wrap-anywhere">{givenWords(d, me, t)}</p>
      {words && <blockquote dir="auto" className="border-s-2 border-border ps-2 wrap-anywhere whitespace-pre-line text-foreground/80">{words}</blockquote>}
    </div>
  )
}

function Asked({ d, t, me, boxRef, doing, onTakeBack }: { d: Difference; t: T; me: string | null; boxRef: Ref<HTMLDivElement>; doing: string | null; onTakeBack(): void }) {
  const { person, by, at, words } = d.asked!
  const unnamed = t('specs.members.unnamed')
  const isMe = me !== null && person.userId === me
  const isByMe = me !== null && by.userId === me
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm" data-difference-asked={isMe ? 'me' : 'other'} ref={boxRef} tabIndex={-1}>
      <p className="font-medium wrap-anywhere">{t(isMe ? 'specs.differences.asked.you' : isByMe ? 'specs.differences.asked.byYou' : 'specs.differences.asked.person', { by: by.name ?? unnamed, name: person.name ?? unnamed, when: formatDateTime(at) })}</p>
      {words && <blockquote dir="auto" className="border-s-2 border-border ps-2 wrap-anywhere whitespace-pre-line text-foreground/80">{words}</blockquote>}
      {isByMe && d.may.reopen && (
        <button type="button" className={`${SPECS_LINK_ACTION} min-h-9 self-start text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`} disabled={doing !== null} aria-busy={doing === 'reopen' || undefined} onClick={onTakeBack} data-difference-take-back="">
          {t('specs.differences.asked.takeBack')}
        </button>
      )}
    </div>
  )
}

/** For who only reads: who answers it. */
function WhoCan({ client, org, project, t }: Pick<DifferenceViewProps, 'client' | 'org' | 'project'> & { t: T }) {
  const who = useWhoCan()
  const { assignees } = useProjectPeople(client, org.orgId, { id: project.id, guest: project.guest as never })
  const people = assignees.flatMap((p) => p.displayName ?? [])
  const shown = people.slice(0, 3)
  const list = people.length > shown.length ? [...shown, t('specs.differences.whoCan.more', { count: people.length - shown.length })] : shown
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm" data-difference-who-can="">
      <p className="font-medium">{t('specs.differences.whoCan.read')}</p>
      <p className="wrap-anywhere text-foreground/80">{list.length > 0 ? who('specs.differences.whoCan.people', { names: formatList(list) }) : who('specs.differences.whoCan.roles')}</p>
    </div>
  )
}

// ── what was done ─────────────────────────────────────────────────────────────

function Result({ org, project, difference: d, next, isInside, t, me, doing, headingRef, cowork, onTakeBack, onAgain }: DifferenceViewProps & { t: T; me: string | null; doing: string | null; headingRef: Ref<HTMLHeadingElement>; cowork: 'started' | 'asked' | null; onTakeBack(): void; onAgain(): Promise<boolean> }) {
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
        {cowork && <p role="status" className="ps-6 text-label-sm wrap-anywhere" data-difference-sent={cowork}>{t(cowork === 'started' ? 'specs.differences.cowork.started' : 'specs.differences.cowork.asked')}</p>}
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
        {d.state === 'code_wrong' && !d.item && d.may.again && (
          <SecondaryButton className={PRESS} disabled={doing !== null} aria-busy={doing === 'again' || undefined} onClick={() => void onAgain()} data-difference-make-bug="">
            {doing === 'again' && <Spinner />}
            {t('specs.differences.decided.makeBug')}
          </SecondaryButton>
        )}
        {isMine && !isGone && d.may.reopen && (
          <button type="button" className={`${SPECS_LINK_ACTION} min-h-9 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`} disabled={doing !== null} aria-busy={doing === 'reopen' || undefined} onClick={onTakeBack} data-difference-take-back="">
            {t('specs.differences.takeBack')}
          </button>
        )}
      </div>
    </section>
  )
}

const ENDS = { code: 'specs.differences.answers.endsWithCode', text: 'specs.differences.answers.endsWithText', both: 'specs.differences.answers.endsWithBoth' } as const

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
      const wrong = answer && sayAll(answer.wrong.map((p) => sideName(d, p)), t)
      if (answer && wrong) lines.push(<>{t('specs.differences.answers.hasToChange', { count: new Set(answer.wrong.map((p) => sayName(sideName(d, p), t))).size, sides: startSentence(wrong) })} {t(ENDS[d.state === 'text_wrong' ? 'text' : answer.wrong.some((p) => p.kind !== 'code') ? 'both' : 'code'])}</>)
      if (d.beforeMerge) lines.push(t('specs.differences.follows.afterMerge'))
      else if (d.state === 'code_wrong' && !d.item) lines.push(t('specs.differences.decided.noBug'))
    }
  }
  if (decision?.reason) lines.push(<blockquote dir="auto" className="border-s-2 border-border ps-2 whitespace-pre-line text-foreground/80">{decision.reason}</blockquote>)
  if (d.mustStay) lines.push(<span data-difference-must-stay={d.mustStay.number}>{t('specs.differences.not.mustStayKept')} {link(openPointPath(place.orgSlug, place.projectKey, d.mustStay.number), d.mustStay.title)}</span>)
  if (d.item) {
    const isClosed = d.item.status === 'done' || d.item.status === 'canceled'
    const status = STATUS_KEYS[d.item.status as keyof typeof STATUS_KEYS]
    lines.push(<span data-difference-item={d.item.key}>{t(d.state === 'gone' && !isClosed ? 'specs.differences.ended.bugOpen' : 'specs.differences.decided.item')} {link(workItemPath(place.orgSlug, place.projectKey, d.item.key), `${d.item.key} ${d.item.title}`)}{status && ` (${t(status)})`}</span>)
  }
  if (d.test) lines.push(<span data-difference-test={d.test.key}>{t(d.test.status === 'draft' ? 'specs.differences.decided.testDraft' : 'specs.differences.decided.test')} {link(testCasePath(place.orgSlug, place.projectKey, Number(d.test.key.replace(/^\D+/, ''))), `${d.test.key} ${d.test.title}`)}</span>)
  return { title, lines }
}

function decidedBy(d: Difference, me: string | null, t: T): string {
  const { by, at } = d.decision!
  const when = formatDateTime(at)
  return me !== null && by.userId === me ? t('specs.differences.decided.byYou', { when }) : t('specs.differences.decided.by', { name: by.name ?? t('specs.members.unnamed'), when })
}
