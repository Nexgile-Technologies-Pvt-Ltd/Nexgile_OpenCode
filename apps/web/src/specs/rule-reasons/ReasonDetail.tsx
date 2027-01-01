/**
 * SOU-5: what is known of one rule: the ticket that fits best with how well, in what they are the same (words, lines, time), what it says,
 * and **Keep as the reason** or **Does not fit**. Others that may fit, those that somebody refused and those that nobody did stand below.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { RuleReasonPair, RuleReasonsOfRule } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatDay } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { nameProps } from '../../shell/display'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SideSheet } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { SPECS_LINK_WRAP, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath, placeHref } from '../paths'
import { OUTCOME_KEYS, pairOf, partsOf, ruleReasonProblem, sameLines, sameTime, sameWords, shortRule, toneOf, type Decision, type PairOf } from './model'
import { FitBar, WishName } from './parts'
import type { ReasonParams } from './use-rule-reasons'

export interface DetailPlace {
  orgSlug: string
  projectKey: string
  client: SpecsClient
  params: ReasonParams
  round: number
  canDecide: boolean
  busy: boolean
  onDecide(decision: Decision, pairs: readonly PairOf[]): void
}

function useReasonsOfRule({ client, params, round }: DetailPlace, ruleId: string) {
  const { state, reload, refresh } = useLoaded(`rule-reason:${ruleId}`, () => client.call('specs.ruleReasons.rule', { params: { ...params, ruleId } }))
  const seen = useRef(round)
  useEffect(() => {
    if (seen.current === round) return
    seen.current = round
    refresh()
  }, [refresh, round])
  return { rule: state.status === 'ready' ? state.data : null, problem: state.status === 'error' ? ruleReasonProblem(state.error) : null, reload }
}

/** Which reason of a rule is shown: the best one, until somebody presses another. */
function useShown(rule: RuleReasonsOfRule | null): { shown: RuleReasonPair | null; show(wishId: string): void } {
  const [asked, setAsked] = useState<{ ruleId: string; wishId: string } | null>(null)
  const pairs = rule?.pairs ?? []
  const own = asked && asked.ruleId === rule?.ruleId ? pairs.find((p) => p.wish.id === asked.wishId) : undefined
  return { shown: own ?? (rule && partsOf(rule).fitting[0]) ?? null, show: (wishId) => rule && setAsked({ ruleId: rule.ruleId, wishId }) }
}

const titleOf = (rule: RuleReasonsOfRule, shown: RuleReasonPair | null, both: (wish: string, rule: string) => string): string => (shown ? both(shown.wish.name, shortRule(rule)) : shortRule(rule))

function Body({ place, rule, shown, onShow, heading }: { place: DetailPlace; rule: RuleReasonsOfRule; shown: RuleReasonPair | null; onShow(wishId: string): void; heading: RefObject<HTMLElement> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgSlug, projectKey, canDecide, busy, onDecide } = place
  const { fitting, refused, dropped } = partsOf(rule)
  const feature = featurePath(orgSlug, projectKey, rule.slug)
  const fact = (id: string, label: string, value: string) => <div data-reason-why={id}><dt>{label}</dt><dd dir="auto">{value}</dd></div>
  const decide = (decision: Decision) => {
    if (!shown) return
    onDecide(decision, [pairOf(rule.ruleId, shown)])
    // the button that was pressed may be another one, or none, afterwards
    focusSoon(() => (isFocusLost() ? heading.current : null), { preventScroll: true })
  }
  const decidedKey = shown?.decision === 'kept' ? (shown.decidedBy?.name ? 'specs.ruleReasons.decided.keptBy' : 'specs.ruleReasons.decided.kept') : shown?.decidedBy?.name ? 'specs.ruleReasons.decided.refusedBy' : 'specs.ruleReasons.decided.refused'
  return (
    <>
      <p className="text-label-sm wrap-anywhere">
        <ShellLink href={rule.anchor ? placeHref(feature, rule.anchor) : feature} className={SPECS_LINK_WRAP} data-reason-rule-link=""><span {...nameProps(rule.text, 1_000)} /></ShellLink>
        <span className="block text-muted-foreground"><bdi>{rule.feature}</bdi></span>
      </p>
      {shown ? (
        <>
          <p className="text-label-sm wrap-anywhere" data-reason-shown={shown.wish.id}>
            <WishName wish={shown.wish} orgSlug={orgSlug} projectKey={projectKey} linked />
            {OUTCOME_KEYS[shown.wish.outcome] && <> <span className="reasons-chip" data-reason-outcome={shown.wish.outcome}>{t(OUTCOME_KEYS[shown.wish.outcome]!)}</span></>}
            {shown.wish.gone && <span className="block text-muted-foreground" data-reason-gone="">{t('specs.ruleReasons.gone')}</span>}
          </p>
          <section className="min-w-0">
            <h3 className="pb-1 text-label-sm text-muted-foreground">{t('specs.ruleReasons.why.title')}</h3>
            <dl className="reasons-facts text-label-sm">
              {fact('words', t('specs.ruleReasons.why.words'), sameWords(shown, t))}
              {fact('lines', t('specs.ruleReasons.why.linesTitle'), sameLines(shown, t, locale))}
              {fact('time', t('specs.ruleReasons.why.time'), sameTime(shown, t, locale))}
            </dl>
          </section>
          {shown.quote && <blockquote className="reasons-quote text-label-sm" dir="auto" data-reason-quote="">{t('specs.ruleReasons.why.quoted', { word: shown.quote })}</blockquote>}
          {shown.outdated && <p className="text-label-sm" data-reason-outdated="">{t('specs.ruleReasons.outdated')}</p>}
          {shown.decision !== null && (
            <p className="text-label-sm" data-reason-decided={shown.decision}>
              {t(decidedKey, { name: shown.decidedBy?.name ?? '', date: shown.decidedAt ? formatDate(shown.decidedAt, { locale }) : '' })}
            </p>
          )}
          {canDecide && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {shown.decision !== 'kept' && <PrimaryButton disabled={busy} onClick={() => decide('keep')} data-reason-keep="">{t('specs.ruleReasons.keep')}</PrimaryButton>}
              {shown.decision !== 'refused' && <SecondaryButton disabled={busy} onClick={() => decide('refuse')} data-reason-refuse="">{t('specs.ruleReasons.refuse')}</SecondaryButton>}
              {shown.decision !== null && <SecondaryButton disabled={busy} onClick={() => decide('take_back')} data-reason-take-back="">{t('specs.ruleReasons.takeBack')}</SecondaryButton>}
            </div>
          )}
        </>
      ) : (
        <p className="text-label-sm" data-reason-none={rule.state}>{t(rule.state === 'waiting' ? 'specs.ruleReasons.detail.waiting' : 'specs.ruleReasons.detail.none')}</p>
      )}
      <Others name="more" title={t('specs.ruleReasons.others.fitting')} pairs={fitting} shown={shown} onShow={onShow} />
      <Others name="refused" title={t('specs.ruleReasons.others.refused')} pairs={refused} shown={shown} onShow={onShow} />
      <Others name="dropped" title={t('specs.ruleReasons.others.dropped')} pairs={dropped} shown={shown} onShow={onShow} />
      {rule.since && <p className="text-label-sm text-muted-foreground" data-reason-since={rule.since}>{t('specs.ruleReasons.linesSince', { date: formatDay(rule.since, { locale }) })}</p>}
    </>
  )
}

/** The other reasons of one kind: a press shows one in the place of the first. */
function Others({ name, title, pairs, shown, onShow }: { name: string; title: string; pairs: readonly RuleReasonPair[]; shown: RuleReasonPair | null; onShow(wishId: string): void }) {
  const others = pairs.filter((p) => p.wish.id !== shown?.wish.id)
  if (others.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-1" data-reason-others={name}>
      <h3 className="text-label-sm font-medium">{title}</h3>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {others.map((p) => (
          <li key={p.wish.id} className="flex min-w-0 items-center justify-between gap-3 py-1.5 text-label-sm">
            <button type="button" className={`${SPECS_LINK_WRAP} text-start`} onClick={() => onShow(p.wish.id)} data-reason-other={p.wish.id}><WishName wish={p.wish} orgSlug="" projectKey="" /></button>
            <FitBar fit={p.fit} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function Badge({ shown }: { shown: RuleReasonPair | null }): ReactNode {
  const { t } = useTranslation()
  if (!shown || shown.fit === null) return null
  return <span className="reasons-chip w-fit" data-tone={toneOf(shown.fit)} data-reason-number={shown.fit}>{t('specs.ruleReasons.fit.of', { fit: shown.fit })}</span>
}

/** Beside the table, where there is room. */
export function ReasonCard({ place, ruleId }: { place: DetailPlace; ruleId: string }) {
  const { t } = useTranslation()
  const { rule, problem, reload } = useReasonsOfRule(place, ruleId)
  const { shown, show } = useShown(rule)
  const heading = useRef<HTMLHeadingElement>(null)
  return (
    <section className={`${SPECS_PANEL} reasons-card flex min-w-0 flex-col gap-3 p-4`} aria-labelledby="reason-card-title" data-reason-card={ruleId}>
      <Badge shown={shown} />
      <h2 ref={heading} id="reason-card-title" tabIndex={-1} className="text-label-lg font-semibold wrap-anywhere outline-none" aria-live="polite">
        {rule ? titleOf(rule, shown, (wish, ofRule) => t('specs.ruleReasons.detail.title', { wish, rule: ofRule })) : t('specs.ruleReasons.detail.one')}
      </h2>
      {problem ? <SpecsProblemNotice problem={problem} onRetry={reload} /> : rule ? <Body place={place} rule={rule} shown={shown} onShow={show} heading={heading} /> : <SkeletonRows rows={4} label={t('specs.ruleReasons.detail.loading')} />}
    </section>
  )
}

/** Over the table, where it has no room beside it, as on a phone. */
export function ReasonSheet({ place, sheet, before, after }: { place: DetailPlace; sheet: SheetRef; before: SheetRef | null; after: SheetRef | null }) {
  const { t } = useTranslation()
  const { rule, problem, reload } = useReasonsOfRule(place, sheet.id)
  const { shown, show } = useShown(rule)
  const body = useRef<HTMLDivElement>(null)
  const is = rule ? 'ready' : problem === null ? 'loading' : problem.stale ? 'missing' : { problem, onRetry: reload }
  return (
    <SideSheet sheet={sheet} title={rule ? titleOf(rule, shown, (wish, ofRule) => t('specs.ruleReasons.detail.title', { wish, rule: ofRule })) : t('specs.ruleReasons.detail.one')} beside={<Badge shown={shown} />} is={is} before={before} after={after} startWidth="half">
      {rule && (
        <div ref={body} tabIndex={-1} className="flex min-w-0 flex-col gap-3 p-5 outline-none" data-reason-sheet={rule.ruleId}>
          <Body place={place} rule={rule} shown={shown} onShow={show} heading={body} />
        </div>
      )}
    </SideSheet>
  )
}
