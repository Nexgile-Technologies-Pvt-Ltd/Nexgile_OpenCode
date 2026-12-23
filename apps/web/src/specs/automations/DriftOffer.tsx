/**
 * RPO-13: the offer to keep the documents in step with the code, in its two places:
 *
 * - `DriftOfferCard`, under the answer in which a Reverse engineering run ended: "Keep these documents in step with the
 *   code?", what **Detect code drift** does, what its first check and a typical month cost, **Turn on** and **Not now**.
 *   A person who may not add automations reads whom to ask instead.
 * - `DriftOfferLine`, on the Design page while no check is on: one quiet sentence with **Turn on**, which opens the
 *   same costs before anything is spent, and **Not now**. Only for people who may turn it on.
 *
 * Both say what a press did in their own place: the automation (a link), its first check (a link, or why it did not
 * start), or that the project is not asked again for 60 days. The focus goes there, since the button is gone.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_DRIFT_OFFER_HIDDEN_DAYS, type CodeDriftOffer } from '@nexgile/platform-client'
import { GitCompareArrows } from 'lucide-react'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { automationPath, automationRunPath, automationsPath } from '../paths'
import { repositoryWords, type DriftOfferDone, type DriftOfferPlace, type DriftOfferState, type DriftOfferStore } from './drift-offer'
import { automationProblem, SKIP_REASON_KEYS, usdWords } from './model'

export interface DriftOfferProps {
  state: DriftOfferState
  store: Pick<DriftOfferStore, 'turnOn' | 'notNow'>
  orgSlug: string
  projectKey: string
  /** A link was followed: the drawer closes where it lies over the page. */
  onFollow?(): void
}

const LINK = 'text-accent underline underline-offset-2'

/** What a month of the check costs once it is on: the same sentence here and in the automation's own dialog. */
export function MonthlyCostLine({ runs, costUsd }: { runs: number; costUsd: number }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm" data-drift-monthly-cost={costUsd}>
      {t('specs.automations.recommended.firstRun.month', { runs: formatNumber(runs), cost: usdWords(costUsd) })}
    </p>
  )
}

/** What turning it on does and costs. */
function OfferTerms({ offer }: { offer: CodeDriftOffer }) {
  const { t } = useTranslation()
  const repositories = repositoryWords(offer.repositories.map((r) => r.fullName), (count) => t('specs.automations.driftOffer.more', { count }))
  return (
    <>
      <p className="wrap-anywhere text-label-sm" data-drift-offer-what="">
        {t('specs.automations.driftOffer.what', { count: offer.documents, repositories })}
      </p>
      {offer.checked > 0 && (
        <p className="text-label-sm" data-drift-offer-cost={offer.estimatedCostUsd}>
          {t('specs.automations.driftOffer.firstCheck', { count: offer.checked })}{' '}
          {t('specs.automations.recommended.firstRun.cost', { estimate: usdWords(offer.estimatedCostUsd), max: usdWords(offer.maxCostUsd) })}
        </p>
      )}
      <MonthlyCostLine runs={offer.monthlyRuns} costUsd={offer.monthlyCostUsd} />
      <p className="text-label-sm text-foreground/70">{t('specs.automations.driftOffer.asYou')}</p>
    </>
  )
}

function Done({ done, p }: { done: DriftOfferDone; p: DriftOfferProps }) {
  const { t } = useTranslation()
  const follow = p.onFollow ? { onClick: () => p.onFollow?.() } : {}
  const all = (
    <ShellLink href={automationsPath(p.orgSlug, p.projectKey)} className={LINK} {...follow} data-drift-offer-automations="">
      {t('specs.automations.driftOffer.openAutomations')}
    </ShellLink>
  )
  if (done.what === 'hidden') {
    return (
      <p className="text-label-sm" data-drift-offer-hidden="">
        {t('specs.automations.driftOffer.hidden', { count: CODE_DRIFT_OFFER_HIDDEN_DAYS })} {all}
      </p>
    )
  }
  if (done.turnedOn.length === 0) {
    return (
      <p className="text-label-sm" data-drift-offer-already="">
        {t('specs.automations.driftOffer.already')} {all}
      </p>
    )
  }
  return (
    <ul className="flex min-w-0 flex-col gap-1" data-drift-offer-on={done.turnedOn.length}>
      {done.turnedOn.map((r) => (
        <li key={r.repositoryId} className="min-w-0 wrap-anywhere text-label-sm" data-drift-offer-repository={r.fullName}>
          {t('specs.automations.driftOffer.on', { repository: r.fullName })}{' '}
          <ShellLink href={automationPath(p.orgSlug, p.projectKey, r.automationId)} className={LINK} {...follow} aria-label={t('specs.automations.driftOffer.openLabel', { repository: r.fullName })} data-drift-offer-automation="">
            {t('specs.automations.driftOffer.open')}
          </ShellLink>
          {r.firstCheck && (
            <span data-drift-offer-first-check={r.firstCheck.skippedReason ?? 'started'}>
              {' '}
              {r.firstCheck.skippedReason
                ? `${t('specs.automations.recommended.firstRun.skipped')} ${t(SKIP_REASON_KEYS[r.firstCheck.skippedReason])}`
                : t('specs.automations.recommended.firstRun.started')}{' '}
              <ShellLink href={automationRunPath(p.orgSlug, p.projectKey, r.firstCheck.runId)} className={LINK} {...follow} aria-label={t('specs.automations.driftOffer.openCheckLabel', { repository: r.fullName })} data-drift-offer-run="">
                {t('specs.automations.recommended.firstRun.open')}
              </ShellLink>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Whether the focus is on nothing nearer than something around `el`: the pressed button that had it is gone. */
function focusAround(el: Element): boolean {
  const active = document.activeElement
  return active === null || (active !== el && active.contains(el))
}

/** What the last press in this place did or why it failed; the focus goes to it when the pressed button is gone. */
function Outcome({ place, p }: { place: DriftOfferPlace; p: DriftOfferProps }) {
  const { t } = useTranslation()
  const done = p.state.done?.place === place ? p.state.done : null
  const problem = p.state.problem?.place === place ? automationProblem(p.state.problem.error) : null
  const ref = useRef<HTMLDivElement>(null)
  const said = useRef(done !== null || problem !== null)
  useEffect(() => {
    const now = done !== null || problem !== null
    if (now && !said.current && ref.current && focusAround(ref.current)) ref.current.focus()
    said.current = now
  })
  return (
    <div ref={ref} tabIndex={-1} role="status" className="min-w-0 rounded-md outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-drift-offer-outcome={problem?.key ?? done?.what ?? ''}>
      {done && <Done done={done} p={p} />}
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}

function OfferButtons({ place, p, children }: { place: DriftOfferPlace; p: DriftOfferProps; children?: ReactNode }) {
  const { t } = useTranslation()
  const busy = p.state.busy
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <PrimaryButton className="min-h-9" disabled={busy !== null} aria-label={t('specs.automations.driftOffer.turnOnLabel')} onClick={() => void p.store.turnOn(place)} data-drift-offer-turn-on="">
        {t(busy?.what === 'on' ? 'specs.automations.driftOffer.turningOn' : 'specs.automations.driftOffer.turnOn')}
      </PrimaryButton>
      {children}
    </div>
  )
}

function NotNow({ place, p }: { place: DriftOfferPlace; p: DriftOfferProps }) {
  const { t } = useTranslation()
  return (
    <SecondaryButton className="min-h-9" disabled={p.state.busy !== null} aria-label={t('specs.automations.driftOffer.notNowLabel')} onClick={() => void p.store.notNow(place)} data-drift-offer-not-now="">
      {t('specs.automations.driftOffer.notNow')}
    </SecondaryButton>
  )
}

/** The card under the run's last answer (the chat decides which answer that is: `driftCardAnswer`). */
export function DriftOfferCard(p: DriftOfferProps) {
  const { t } = useTranslation()
  const id = useId()
  const { answer, done, problem } = p.state
  const offer = answer?.offer ?? null
  const ask = answer?.ask ?? null
  if (!offer && !ask && done?.place !== 'chat' && problem?.place !== 'chat') return null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" data-drift-offer-card={offer ? 'offer' : ask ? 'ask' : 'done'}>
      <h3 id={`${id}-title`} className="text-label-sm font-medium">
        {t(offer || ask ? 'specs.automations.driftOffer.title' : 'specs.automations.driftOffer.sectionLabel')}
      </h3>
      {offer && (
        <>
          <OfferTerms offer={offer} />
          <OfferButtons place="chat" p={p}>
            <NotNow place="chat" p={p} />
          </OfferButtons>
        </>
      )}
      {ask && (
        <p className="wrap-anywhere text-label-sm" data-drift-offer-ask={ask.people.length}>
          {t('specs.automations.driftOffer.unchecked', { count: ask.documents })}{' '}
          {ask.people.length > 0 ? t('specs.automations.driftOffer.ask', { people: formatList(ask.people, { type: 'disjunction' }) }) : t('specs.automations.driftOffer.askNobody')}
        </p>
      )}
      <Outcome place="chat" p={p} />
    </section>
  )
}

/** The Design page's line. */
export function DriftOfferLine(p: DriftOfferProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const terms = useRef<HTMLDivElement>(null)
  const offer = p.state.answer?.offer ?? null
  // opened: the focus goes to what it costs, whose Turn on is the next stop
  useEffect(() => {
    if (open) terms.current?.focus()
  }, [open])
  // the offer went (pressed, or turned on elsewhere): the next one starts closed
  useEffect(() => {
    if (!offer) setOpen(false)
  }, [offer])
  const close = () => {
    setOpen(false)
    queueMicrotask(() => toggle.current?.focus())
  }
  if (!offer && p.state.done?.place !== 'page' && p.state.problem?.place !== 'page') return null
  return (
    <section aria-label={t('specs.automations.driftOffer.sectionLabel')} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border px-4 py-3" data-drift-offer-line={offer?.documents ?? ''}>
      {offer && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <GitCompareArrows aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 basis-56 text-label-sm">{t('specs.automations.driftOffer.unchecked', { count: offer.documents })}</p>
          <div className="flex flex-wrap items-center gap-2">
            {!open && (
              <SecondaryButton ref={toggle} className="min-h-9" disabled={p.state.busy !== null} aria-expanded={false} aria-label={t('specs.automations.driftOffer.reviewLabel')} onClick={() => setOpen(true)} data-drift-offer-open="">
                {t('specs.automations.driftOffer.turnOn')}
              </SecondaryButton>
            )}
            <NotNow place="page" p={p} />
          </div>
        </div>
      )}
      {offer && open && (
        <div
          ref={terms}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${id}-title`}
          className="-mx-2 flex max-w-3xl min-w-0 flex-col gap-1.5 rounded-md px-2 py-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || p.state.busy) return
            e.stopPropagation()
            close()
          }}
          data-drift-offer-terms=""
        >
          <h3 id={`${id}-title`} className="text-label-sm font-medium">
            {t('specs.automations.driftOffer.title')}
          </h3>
          <OfferTerms offer={offer} />
          <OfferButtons place="page" p={p}>
            <SecondaryButton className="min-h-9" disabled={p.state.busy !== null} onClick={close} data-drift-offer-cancel="">
              {t('common.cancel')}
            </SecondaryButton>
          </OfferButtons>
        </div>
      )}
      <Outcome place="page" p={p} />
    </section>
  )
}
