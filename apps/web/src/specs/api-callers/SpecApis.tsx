/**
 * What a spec's API contracts change for those who call them (IMP-4), each compared with what clients have now: on the Impact
 * tab (`SpecApis`) and in the Approve dialog of the design (`ApisApproveNotice`), where a policy can ask for a plan.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ImpactApi } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { WarningNotRead } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { changePlace, changeText, COMPARISON_STATE_KEYS } from '../contracts/model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specContractPath } from '../paths'
import { touchedWords } from './ChangeCallers'
import { PLAN_KEYS, PlanWords } from './ChangePlan'
import { callersProblem } from './model'
import { HINT, LINK } from './parts'

type State = { status: 'loading' } | { status: 'ready'; items: readonly ImpactApi[] } | { status: 'error'; error: unknown }

/** Read when it is shown and when `refreshKey` changes; what is shown stays while it is read again. */
export function useSpecApis(client: Pick<SpecsClient, 'call'>, orgId: string, specId: string, isOn: boolean, refreshKey: unknown): { state: State; reload(): void } {
  const [state, setState] = useState<State>({ status: 'loading' })
  const round = useRef(0)
  const reload = useCallback(() => {
    const mine = ++round.current
    client.call('specs.impact.apis', { params: { orgId, specId } }).then(
      ({ items }) => mine === round.current && setState({ status: 'ready', items }),
      (error: unknown) => mine === round.current && setState((now) => (now.status === 'ready' ? now : { status: 'error', error })),
    )
  }, [client, orgId, specId])
  useEffect(() => {
    if (!isOn) return
    reload()
    const running = round
    return () => {
      running.current++
    }
  }, [isOn, reload, refreshKey])
  return { state, reload }
}

export interface ApisPlace {
  orgId: string
  orgSlug: string
  projectKey: string
  spec: { id: string; slug: string }
}

/** The part of the Impact tab; nothing for a spec without a contract, for people with a part of the project, and while the switch is off. */
export function SpecApis({ client, place, refreshKey }: { client: Pick<SpecsClient, 'call'>; place: ApisPlace; refreshKey: unknown }) {
  const { t } = useTranslation()
  const isOn = useFlag('specs.api_callers', place.orgId)
  const { state, reload } = useSpecApis(client, place.orgId, place.spec.id, isOn, refreshKey)
  if (!isOn) return null
  if (state.status === 'loading') return <SkeletonRows rows={1} label={t('specs.apiCallers.spec.loading')} />
  if (state.status === 'error') {
    const problem = callersProblem(state.error)
    return problem.stale ? null : <SpecsProblemNotice problem={{ ...problem, field: undefined }} onRetry={reload} />
  }
  return <SpecApisList items={state.items} place={place} />
}

export function SpecApisList({ items, place }: { items: readonly ImpactApi[]; place: Pick<ApisPlace, 'orgSlug' | 'projectKey' | 'spec'> }) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="spec-apis" data-spec-apis={items.length}>
      <h2 id="spec-apis" className="text-label font-semibold">{t('specs.apiCallers.spec.title')}</h2>
      <ul className="flex min-w-0 flex-col gap-3">
        {items.map((api) => (
          <li key={api.documentId} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" data-spec-api={api.name} data-breaking={api.breaking} data-plan={api.plan.state}>
            <ApiHead api={api} href={specContractPath(place.orgSlug, place.projectKey, place.spec.slug, api.documentId, { view: 'changes' })} callersHref={specContractPath(place.orgSlug, place.projectKey, place.spec.slug, api.documentId, { view: 'callers' })} />
            {api.changes.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-2">
                {api.changes.map((change) => {
                  const words = touchedWords(change, t)
                  return (
                    <li key={change.id} className="flex min-w-0 flex-col gap-0.5" data-spec-api-change={change.id}>
                      <p className="wrap-anywhere">{changeText(change, t)}</p>
                      {change.route && <p className="wrap-anywhere text-foreground/70"><span className="font-mono">{change.route}</span>{change.routeCount > 1 && <> {t('specs.contracts.compare.andRoutes', { count: change.routeCount - 1 })}</>}{change.where.part !== 'route' && <> · {changePlace(change, t)}</>}</p>}
                      {words.length > 0 && <p>{words.join(' ')}</p>}
                    </li>
                  )
                })}
              </ul>
            )}
            {api.breaking > api.changes.length && <p className={HINT}>{t('specs.contracts.compare.omitted', { count: api.breaking - api.changes.length })}</p>}
            {(api.plan.plan || api.plan.state !== 'none_needed') && <PlanLine api={api} />}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The contract, how many of its changes break a client, and whom all of them touch. */
function ApiHead({ api, href, callersHref }: { api: ImpactApi; href: string; callersHref: string | null }) {
  const { t } = useTranslation()
  const { base } = api
  const words = touchedWords(api, t)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="wrap-anywhere">
        <ShellLink href={href} className={`font-mono font-medium ${LINK}`} data-spec-api-link="">{api.name}</ShellLink>
        <span className={api.breaking > 0 ? 'font-medium' : 'text-foreground/70'}> · {apiStateWords(api, t)}</span>
      </p>
      {base && api.state === 'compared' && <p className="text-foreground/70 wrap-anywhere">{base.release && base.at ? t('specs.contracts.compare.releaseOf', { name: base.release, date: formatDate(base.at) }) : base.repository ? t('specs.apiCallers.spec.repository', { repository: base.repository }) : base.at ? t('specs.contracts.compare.versionOf', { date: formatDate(base.at) }) : null}</p>}
      {api.breaking > 0 && api.isKnown && !(words.length === 0 && api.unsearched === api.breaking) && <p data-spec-api-touched={`${api.inside}/${api.maybe}/${api.outside}`}>{words.length > 0 ? words.join(' ') : t('specs.apiCallers.touched.nobodyAll')}</p>}
      {api.lookedAt !== null && api.unsearched > 0 && (
        <p data-spec-api-unknown="some">{t('specs.apiCallers.spec.someNotSearched', { count: api.unsearched, changes: formatNumber(api.unsearched) })}{callersHref && <> <ShellLink href={callersHref} className={LINK}>{t('specs.apiCallers.spec.look')}</ShellLink></>}</p>
      )}
      {api.breaking > 0 && api.lookedAt === null && (
        <p data-spec-api-unknown={api.isKnown ? 'code' : 'all'}>{t(api.isKnown ? 'specs.apiCallers.spec.codeNotLooked' : 'specs.apiCallers.spec.notLooked')}{callersHref && <> <ShellLink href={callersHref} className={LINK}>{t('specs.apiCallers.spec.look')}</ShellLink></>}</p>
      )}
    </div>
  )
}

function apiStateWords(api: ImpactApi, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (api.state === 'not_compared') return t('specs.apiCallers.spec.notCompared')
  if (api.state === 'never_approved') return t('specs.apiCallers.noLast')
  if (api.state !== 'compared') return t(COMPARISON_STATE_KEYS[api.state])
  return api.breaking === 0 ? t('specs.contracts.compare.noBreaking') : t('specs.contracts.compare.breaking', { count: api.breaking, breaking: formatNumber(api.breaking) })
}

function PlanLine({ api: { plan } }: { api: Pick<ImpactApi, 'plan'> }) {
  const { t } = useTranslation()
  return (
    <p className="wrap-anywhere" data-spec-api-plan={plan.state}>
      {plan.state !== 'ready' && <>{t(PLAN_KEYS[plan.state])} </>}
      {plan.plan && <PlanWords plan={plan.plan} />}
    </p>
  )
}

/** With the policy, a contract in one of these states keeps the design from being approved, as the platform decides it. */
export const planBlocks = (api: Pick<ImpactApi, 'plan'>): boolean => api.plan.state === 'missing' || api.plan.state === 'incomplete' || api.plan.state === 'unknown'

export interface ApisApproveNoticeProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  specId: string
  /** The policy wants a plan for what breaks a caller. */
  required: boolean
  /** The page of a contract's changes. */
  hrefOf(documentId: string): string
  refreshKey: unknown
}

/** In the Approve dialog of the design: the contracts that break somebody, whom, and their plans. Null for one without. */
export function ApisApproveNotice({ client, orgId, specId, required, hrefOf, refreshKey }: ApisApproveNoticeProps) {
  const isOn = useFlag('specs.api_callers', orgId)
  const { state, reload } = useSpecApis(client, orgId, specId, isOn, refreshKey)
  if (isOn && state.status === 'error') return <WarningNotRead of="apis" error={state.error} again={reload} />
  if (!isOn) return null
  return state.status === 'ready' ? <ApisApproveView items={state.items} required={required} hrefOf={hrefOf} /> : <div data-answer-waits="" />
}

export function ApisApproveView({ items, required, hrefOf }: Pick<ApisApproveNoticeProps, 'required' | 'hrefOf'> & { items: readonly ImpactApi[] }) {
  const { t } = useTranslation()
  const shown = items.filter((api) => api.breaking > 0 || api.plan.plan !== null || planBlocks(api))
  if (shown.length === 0) return null
  const blocks = required && shown.some(planBlocks)
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" aria-label={t('specs.apiCallers.spec.title')} data-approve-apis={shown.length}>
      <ul className="flex min-w-0 flex-col gap-2">
        {shown.map((api) => (
          <li key={api.documentId} className="flex min-w-0 flex-col gap-1" data-approve-api={api.name} data-plan={api.plan.state}>
            <ApiHead api={api} href={hrefOf(api.documentId)} callersHref={null} />
            <PlanLine api={api} />
          </li>
        ))}
      </ul>
      {blocks && <p className="text-destructive" data-approve-apis-blocks="">{t('specs.apiCallers.spec.blocks')}</p>}
    </section>
  )
}
