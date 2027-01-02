/**
 * DFT-6: the offer to switch on what finds the differences (docs/specs/drift-checks.md, "The offer"): the check of pull requests, before
 * they are merged, and the one after a merge. The card comes by itself once, when a repository is connected (`isNew`), and stands in the
 * empty list for as long as something is off.
 *
 * What a month costs is worked out from the project's own merged pull requests, or it says that it is not known yet.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitCompareArrows, LoaderCircle } from 'lucide-react'
import type { DifferenceChecks, DifferenceChecksCost, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { WithoutPrice } from '../agent/without-price'
import { useWhoCan } from '../components/only-read'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'
import { differencesPath, projectSettingsPath } from '../paths'
import { seesLess } from '../permissions'
import { offerProblem } from '../automations/offers-model'
import { usd } from '../recovery/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { useShowsDifferences } from './WaitingLinks'

const REFRESH_MS = 60_000

type T = (key: string, values?: Record<string, unknown>) => string

export interface ChecksNow {
  state: 'loading' | 'ready' | 'error'
  checks: DifferenceChecks | null
  problem: SpecsProblem | null
  reload(): void
  /** Takes what an answer to the offer made of it. */
  put(checks: DifferenceChecks): void
}

/** Which checks are on, kept up to date; `projectId` null asks nothing (for a reader of a part). */
export function useChecks(client: SpecsClient, orgId: string, projectId: string | null): ChecksNow {
  const of = `${orgId}:${projectId}`
  const [now, setNow] = useState<Pick<ChecksNow, 'state' | 'checks' | 'problem'> & { of: string }>({ of, state: 'loading', checks: null, problem: null })
  const asked = useRef(0)
  const reload = useCallback(() => {
    if (projectId === null) return
    const mine = ++asked.current
    client.call('specs.differences.checks', { params: { orgId, projectId } }).then(
      (checks) => mine === asked.current && setNow({ of, state: 'ready', checks, problem: null }),
      (error: unknown) => mine === asked.current && setNow((was) => (was.of === of && was.checks ? was : { of, state: 'error', checks: null, problem: specsProblem(error) })),
    )
  }, [client, orgId, projectId, of])
  useEffect(reload, [reload])
  useProjectEvents(orgId, projectId, reload, undefined, undefined, isOnlySums)
  // somebody else may have answered: what an automation is switched to is no event of the project
  usePeriodicRefresh(() => now.checks?.offer && reload(), REFRESH_MS)
  const put = useCallback(
    (checks: DifferenceChecks) => {
      asked.current++
      setNow({ of, state: 'ready', checks, problem: null })
    },
    [of],
  )
  if (projectId === null) return { state: 'ready', checks: null, problem: null, reload, put }
  return now.of === of ? { ...now, reload, put } : { state: 'loading', checks: null, problem: null, reload, put }
}

/** The offer where a repository was just connected: the card comes by itself, once, for who can say yes to it. */
export function NewChecksOffer({ client, org, project, at, level, of = '' }: { client: SpecsClient; org: { orgId: string; slug: string }; project: SpecProjectDetail; at: Exclude<ChecksOfferProps['at'], 'list'>; level?: 2 | 3; /** Another value asks again. */ of?: string }) {
  const isWanted = useShowsDifferences(org.orgId) && !seesLess(project)
  const { state, checks, reload, put } = useChecks(client, org.orgId, isWanted ? project.id : null)
  const before = useRef(of)
  useEffect(() => {
    if (before.current === of) return
    before.current = of
    reload()
  }, [of, reload])
  if (state === 'loading') return <div data-answer-waits="" />
  if (!checks) return null
  return <ChecksOffer client={client} orgId={org.orgId} projectId={project.id} place={{ orgSlug: org.slug, projectKey: project.key }} checks={checks} onAnswered={put} at={at} {...(level ? { level } : {})} />
}

export interface ChecksOfferProps {
  client: SpecsClient
  orgId: string
  projectId: string
  place: { orgSlug: string; projectKey: string }
  checks: DifferenceChecks
  onAnswered(checks: DifferenceChecks): void
  /** `list`: it stands there for as long as something is off. Elsewhere it comes by itself, once. */
  at: 'list' | 'home' | 'repositories' | 'start'
  /** Of its heading, in the page around it. */
  level?: 2 | 3
}

type Doing = 'yes' | 'pulls' | 'not_now' | 'never'
const PRESS = 'min-h-9 min-w-0 max-w-full text-label-sm wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'
const NAMED = 3

export function ChecksOffer({ client, orgId, projectId, place, checks, onAnswered, at, level = 2 }: ChecksOfferProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { offer, mayAnswer, people } = checks
  const isShown = offer !== null && (at === 'list' || (offer.isNew && mayAnswer))
  const offersPulls = !checks.pullRequests
  const offersMerges = !checks.merges
  const [off, setOff] = useState<{ pulls: boolean; merges: boolean }>({ pulls: false, merges: false })
  /** Also the one that is on already: it stands there with its tick, and what it costs is in the sum. */
  const wants = { pullRequests: !offersPulls || !off.pulls, merges: !offersMerges || !off.merges }
  const cost = useCost(client, orgId, projectId, isShown && mayAnswer)
  const [doing, setDoing] = useState<Doing | null>(null)
  const isBusy = useRef(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState<'on' | 'not_now' | 'never' | null>(null)
  const saidBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (said) saidBox.current?.focus({ preventScroll: true })
  }, [said])

  const answer = async (what: Doing) => {
    if (isBusy.current) return
    isBusy.current = true
    setDoing(what)
    setProblem(null)
    try {
      const params = { orgId, projectId }
      // SWI-1: one answer for the project, wherever it is asked
      if (what === 'never' && offer) await client.call('specs.automations.answerOffer', { params: { ...params, offer: 'compare' }, body: { number: offer.number ?? 0, answer: 'never' } })
      const now =
        what === 'never' ? await client.call('specs.differences.checks', { params })
        : what === 'not_now'
          ? await client.call('specs.differences.checksNotNow', { params })
          : await client.call('specs.differences.switchChecksOn', { params, body: what === 'pulls' ? { pullRequests: true, merges: false } : wants })
      onAnswered(now)
      setSaid(what === 'not_now' || what === 'never' ? what : 'on')
    } catch (error) {
      setProblem(what === 'never' ? offerProblem(error, (key, values) => t(key, values)) : specsProblem(error))
    } finally {
      isBusy.current = false
      setDoing(null)
    }
  }

  const outcome = said !== null && (
    <div ref={saidBox} role="status" data-press-result="" tabIndex={-1} className="min-w-0 rounded-xl border border-border bg-raised px-4 py-3 text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-checks-said={said}>
      {said === 'on' ? (
        <>
          {t(checks.merges && checks.pullRequests ? 'specs.differences.offer.on' : checks.merges ? 'specs.differences.offer.onMerges' : 'specs.differences.offer.onPulls')}{' '}
          <ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'drift-checks')} className={SPECS_LINK} data-checks-settings="">{t('specs.differences.offer.settings')}</ShellLink>
        </>
      ) : (
        <>
          {t(at === 'list' ? 'specs.differences.offer.keptHere' : said === 'never' ? 'specs.differences.offer.never' : offer?.number !== undefined || checks.offer?.number !== undefined ? 'specs.differences.offer.keptTwoWeeks' : 'specs.differences.offer.kept')}{' '}
          {at !== 'list' && <ShellLink href={differencesPath(place.orgSlug, place.projectKey)} className={SPECS_LINK} data-checks-list="">{t('specs.differences.title')}</ShellLink>}
        </>
      )}
    </div>
  )
  // what is still off can be switched on from the list all the same
  if (!isShown || said === 'not_now' || said === 'never') return outcome || null

  const Heading = level === 2 ? 'h2' : 'h3'
  const repositories = offer.repositories.slice(0, NAMED)
  const more = offer.repositories.length - repositories.length
  const names = formatList([...repositories, ...(more > 0 ? [t('specs.differences.whoCan.more', { count: more })] : [])])
  const wantsNone = (!offersPulls || off.pulls) && (!offersMerges || off.merges)
  const known = cost === 'unknown' ? null : cost
  const isLocked = doing !== null
  const card = (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 text-label-sm shadow-lift-1" data-checks-offer={at}>
      <div className="flex min-w-0 items-start gap-2.5">
        <GitCompareArrows aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="flex min-w-0 flex-col gap-1">
          <Heading id={`${id}-title`} className="min-w-0 text-label font-semibold wrap-anywhere">{t(mayAnswer ? 'specs.differences.offer.title' : 'specs.differences.offer.nobody')}</Heading>
          <p className="text-foreground/75 wrap-anywhere" data-checks-repositories={offer.repositories.length}>{t('specs.differences.offer.where', { repositories: names })}</p>
        </div>
      </div>
      {mayAnswer ? (
        <>
          <fieldset className="flex min-w-0 flex-col gap-2" disabled={isLocked}>
            <legend className="sr-only">{t('specs.differences.offer.which')}</legend>
            <Check id={`${id}-pulls`} name="pulls" isOn={wants.pullRequests} isOnAlready={!offersPulls} month={known?.pullRequests.usd ?? null} onChange={(isOn) => setOff((was) => ({ ...was, pulls: !isOn }))} t={t} />
            <Check id={`${id}-merges`} name="merges" isOn={wants.merges} isOnAlready={!offersMerges} month={known?.merges.usd ?? null} onChange={(isOn) => setOff((was) => ({ ...was, merges: !isOn }))} t={t} />
          </fieldset>
          {wantsNone ? <p className="text-foreground/75" data-checks-cost="none">{t('specs.differences.offer.chooseOne')}</p> : <Cost cost={cost} wants={wants} asksMerges={offersMerges} t={t} />}
          {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
          <div className="flex min-w-0 flex-wrap gap-2">
            <PrimaryButton className={PRESS} disabled={isLocked || wantsNone} aria-busy={doing === 'yes' || undefined} onClick={() => void answer('yes')} data-checks-answer="yes">
              {doing === 'yes' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {t('specs.differences.offer.yes')}
            </PrimaryButton>
            {offersMerges && (offersPulls || offer.isNew) && (
              <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing === 'pulls' || undefined} onClick={() => void answer('pulls')} data-checks-answer="pulls">
                {doing === 'pulls' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
                {t('specs.differences.offer.onlyPulls')}
              </SecondaryButton>
            )}
            {(at !== 'list' || offer.isNew) && (
              <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing === 'not_now' || undefined} onClick={() => void answer('not_now')} data-checks-answer="not_now">
                {doing === 'not_now' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
                {t('specs.differences.offer.notNow')}
              </SecondaryButton>
            )}
            {offer.isNew && offer.number !== undefined && (
              <SecondaryButton className={PRESS} disabled={isLocked} aria-busy={doing === 'never' || undefined} onClick={() => void answer('never')} data-checks-answer="never">
                {doing === 'never' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
                {t('specs.automations.offers.never')}
              </SecondaryButton>
            )}
          </div>
        </>
      ) : (
        <p className="wrap-anywhere" data-checks-who="">{people.length > 0 ? who('specs.differences.offer.whoCan', { names: formatList(people, { type: 'disjunction' }) }) : who('specs.differences.offer.adminsCan')}</p>
      )}
    </section>
  )
  return outcome ? <>{outcome}{card}</> : card
}

const CHECK_KEYS = { pulls: ['specs.differences.offer.pulls', 'specs.differences.offer.pullsSays'], merges: ['specs.differences.offer.merges', 'specs.differences.offer.mergesSays'] } as const

/** `month`: what this one costs in a month, null while nobody knows. */
function Check({ id, name, isOn, isOnAlready, month, onChange, t }: { id: string; name: 'pulls' | 'merges'; isOn: boolean; isOnAlready: boolean; month: number | null; onChange(isOn: boolean): void; t: T }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <input id={id} type="checkbox" checked={isOn} disabled={isOnAlready} onChange={(event) => onChange(event.target.checked)} aria-describedby={`${id}-says`} className="mt-0.5 size-4 shrink-0 accent-accent-solid pointer-coarse:size-5" data-checks-choose={name} />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className="min-w-0 font-medium wrap-anywhere">{t(CHECK_KEYS[name][0])}</label>
        <span id={`${id}-says`} className="min-w-0 text-foreground/75 wrap-anywhere">
          {t(CHECK_KEYS[name][1])}
          {month !== null && ` ${t('specs.differences.offer.cost.each', { cost: usd(Math.max(0.01, month)) })}`}
          {isOnAlready && <strong className="font-medium text-foreground" data-checks-on={name}> {t('specs.differences.offer.already')}</strong>}
        </span>
      </div>
    </div>
  )
}

/** Null while it is worked out; `unknown` when nobody could. */
export function useCost(client: SpecsClient, orgId: string, projectId: string, isWanted: boolean): DifferenceChecksCost | 'unknown' | null {
  const [cost, setCost] = useState<{ of: string; is: DifferenceChecksCost | 'unknown' } | null>(null)
  const of = `${orgId}:${projectId}`
  useEffect(() => {
    if (!isWanted) return
    let isHere = true
    client.call('specs.differences.checksCost', { params: { orgId, projectId } }).then(
      (is) => isHere && setCost({ of, is }),
      () => isHere && setCost({ of, is: 'unknown' }),
    )
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId, of, isWanted])
  return cost?.of === of ? cost.is : null
}

/** What the ticked ones cost in a month: a sum that is known only when each of its parts is. */
export function monthOf(cost: DifferenceChecksCost, wants: { pullRequests: boolean; merges: boolean }): number | null {
  const parts = [wants.pullRequests && cost.pullRequests, wants.merges && cost.merges].filter((part) => part !== false)
  return parts.reduce<number | null>((sum, { usd: one }) => (sum === null || one === null ? null : sum + one), 0)
}

export function Cost({ cost, wants, asksMerges, t }: { cost: DifferenceChecksCost | 'unknown' | null; wants: { pullRequests: boolean; merges: boolean }; asksMerges: boolean; t: T }) {
  if (cost === null) return <p className="text-foreground/75" data-checks-cost="loading">{t('specs.differences.offer.cost.loading')}</p>
  if (cost !== 'unknown' && cost.withoutPrice) return <p className="wrap-anywhere" data-checks-cost="unknown"><WithoutPrice of="cost" /></p>
  const month = cost === 'unknown' ? null : monthOf(cost, wants)
  const first = cost !== 'unknown' && wants.merges && asksMerges ? cost.first : null
  return (
    <p className="wrap-anywhere" data-checks-cost={month ?? 'unknown'}>
      {month === null || cost === 'unknown'
        ? t('specs.differences.offer.cost.unknown')
        : t(wants.pullRequests && wants.merges ? 'specs.differences.offer.cost.both' : 'specs.differences.offer.cost.month', { cost: usd(Math.max(0.01, month)), count: cost.merged, n: formatNumber(cost.merged), weeks: t('specs.differences.offer.cost.weeks', { count: cost.weeks }) })}
      {first && <span data-checks-first={first.usd}> {t('specs.differences.offer.cost.first', { count: first.documents, n: formatNumber(first.documents), cost: usd(Math.max(0.01, first.usd)) })}</span>}
    </p>
  )
}
