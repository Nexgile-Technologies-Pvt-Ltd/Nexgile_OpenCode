/**
 * The Changes tab of a feature document's page (DOC-1 step 6, DOC-1.3): the specs that change the feature
 * (`specs.features.changes`, newest link first), each linked to its spec, with where it stands (open with its work
 * items, or finished and when) and what its latest finish did to the feature (DOC-1.2): queued, the agent at work, the
 * agent's suggestions on the feature (they wait in the Suggestions tab until someone accepts them), or **not updated
 * automatically** and why. DPH-1: and how many of its requirements wait on the feature as suggestions, word for word.
 *
 * The list is read again when SPC-02's project event stream says something changed, and every 15 seconds while an
 * update is queued or running. A read that fails says so with Retry; a later quiet read that fails keeps the list.
 * Everyone who may read the feature sees the tab; it changes nothing.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureChange } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlagOffByDefault } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SecondaryButton } from '../../pages/page-parts'
import { JobTrouble } from '../agent/JobTrouble'
import { ShellLink } from '../components/parts'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { specPath } from '../paths'
import { TYPE_KEYS } from '../phase'
import { specsProblem } from '../specs-errors'
import { changeStateLine, updateLine, updatePending, updateReasonKey } from './model'

/** How often the tab reads the list again while an update is queued or running. */
export const CHANGES_PENDING_REFRESH_MS = 15_000

type State = { status: 'loading' } | { status: 'ready'; items: FeatureChange[] } | { status: 'error'; error: unknown }

/** The project key of the page's address (`/o/:org/specs/:key/…`), for links to the specs. */
export function projectKeyOfPage(): string | null {
  if (typeof window === 'undefined') return null
  return /^\/o\/[^/]+\/specs\/([^/]+)/.exec(window.location.pathname)?.[1] ?? null
}

export interface ChangesListProps {
  projectId: string
  state: State
  locale: string
  /** Where a spec opens; null when the page's address does not say the project. */
  hrefOf(change: FeatureChange): string | null
  onRetry(): void
  /** DPH-1: the requirements of a finished spec come here by themselves. */
  bringsRequirements?: boolean
}

/** The tab's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function ChangesList({ projectId, state, locale, hrefOf, onRetry, bringsRequirements = false }: ChangesListProps) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.features.changes.loading')}</LoadingStatus>
  if (state.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-2" role="alert" data-feature-changes-error="">
        <p className="text-label-sm">{t(specsProblem(state.error).key)}</p>
        <SecondaryButton onClick={onRetry}>{t('specs.features.changes.retry')}</SecondaryButton>
      </div>
    )
  }
  const date = (iso: string) => formatDate(iso, { locale })
  // once, for the one that stopped last: what the provider said is the same for all of them
  const stopped = state.items
    .filter(({ update }) => update.state === 'not_updated' && update.reason === 'turn_failed')
    .reduce<FeatureChange | null>((last, change) => ((change.update.at ?? '') >= (last?.update.at ?? '') ? change : last), null)
  return (
    <section className="flex flex-col gap-3 text-label-sm" data-feature-changes={state.items.length}>
      <p className="text-foreground/70">{t(bringsRequirements ? 'specs.features.changes.introWithRequirements' : 'specs.features.changes.intro')}</p>
      {state.items.length === 0 ? (
        <p className="text-foreground/70" data-feature-changes-empty="">{t('specs.features.changes.none')}</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t('specs.features.changes.title')}>
          {state.items.map((change) => {
            const href = hrefOf(change)
            const stateLine = changeStateLine(change, date)
            const update = updateLine(change.update)
            return (
              <li key={change.specId} className="flex flex-col gap-0.5 border-t border-border pt-2 first:border-t-0 first:pt-0" data-feature-change={change.slug} data-change-state={change.state} data-update-state={change.update.state}>
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {href ? (
                    <ShellLink href={href} className="min-w-0 break-words font-medium underline-offset-2 hover:underline" data-feature-change-link="">
                      <span {...nameProps(change.title, 120)} />
                    </ShellLink>
                  ) : (
                    <span className="min-w-0 break-words font-medium" {...nameProps(change.title, 120)} />
                  )}
                  <span className="text-foreground/70">{t(TYPE_KEYS[change.type])}</span>
                </span>
                <span data-change-state-line="">{t(stateLine.key, stateLine.values)}</span>
                {update && (
                  <span className={change.update.state === 'not_updated' ? 'text-foreground' : 'text-foreground/70'} data-update-line="" {...(change.update.state === 'queued' || change.update.state === 'running' ? { role: 'status' } : {})}>
                    {t(update.key, update.values)}
                    {change.update.state === 'not_updated' && <> {t(updateReasonKey(change.update.reason))}</>}
                  </span>
                )}
                {change.requirementsWaiting !== undefined && <span data-requirements-waiting={change.requirementsWaiting}>{t('specs.features.changes.requirementsWaiting', { count: change.requirementsWaiting })}</span>}
                {change === stopped && <JobTrouble projectId={projectId} errorCode="turn_failed" at={change.update.at} />}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function ChangesPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const { i18n } = useTranslation()
  const org = useOptionalCurrentOrg()
  const bringsRequirements = useFlagOffByDefault('specs.full_depth', ctx.orgId) === 'on'
  const [state, setState] = useState<State>({ status: 'loading' })
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const out = await client.call('specs.features.changes', { params: { orgId: ctx.orgId, documentId: ctx.documentId } })
        if (mine === round.current && mounted.current) setState({ status: 'ready', items: out.items })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        // a quiet read that fails keeps the list
        setState((prev) => (quiet && prev.status === 'ready' ? prev : { status: 'error', error }))
      }
    },
    [client, ctx.documentId, ctx.orgId],
  )

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load])
  useProjectEvents(ctx.orgId, eventsProjectOf(ctx), () => void load(true))
  const pending = state.status === 'ready' && updatePending(state.items)
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => void load(true), CHANGES_PENDING_REFRESH_MS)
    return () => clearInterval(timer)
  }, [pending, load])

  const key = projectKeyOfPage()
  return (
    <ChangesList
      projectId={ctx.projectId}
      state={state}
      locale={i18n.language || 'en'}
      hrefOf={(change) => (org && key ? specPath(org.slug, key, change.slug) : null)}
      onRetry={() => void load(false)}
      bringsRequirements={bringsRequirements}
    />
  )
}
