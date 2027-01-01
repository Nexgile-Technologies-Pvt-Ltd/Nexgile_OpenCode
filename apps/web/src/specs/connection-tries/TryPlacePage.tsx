/**
 * SWI-2: one connection, `/operate/connections/<place>`: what is needed, the try step by step (what to press over there, what to enter here,
 * **Check**), the proof, and the switch: for one organisation, then for all, and off again. Nothing is typed here but the address of an
 * organisation: a secret has no field on this page.
 *
 * A try goes on on the server. Whoever comes back tomorrow, on another computer, sees it as it stood, and so does a second person.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, CircleCheck, CircleDashed, CircleHelp, Clock3, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'
import { CONNECTION_TRY_LIMITS, type ConnectionNumbers, type ConnectionTryDetail, type ConnectionTryStep, type TryPlace } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatNumber } from '../../format'
import { CONNECTION_GUIDES } from '../../guides/guides'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import NotFoundPage from '../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FILTER_SELECT, SPECS_LINK, SPECS_PAGE, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { StateChip, useSeenWords } from './parts'
import { theirWords } from './their-words'
import { costKey, FAMILIES, nameKey, stepKeys, stepPage, stepStateKey, systemKey, TRIES_PATH, tryProblem, whyKeys, wrongKey } from './tries-model'

const REFRESH_MS = 30_000
const DAY = 86_400_000
/** What can be the address of an organisation. Whatever else somebody pastes here is not sent. */
const SLUG = /^[a-z0-9-]{3,40}$/
const CARD = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:p-5`
const PRESS = 'min-h-9 min-w-0 max-w-full gap-2 text-label-sm wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'

/** What is pressed now: one thing at a time on the whole page. */
type Doing = { what: 'start' | 'end' | 'switch' } | { what: 'check'; step: string; answer?: 'yes' | 'no' }

export interface TryActions {
  /** Resolves to whether it was done. */
  press(doing: Doing, call: () => Promise<ConnectionTryDetail>, at: string): Promise<boolean>
  /** Says why something was not even sent. */
  refuse(at: string, problem: SpecsProblem): void
  doing: Doing | null
  problem: { at: string; problem: SpecsProblem } | null
}

export function TryPlacePage({ client, place }: { client: SpecsClient; place: TryPlace }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const name = t(nameKey(place))
  useShellTitle(nameKey(place))
  const [one, setOne] = useState<ConnectionTryDetail | null>(null)
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  const [isReading, setIsReading] = useState(true)
  const [doing, setDoing] = useState<Doing | null>(null)
  const [problem, setProblem] = useState<TryActions['problem']>(null)
  /** What a press ended: every step was seen, or somebody gave the try up. */
  const [news, setNews] = useState<'allDone' | 'ended' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  /** The pressed button goes with its part of the page: the focus goes to what stands there now. */
  const goTo = useRef<string | null>(null)
  useEffect(() => {
    const target = goTo.current && box.current?.querySelector<HTMLElement>(goTo.current)
    if (!target) return
    goTo.current = null
    target.focus()
  })
  const isBusy = useRef(false)
  /** An answer that was asked for before a press says how it stood before it. */
  const turn = useRef(0)
  const read = useCallback(() => {
    const mine = ++turn.current
    setIsReading(true)
    client.call('me.connectionTries.get', { params: { place } }).then(
      (answer) => {
        if (mine !== turn.current) return
        setOne(answer)
        setFailure(null)
        setIsReading(false)
      },
      (error: unknown) => {
        if (mine !== turn.current) return
        setFailure({ error })
        setIsReading(false)
      },
    )
  }, [client, place])
  useEffect(() => {
    const turns = turn
    read()
    return () => void turns.current++
  }, [read])
  usePeriodicRefresh(() => !isBusy.current && read(), REFRESH_MS)

  const press: TryActions['press'] = async (what, call, at) => {
    if (isBusy.current) return false
    isBusy.current = true
    setDoing(what)
    setProblem(null)
    try {
      const answer = await call()
      turn.current++
      if (one && !one.trying && answer.trying) {
        setNews(null)
        goTo.current = '[data-try-part="steps"] h2'
      } else if (one?.trying && !answer.trying) {
        setNews(answer.proof && answer.proof.at !== one.proof?.at ? 'allDone' : 'ended')
        goTo.current = '[data-try-news]'
      }
      setOne(answer)
      setFailure(null)
      setIsReading(false)
      return true
    } catch (error) {
      setProblem({ at, problem: tryProblem(error, one?.trying?.organization.name) })
      // somebody else was first: how it stands now
      if (statusOf(error) === 409) read()
      return false
    } finally {
      isBusy.current = false
      setDoing(null)
    }
  }
  if (failure && statusOf(failure.error) === 404) return <NotFoundPage />
  const actions: TryActions = { press, refuse: (at, why) => setProblem({ at, problem: why }), doing, problem }
  return (
    <div ref={box} className={`${SPECS_PAGE} mx-auto max-w-5xl`} data-try={place} data-ready={one ? '' : undefined} data-try-state={one?.state}>
      <header className="flex min-w-0 flex-col gap-2">
        <ShellLink href={TRIES_PATH} className={`${PROJECT_BACK} w-fit`}><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.tries.back')}</ShellLink>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{name}</h1>
          {one && <StateChip one={one} />}
        </div>
        {one?.trying && (
          <p className={PAGE_DESCRIPTION} data-try-going="">
            {t(one.trying.by ? 'specs.tries.trying' : 'specs.tries.tryingNobody', { organization: one.trying.organization.name, when: formatDateTime(one.trying.since), name: one.trying.by ?? '' })} {t('specs.tries.later')}
          </p>
        )}
      </header>
      {failure && <SpecsProblemNotice problem={tryProblem(failure.error)} onRetry={read} retrying={isReading} />}
      {!one && !failure && <SkeletonRows rows={8} label={t('specs.tries.loadingOne')} />}
      {one?.isOffByHand && <Notice tone="info"><span data-try-off="">{t('specs.tries.offByHand', { key: one.switch })}</span></Notice>}
      {news && one && !one.trying && <p role="status" tabIndex={-1} className={`${SPECS_PANEL} px-4 py-3 text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-try-news={news}>{t(news === 'allDone' ? 'specs.tries.allDone' : 'specs.tries.ended')}</p>}
      {one && (
        <>
          {!one.trying && <Begin client={client} one={one} actions={actions} />}
          {(one.trying || !one.proof) && <Steps client={client} one={one} actions={actions} />}
          <Proof one={one} />
          <Switch client={client} one={one} actions={actions} />
        </>
      )}
    </div>
  )
}

function Section({ title, children, ...data }: { title: string; children: ReactNode; 'data-try-part': string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} {...data}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold outline-none">{title}</h2>
      {children}
    </section>
  )
}

function Turning({ is }: { is: boolean }) {
  return is ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> : null
}

/** Why the press at this place did nothing. The focus goes there: the button may be gone. */
function ProblemAt({ at, actions }: { at: string; actions: TryActions }) {
  const { t } = useTranslation()
  const isHere = actions.problem?.at === at
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isHere) box.current?.focus({ preventScroll: false })
  }, [isHere])
  if (!isHere || actions.problem!.problem.silent) return null
  const { key, values } = actions.problem!.problem
  return <div ref={box} tabIndex={-1} className="outline-none" data-try-problem={key}><Notice>{t(key, values)}</Notice></div>
}

/** What is needed, and the button that begins. */
function Begin({ client, one, actions }: { client: SpecsClient; one: ConnectionTryDetail; actions: TryActions }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState('')
  const org = one.mine.find((o) => o.id === chosen) ?? one.mine[0]
  const isOn = actions.doing?.what === 'start'
  const family = FAMILIES[one.place]
  const guide = family === 'recordings' || family === 'mail' ? null : CONNECTION_GUIDES[one.place as keyof typeof CONNECTION_GUIDES]
  return (
    <Section title={t('specs.tries.needs.title')} data-try-part="needs">
      <ul role="list" className="flex list-disc flex-col gap-1 ps-5">
        {one.needs.map((need) => <li key={need} className="wrap-anywhere">{t(`specs.tries.need.${need}`)}</li>)}
      </ul>
      <p data-try-cost={one.cost}>{t('specs.tries.time', { minutes: formatNumber(one.minutes) })} {t(costKey(one.cost))} {t('specs.tries.madeUpOnly')}</p>
      {guide && <p><ShellLink href={`/guides/${guide}`} className={SPECS_LINK} data-try-guide="">{t('specs.tries.guide', { system: t(systemKey(one.place)) })}</ShellLink></p>}
      {!one.isOffByHand && (
        <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
          <h3 className="text-label font-semibold">{t('specs.tries.begin.title')}</h3>
          {org ? (
            <>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-org`} className="font-medium">{t('specs.tries.begin.where')}</label>
                <select id={`${id}-org`} value={org.id} onChange={(e) => setChosen(e.target.value)} disabled={isOn} aria-describedby={`${id}-hint`} className={`${SPECS_FILTER_SELECT} w-full min-w-0 max-w-md max-sm:h-11 pointer-coarse:h-11`} data-try-org="">
                  {one.mine.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <p id={`${id}-hint`} className="text-secondary">{t('specs.tries.begin.whereHint')}</p>
              </div>
              <ProblemAt at="start" actions={actions} />
              <PrimaryButton className={`${PRESS} w-fit`} disabled={actions.doing !== null} aria-busy={isOn || undefined} onClick={() => void actions.press({ what: 'start' }, () => client.call('me.connectionTries.start', { params: { place: one.place }, body: { orgId: org.id } }), 'start')} data-try-start="">
                <Turning is={isOn} />{t(isOn ? 'specs.tries.begin.busy' : one.proof ? 'specs.tries.begin.again' : 'specs.tries.begin.do')}
              </PrimaryButton>
            </>
          ) : (
            <p data-try-nowhere="">{t('specs.tries.begin.nowhere')} <ShellLink href="/orgs/new" className={SPECS_LINK}>{t('specs.tries.begin.make')}</ShellLink></p>
          )}
        </div>
      )}
    </Section>
  )
}

const STEP_LOOK: Readonly<Record<ConnectionTryStep['state'], { icon: LucideIcon; look: string }>> = {
  open: { icon: CircleDashed, look: 'text-muted-foreground' },
  waiting: { icon: Clock3, look: 'text-info' },
  failed: { icon: TriangleAlert, look: 'text-destructive' },
  passed: { icon: CircleCheck, look: 'text-success' },
}

function Steps({ client, one, actions }: { client: SpecsClient; one: ConnectionTryDetail; actions: TryActions }) {
  const { t } = useTranslation()
  const [asksToEnd, setAsksToEnd] = useState(false)
  const isEnding = actions.doing?.what === 'end'
  return (
    <Section title={t('specs.tries.steps')} data-try-part="steps">
      {one.trying && <p role="status" data-try-progress={one.done}>{t('specs.tries.progress', { done: formatNumber(one.done), steps: formatNumber(one.steps) })}</p>}
      <ol role="list" className="flex min-w-0 flex-col">
        {one.list.map((step, i) => <Step key={step.id} client={client} one={one} step={step} n={i + 1} actions={actions} />)}
      </ol>
      <ProblemAt at="end" actions={actions} />
      {one.trying && <SecondaryButton className={`${PRESS} w-fit`} disabled={actions.doing !== null} onClick={() => setAsksToEnd(true)} data-try-end="">{t('specs.tries.end.do')}</SecondaryButton>}
      {asksToEnd && one.trying && (
        <SettingsDialog
          title={t('specs.tries.end.title')}
          description={t('specs.tries.end.text', { organization: one.trying.organization.name })}
          name="try-end"
          busy={isEnding}
          onClose={() => setAsksToEnd(false)}
          actions={
            <>
              <SecondaryButton onClick={() => setAsksToEnd(false)} disabled={isEnding}>{t('specs.project.cancel')}</SecondaryButton>
              <DangerButton
                disabled={isEnding}
                aria-busy={isEnding || undefined}
                onClick={() => void actions.press({ what: 'end' }, () => client.call('me.connectionTries.end', { params: { place: one.place } }), 'end').then(() => setAsksToEnd(false))}
                data-try-end-now=""
              >
                {t(isEnding ? 'specs.tries.end.busy' : 'specs.tries.end.do')}
              </DangerButton>
            </>
          }
        />
      )}
    </Section>
  )
}

function Step({ client, one, step, n, actions }: { client: SpecsClient; one: ConnectionTryDetail; step: ConnectionTryStep; n: number; actions: TryActions }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const seenWords = useSeenWords()
  const keys = stepKeys(one.place, step.id)
  const title = t(keys.title)
  const system = t(systemKey(one.place))
  const { icon: Icon, look } = STEP_LOOK[step.state]
  const doing = actions.doing?.what === 'check' && actions.doing.step === step.id ? actions.doing : null
  const isLocked = actions.doing !== null
  const check = (answer?: 'yes' | 'no') =>
    void actions.press({ what: 'check', step: step.id, ...(answer && { answer }) }, () => client.call('me.connectionTries.check', { params: { place: one.place, step: step.id }, body: answer ? { answer } : {} }), step.id)
  const theirs = theirWords(one.place, step.wrong)
  const page = one.trying && stepPage(one.place, step.id, one.trying.organization.slug)
  return (
    <li className="flex min-w-0 gap-3 border-t border-border py-4 first:border-t-0 first:pt-1" aria-labelledby={`${id}-title`} data-try-step={step.id} data-step-state={step.state}>
      <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${look}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 id={`${id}-title`} className="text-label font-semibold wrap-anywhere"><span className="font-normal text-secondary">{t('specs.tries.step.number', { n: formatNumber(n) })}</span> {title}</h3>
        <dl className="flex min-w-0 flex-col gap-1.5">
          {i18n.exists(keys.there) && (
            <div className="min-w-0" data-step-there="">
              <dt className="font-medium">{t('specs.tries.step.there', { system })}</dt>
              <dd className="text-secondary wrap-anywhere">{t(keys.there)}</dd>
            </div>
          )}
          <div className="min-w-0" data-step-here="">
            <dt className="font-medium">{t('specs.tries.step.here')}</dt>
            <dd className="text-secondary wrap-anywhere">{t(keys.here)}</dd>
            {page && one.trying && (
              <dd className="mt-1">
                <ShellLink href={page.href} target="_blank" className={SPECS_LINK} data-step-page="">{t(page.key, { organization: one.trying.organization.name })}</ShellLink>
              </dd>
            )}
          </div>
        </dl>
        <div role="status" className="flex min-w-0 flex-col gap-1.5" data-step-said="">
          {step.at && (
            <p className="wrap-anywhere">
              <span className={`font-medium ${look}`}>{t(stepStateKey(step))}</span>
              {step.seen.length > 0 && <span data-step-seen="">: {seenWords(step.seen)}</span>}
              <span className="text-secondary"> · {t('specs.tries.stepAt', { when: formatDateTime(step.at), version: step.version ?? '' })}</span>
            </p>
          )}
          {step.wrong && (
            <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-sunken p-3" data-step-wrong={step.wrong}>
              <p className="font-medium wrap-anywhere">{t(wrongKey(step.wrong, one.place))}</p>
              {theirs && <p className="wrap-anywhere" data-step-theirs="">{t('specs.tries.theirWords', { system })} <code dir="ltr" className="font-mono text-caption">{theirs}</code></p>}
              <p>{t('specs.tries.usually')}</p>
              <ul className="flex list-disc flex-col gap-0.5 ps-5" data-step-why="">
                {whyKeys(step.wrong, one.place).map((key) => <li key={key} className="wrap-anywhere">{t(key)}</li>)}
              </ul>
            </div>
          )}
        </div>
        <ProblemAt at={step.id} actions={actions} />
        {one.trying && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {step.isQuestion ? (
              <>
                <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing?.answer === 'yes' || undefined} aria-describedby={`${id}-title`} onClick={() => check('yes')} data-step-answer="yes"><Turning is={doing?.answer === 'yes'} />{t('specs.tries.yes')}</SecondaryButton>
                <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing?.answer === 'no' || undefined} aria-describedby={`${id}-title`} onClick={() => check('no')} data-step-answer="no"><Turning is={doing?.answer === 'no'} />{t('specs.tries.no')}</SecondaryButton>
                <span className="text-secondary">{t('specs.tries.question')}</span>
              </>
            ) : (
              <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing !== null || undefined} aria-label={doing ? undefined : t('specs.tries.checkOf', { check: t(step.times > 0 ? 'specs.tries.checkAgain' : 'specs.tries.check'), n: formatNumber(n), title })} onClick={() => check()} data-step-check="">
                <Turning is={doing !== null} />{t(doing ? 'specs.tries.checking' : step.times > 0 ? 'specs.tries.checkAgain' : 'specs.tries.check')}
              </SecondaryButton>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

/** What the last whole try saw: numbers and times, and nothing else. */
function Proof({ one }: { one: ConnectionTryDetail }) {
  const { t } = useTranslation()
  const seenWords = useSeenWords()
  const { proof } = one
  const values = proof && { name: proof.by ?? '', day: formatDate(proof.at), version: proof.version }
  return (
    <Section title={t('specs.tries.proof.title')} data-try-part="proof">
      {!proof ? (
        <p data-try-no-proof="">{t('specs.tries.proof.none')}</p>
      ) : (
        <>
          <p data-try-proof={proof.isOld ? 'old' : 'now'}>{t(proof.by ? 'specs.tries.proof.by' : 'specs.tries.proof.byNobody', values!)}</p>
          {proof.isOld && <Notice tone="info">{t('specs.tries.proof.old')}</Notice>}
          {!one.trying && (
            <table className="w-full min-w-0 max-sm:block">
              <thead className="max-sm:sr-only">
                <tr className="text-start text-secondary">
                  {['specs.tries.proof.step', 'specs.tries.proof.seen', 'specs.tries.proof.when'].map((head) => <th key={head} scope="col" className="py-1.5 pe-3 text-start font-medium">{t(head)}</th>)}
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {one.list.map((step) => (
                  <tr key={step.id} className="border-t border-border align-top max-sm:flex max-sm:flex-col max-sm:py-2" data-proof-step={step.id}>
                    <th scope="row" className="py-2 pe-3 text-start font-medium wrap-anywhere max-sm:py-0">{t(stepKeys(one.place, step.id).title)}</th>
                    <td className="py-2 pe-3 wrap-anywhere max-sm:py-0">{step.isQuestion ? t('specs.tries.proof.said') : step.seen.length > 0 ? seenWords(step.seen) : t('specs.tries.proof.passed')}</td>
                    <td className="py-2 whitespace-nowrap text-secondary max-sm:py-0">{step.at && formatDateTime(step.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-secondary">{t('specs.tries.proof.holds')}</p>
        </>
      )}
    </Section>
  )
}

function Numbers({ of }: { of: ConnectionNumbers }) {
  const { t } = useTranslation()
  if (of.arrived + of.failed === 0) return <>{t('specs.tries.switch.numbersNone')}</>
  return <>{t('specs.tries.switch.numbers', { arrived: formatNumber(of.arrived), failed: formatNumber(of.failed), slow: formatNumber(of.slow) })}</>
}

type Asked = { on: true } | { on: false; slug?: string; name?: string }

/** For one organisation, then for all, and off again. */
function Switch({ client, one, actions }: { client: SpecsClient; one: ConnectionTryDetail; actions: TryActions }) {
  const { t } = useTranslation()
  const id = useId()
  const [slug, setSlug] = useState('')
  const [fault, setFault] = useState(false)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [said, setSaid] = useState<{ key: string; organization: string } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const isBusy = actions.doing?.what === 'switch'
  const mayOpen = one.proof !== null && !one.proof.isOld && !one.isOffByHand
  const own = one.on.filter((o) => !o.isTry)
  const isLong = own.some((o) => o.since !== null && serverNow() - Date.parse(o.since) >= CONNECTION_TRY_LIMITS.numbersDays * DAY)
  const toSwitch = (body: { on: boolean; orgSlug?: string }, at: string, done: { key: string; organization: string }) => {
    setSaid(null)
    return actions.press({ what: 'switch' }, () => client.call('me.connectionTries.switch', { params: { place: one.place }, body }), at).then((isDone) => {
      if (isDone) setSaid(done)
      return isDone
    })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // somebody pastes the whole address
    const typed = slug.trim().replace(/^.*\/o\//, '').replace(/\/.*$/, '').toLowerCase()
    if (!typed) {
      setFault(true)
      field.current?.focus()
      return
    }
    if (!SLUG.test(typed)) {
      actions.refuse('switch-one', { key: 'specs.tries.switch.slugUnknown' })
      return
    }
    void toSwitch({ on: true, orgSlug: typed }, 'switch-one', { key: 'specs.tries.switch.nowOn', organization: typed }).then((isDone) => isDone && setSlug(''))
  }
  const confirm = () => {
    if (!asked) return
    const done =
      asked.on ? toSwitch({ on: true }, 'switch', { key: 'specs.tries.switch.nowOnAll', organization: '' })
      : asked.slug !== undefined ? toSwitch({ on: false, orgSlug: asked.slug }, 'switch', { key: 'specs.tries.switch.nowOff', organization: asked.name ?? asked.slug })
      : toSwitch({ on: false }, 'switch', { key: 'specs.tries.switch.nowOffAll', organization: '' })
    void done.then(() => setAsked(null))
  }
  return (
    <Section title={t('specs.tries.switch.title')} data-try-part="switch">
      {!mayOpen && !one.isOffByHand && <p data-switch-waits="">{t(one.proof ? 'specs.tries.problem.old_proof' : 'specs.tries.switch.needsProof')}</p>}
      <div role="status" data-press-result="" className="empty:-mb-3" data-switch-said="">{said && <p className="flex items-start gap-1.5 font-medium text-success wrap-anywhere"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{t(said.key, { organization: said.organization })}</p>}</div>
      <ProblemAt at="switch" actions={actions} />
      {mayOpen && (
        <form onSubmit={submit} noValidate className="flex min-w-0 flex-col items-start gap-2" data-switch-one="">
          <h3 className="text-label font-semibold">{t('specs.tries.switch.one')}</h3>
          <div className="w-full max-w-md">
            <TextField ref={field} id={`${id}-slug`} label={t('specs.tries.switch.slug')} hint={t('specs.tries.switch.slugHint')} error={fault ? t('specs.tries.switch.slugMissing') : undefined} value={slug} maxLength={300} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => { setSlug(e.target.value); setFault(false) }} disabled={isBusy} data-switch-slug="" />
          </div>
          <ProblemAt at="switch-one" actions={actions} />
          <PrimaryButton type="submit" className={PRESS} disabled={actions.doing !== null} aria-busy={isBusy || undefined} data-switch-on-one=""><Turning is={isBusy} />{t(isBusy ? 'specs.tries.switch.busy' : 'specs.tries.switch.onOne')}</PrimaryButton>
        </form>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-label font-semibold">{t('specs.tries.switch.listTitle')}</h3>
        {one.on.length === 0 ? (
          <p className="text-secondary" data-switch-nowhere="">{t('specs.tries.switch.nowhere')}</p>
        ) : (
          <ul role="list" className="flex min-w-0 flex-col">
            {one.on.map((o) => (
              <li key={o.organization.id} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1.5 border-t border-border py-2.5" data-switch-org={o.organization.slug}>
                <div className="min-w-0 flex-1 basis-60">
                  <p dir="auto" className="font-medium wrap-anywhere">{o.organization.name}</p>
                  <p className="text-secondary wrap-anywhere" data-switch-since="">{o.isTry ? t('specs.tries.switch.onlyTried') : o.isByHand ? t('specs.tries.switch.byHand') : t('specs.tries.switch.onSince', { day: formatDate(o.since!) })}</p>
                  {!o.isTry && <p className="wrap-anywhere" data-switch-numbers="">{t('specs.tries.switch.week')}: <Numbers of={o.numbers} /></p>}
                </div>
                {!o.isTry && !o.isByHand && (
                  <SecondaryButton className={PRESS} disabled={actions.doing !== null} aria-label={t('specs.tries.switch.offFor', { organization: o.organization.name })} onClick={() => setAsked({ on: false, slug: o.organization.slug, name: o.organization.name })} data-switch-off={o.organization.slug}>{t('specs.tries.switch.off')}</SecondaryButton>
                )}
              </li>
            ))}
          </ul>
        )}
        {one.organizations > one.on.length && <p className="text-secondary">{t('specs.tries.switch.more', { n: formatNumber(one.on.length) })}</p>}
        {[...own.map((o) => o.numbers), one.everybody].some((n) => n && n.arrived + n.failed > 0) && <p className="text-secondary" data-switch-slow="">{t(`specs.tries.slow.${FAMILIES[one.place]}`)}</p>}
      </div>
      {(mayOpen || one.state === 'on_for_all') && (
        <div className="flex min-w-0 flex-col items-start gap-2 border-t border-border pt-3" data-switch-all={one.state === 'on_for_all' ? 'on' : 'off'}>
          <h3 className="text-label font-semibold">{t('specs.tries.switch.all')}</h3>
          {one.state === 'on_for_all' ? (
            <>
              <p>{one.everybodySince ? t('specs.tries.switch.allSince', { day: formatDate(one.everybodySince) }) : t('specs.tries.switch.allByHand')}</p>
              {one.everybody && <p data-switch-numbers="">{t('specs.tries.switch.week')}: <Numbers of={one.everybody} /></p>}
              {one.everybodySince && <DangerButton className={PRESS} disabled={actions.doing !== null} onClick={() => setAsked({ on: false })} data-switch-off-all="">{t('specs.tries.switch.offAll')}</DangerButton>}
            </>
          ) : (
            <>
              <p>{t('specs.tries.switch.allHint')} {!isLong && <span data-switch-wait="">{t('specs.tries.switch.allWait')}</span>}</p>
              <SecondaryButton className={PRESS} disabled={actions.doing !== null} onClick={() => setAsked({ on: true })} data-switch-on-all="">{t('specs.tries.switch.onAll')}</SecondaryButton>
            </>
          )}
        </div>
      )}
      {asked && (
        <SettingsDialog
          title={t(asked.on ? 'specs.tries.switch.onAllTitle' : asked.slug !== undefined ? 'specs.tries.switch.offTitle' : 'specs.tries.switch.offAllTitle', { organization: asked.on ? '' : (asked.name ?? '') })}
          description={t(asked.on ? 'specs.tries.switch.onAllText' : asked.slug !== undefined ? 'specs.tries.switch.offText' : own.length > 0 ? 'specs.tries.switch.offAllText' : 'specs.tries.switch.offAllTextNone')}
          name="try-switch"
          busy={isBusy}
          onClose={() => setAsked(null)}
          actions={
            <>
              <SecondaryButton onClick={() => setAsked(null)} disabled={isBusy}>{t('specs.project.cancel')}</SecondaryButton>
              {asked.on ? (
                <PrimaryButton disabled={isBusy} aria-busy={isBusy || undefined} onClick={confirm} data-switch-now="">{t(isBusy ? 'specs.tries.switch.busy' : 'specs.tries.switch.onAll')}</PrimaryButton>
              ) : (
                <DangerButton disabled={isBusy} aria-busy={isBusy || undefined} onClick={confirm} data-switch-now="">{t(isBusy ? 'specs.tries.switch.busy' : asked.slug !== undefined ? 'specs.tries.switch.off' : 'specs.tries.switch.offAll')}</DangerButton>
              )}
            </>
          }
        />
      )}
    </Section>
  )
}
