/**
 * SWI-1: the automations that would have helped now, offered on the project's home (docs/specs/automations.md, "Offered at the right
 * moment"). Cards in the page, never a window over it: what it does, why it is offered now, **Switch it on**, **Try it once first**, **Not
 * now**, **Never here**, and what a month costs. After a press the card's place says what came of it.
 *
 * The server decides what is offered to whom; the page only asks, again when something changed, when the person comes back and every
 * minute, and every few seconds while the first work goes on. The question of a repository that was just connected keeps its own card, with
 * its two ticks (`differences/ChecksOffer.tsx`). With `specs.full_depth` off that card is all there is, as before.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitCompareArrows, Inbox, LoaderCircle, RefreshCw, X, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, type AutomationOffer, type AutomationOfferId, type AutomationOfferOutcome, type AutomationOffers, type SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag } from '../../shell/flags'
import { WithoutPrice } from '../agent/without-price'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { NewChecksOffer } from '../differences/ChecksOffer'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'
import { automationPath, automationRunPath, automationRunsPath, automationsPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { basisWords, causeWords, firstWords, isGoing, monthWords, OFFER_KEYS, offerProblem, outcomeWords, titleKey } from './offers-model'

const REFRESH_MS = 60_000
const GOING_MS = 5_000
const ICONS: Readonly<Record<AutomationOfferId, LucideIcon>> = { compare: GitCompareArrows, design: RefreshCw, sort: Inbox }
const PRESS = 'min-h-9 min-w-0 max-w-full text-label-sm wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'
const QUIET = 'min-h-9 rounded-md px-1.5 text-label-sm text-foreground/75 outline-none hover:text-foreground hover:underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 max-sm:min-h-11 pointer-coarse:min-h-11'

type Press = 'yes' | 'try' | 'not_now' | 'never'

export interface OfferCardsProps {
  client: SpecsClient
  org: { orgId: string; slug: string }
  project: SpecProjectDetail
}

/** What the home offers: these cards, or the one card from before the plan. */
export function HomeOffers(p: OfferCardsProps) {
  const isOn = useFlag('specs.full_depth', p.org.orgId)
  return isOn ? <OfferCards {...p} /> : <NewChecksOffer {...p} at="home" />
}

const NOTHING: AutomationOffers = { offers: [], outcomes: [] }

export function OfferCards({ client, org, project }: OfferCardsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const mayAnswer = projectAllows(project, 'document.edit') && !seesLess(project)
  const of = `${org.orgId}:${project.id}`
  const [read, setRead] = useState<{ of: string | null; now: AutomationOffers }>({ of: null, now: NOTHING })
  const now = read.of === of ? read.now : NOTHING
  const asked = useRef(0)
  const params = { orgId: org.orgId, projectId: project.id }
  const reload = useCallback(() => {
    if (!mayAnswer) return
    const mine = ++asked.current
    client.call('specs.automations.offers', { params: { orgId: org.orgId, projectId: project.id } }).then(
      (answer) => mine === asked.current && setRead({ of, now: answer }),
      // nobody waits for an offer: what stands there stays, and the next time asks again
      () => mine === asked.current && setRead((was) => (was.of === of ? was : { of, now: NOTHING })),
    )
  }, [client, org.orgId, project.id, of, mayAnswer])
  useEffect(reload, [reload])
  useProjectEvents(org.orgId, mayAnswer ? project.id : null, reload, undefined, undefined, isOnlySums)
  const isBusy = useRef(false)
  usePeriodicRefresh(() => !isBusy.current && reload(), REFRESH_MS)
  const goesOn = isGoing(now.outcomes)
  useEffect(() => {
    if (!goesOn) return
    const timer = setInterval(() => !document.hidden && !isBusy.current && reload(), GOING_MS)
    return () => clearInterval(timer)
  }, [goesOn, reload])

  const [doing, setDoing] = useState<{ offer: AutomationOfferId; what: Press } | null>(null)
  const [problem, setProblem] = useState<{ offer: AutomationOfferId; key: string; values?: Record<string, string | number> } | null>(null)
  const [said, setSaid] = useState<{ offer: AutomationOfferId; what: 'not_now' | 'never' } | null>(null)
  /** The pressed button goes with its card: the focus goes to what is said in its place. */
  const goTo = useRef<string | null>(null)
  const box = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!goTo.current) return
    const target = box.current?.querySelector<HTMLElement>(goTo.current)
    if (!target) return
    goTo.current = null
    target.focus({ preventScroll: true })
  })

  const press = async (offer: AutomationOffer, what: Press) => {
    if (isBusy.current) return
    isBusy.current = true
    setDoing({ offer: offer.offer, what })
    setProblem(null)
    setSaid(null)
    const at = { params: { ...params, offer: offer.offer } }
    const once = { idempotencyKey: createIdempotencyKey() }
    try {
      const answer = what === 'try' ? await client.call('specs.automations.tryOffer', { ...at, body: { number: offer.number } }, once) : await client.call('specs.automations.answerOffer', { ...at, body: { number: offer.number, answer: what } }, once)
      asked.current++
      setRead({ of, now: answer })
      if (what === 'not_now' || what === 'never') setSaid({ offer: offer.offer, what })
      goTo.current = what === 'yes' || what === 'try' ? `[data-offer-outcome="${offer.offer}"]` : '[data-offer-said]'
    } catch (error) {
      const found = offerProblem(error, (key, values) => t(key, values))
      setProblem({ offer: offer.offer, key: found.key, ...(found.values ? { values: found.values } : {}) })
      goTo.current = '[data-offer-problem]'
      // somebody else was first, or something it needs went away: how it stands now
      reload()
    } finally {
      isBusy.current = false
      setDoing(null)
    }
  }
  const close = async (offer: AutomationOfferId) => {
    // it is gone at once; when the server did not hear it, it is there again at the next look
    setRead((was) => ({ ...was, now: { ...was.now, outcomes: was.now.outcomes.filter((o) => o.offer !== offer) } }))
    asked.current++
    await client.call('specs.automations.closeOffer', { params: { ...params, offer } }).then((answer) => setRead({ of, now: answer }), () => undefined)
  }

  // the card of a connected repository says itself what came of its answer: it stays as long as the page
  const isConnected = now.offers.some((o) => o.cause.kind === 'connected')
  const [hadConnected, setHadConnected] = useState('')
  if (isConnected && hadConnected !== of) setHadConnected(of)
  const showsConnected = isConnected || hadConnected === of
  const cards = now.offers.filter((o) => o.cause.kind !== 'connected')
  const lost = problem && !cards.some((o) => o.offer === problem.offer) ? problem : null
  // the whole page stands below it
  if (mayAnswer && read.of !== of) return <div data-answer-waits="" />
  if (cards.length === 0 && !showsConnected && now.outcomes.length === 0 && !said && !lost) return null
  const place = { orgSlug: org.slug, projectKey: project.key }
  const all = (
    <ShellLink href={automationsPath(org.slug, project.key)} className={SPECS_LINK} data-offer-automations="">
      {t('specs.automations.list.label')}
    </ShellLink>
  )
  return (
    <section ref={box} aria-labelledby={now.offers.length > 0 ? `${id}-title` : undefined} aria-label={now.offers.length > 0 ? undefined : t('specs.automations.list.label')} className="@container flex min-w-0 flex-col gap-3" data-offers={now.offers.length}>
      {now.outcomes.map((o) => (
        <Outcome key={o.offer} outcome={o} place={place} onClose={() => void close(o.offer)} />
      ))}
      {said && (
        <p role="status" tabIndex={-1} className={`${SPECS_PANEL} px-4 py-3 text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-offer-said={said.what}>
          {t(said.what === 'never' ? 'specs.automations.offers.said.never' : 'specs.automations.offers.said.notNow', { name: t(OFFER_KEYS[said.offer].name) })} {all}.
        </p>
      )}
      {lost && (
        <div tabIndex={-1} className="outline-none" data-offer-problem={lost.offer}>
          <Notice tone="info">{t(lost.key, lost.values)}</Notice>
        </div>
      )}
      {now.offers.length > 0 && <h2 id={`${id}-title`} className="text-label font-semibold" data-offers-title="">{t(titleKey(now.offers.length))}</h2>}
      {(cards.length > 0 || showsConnected) && (
        <div className="grid min-w-0 items-stretch gap-3.5 @2xl:grid-cols-[repeat(auto-fit,minmax(19rem,1fr))]">
          {showsConnected && <NewChecksOffer client={client} org={org} project={project} at="home" level={3} of={String(isConnected)} />}
          {cards.map((offer) => (
            <OfferCard
              key={offer.offer}
              offer={offer}
              locale={i18n.language || 'en'}
              doing={doing?.offer === offer.offer ? doing.what : null}
              isLocked={doing !== null}
              problem={problem?.offer === offer.offer ? problem : null}
              onPress={(what) => void press(offer, what)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function OfferCard({ offer, locale, doing, isLocked, problem, onPress }: { offer: AutomationOffer; locale: string; doing: Press | null; isLocked: boolean; problem: { key: string; values?: Record<string, string | number> } | null; onPress(what: Press): void }) {
  const { t } = useTranslation()
  const id = useId()
  const say = (key: string, values?: Record<string, string | number>) => t(key, values)
  const Icon = ICONS[offer.offer]
  const month = monthWords(offer.cost, offer.offer, say)
  const first = firstWords(offer, say)
  const spinner = (what: Press) => doing === what && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
  const button = (what: Press) => ({ disabled: isLocked, 'aria-busy': doing === what || undefined, 'aria-describedby': `${id}-title`, onClick: () => onPress(what), 'data-offer-press': what })
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1.5 p-4 text-label-sm`} data-offer={offer.offer} data-offer-cause={offer.cause.kind} data-offer-number={offer.number}>
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <h3 id={`${id}-title`} className="min-w-0 text-label font-semibold wrap-anywhere">{t(OFFER_KEYS[offer.offer].name)}</h3>
      </div>
      <p className="min-w-0 wrap-anywhere">{t(OFFER_KEYS[offer.offer].what)}</p>
      <p className="min-w-0 text-foreground/75 wrap-anywhere" data-offer-because="">{t('specs.automations.offers.because.now', { why: causeWords(offer.cause, serverNow(), locale, say) })}</p>
      {problem && (
        <div tabIndex={-1} className="outline-none" data-offer-problem={offer.offer}>
          <Notice>{t(problem.key, problem.values)}</Notice>
        </div>
      )}
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
        <PrimaryButton className={PRESS} {...button('yes')}>{spinner('yes')}{t('specs.automations.offers.yes')}</PrimaryButton>
        {offer.first.runs > 0 && <SecondaryButton className={PRESS} {...button('try')}>{spinner('try')}{t('specs.automations.offers.try')}</SecondaryButton>}
        <span className="ms-auto flex flex-wrap items-center gap-x-2">
          <button type="button" className={QUIET} {...button('not_now')}>{t('specs.automations.offers.notNow')}</button>
          <button type="button" className={QUIET} {...button('never')}>{t('specs.automations.offers.never')}</button>
        </span>
      </div>
      <div className="min-w-0 text-foreground/75 wrap-anywhere" data-offer-cost={offer.cost.usd ?? 'unknown'}>
        {month !== null ? <p className="text-foreground" data-offer-month="">{month}</p> : offer.cost.withoutPrice ? <p><WithoutPrice of="cost" /></p> : <p>{t('specs.automations.offers.cost.unknown')}</p>}
        <p>{basisWords(offer.cost, say)}{first && ` ${first}`}</p>
      </div>
    </section>
  )
}

/** What came of **Switch it on** or **Try it once first**, for whoever pressed. */
function Outcome({ outcome, place, onClose }: { outcome: AutomationOfferOutcome; place: { orgSlug: string; projectKey: string }; onClose(): void }) {
  const { t } = useTranslation()
  const words = outcomeWords(outcome, (key, values) => t(key, values))
  const name = t(OFFER_KEYS[outcome.offer].name)
  const { orgSlug, projectKey } = place
  const href =
    words.runId ? automationRunPath(orgSlug, projectKey, words.runId)
    : outcome.automationId === null ? automationsPath(orgSlug, projectKey)
    : outcome.runs.length > 0 ? automationRunsPath(orgSlug, projectKey, { automationId: outcome.automationId })
    : automationPath(orgSlug, projectKey, outcome.automationId)
  return (
    <div role="status" tabIndex={-1} className={`${SPECS_PANEL} flex min-w-0 items-start gap-2 px-4 py-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-offer-outcome={outcome.offer} data-offer-state={words.state}>
      {words.state === 'going' && <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent motion-safe:animate-spin" />}
      <p className="min-w-0 flex-1 wrap-anywhere">
        <strong className="font-semibold">{t(outcome.what === 'on' ? 'specs.automations.lines.switchedOn' : 'specs.automations.offers.outcome.tried', { name })}</strong> {words.text}{' '}
        <ShellLink href={href} className={SPECS_LINK} data-offer-look="">{t(outcome.runs.length > 0 ? 'specs.automations.offers.outcome.look' : 'specs.automations.offers.outcome.open')}</ShellLink>
      </p>
      <button type="button" aria-label={t('specs.automations.offers.outcome.close', { name })} onClick={onClose} className="-my-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-offer-close="">
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  )
}
