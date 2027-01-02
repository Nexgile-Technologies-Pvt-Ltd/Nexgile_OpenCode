/**
 * A test case's runs (TST-3.3), on the case's page: the case in every run, newest run first, with its result, tester
 * and when it was recorded, and the system the run tests (RUL-8); each opens the run's page with that execution open. **Show more** reads the next page.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { TestCaseExecution } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { datesApart } from '../by-name'
import { ShellLink } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { testRunPath } from '../paths'
import { oneName } from '../variants/model'
import { isTestEvent } from './model'
import { ResultBadge, RunStatusBadge } from './parts'
import { SystemTag } from './run-system'

export interface CaseRunsViewProps {
  orgSlug: string
  projectKey: string
  items: readonly TestCaseExecution[]
  /** SCP-10: the variants of the project, for the names of those that runs were for. */
  variants?: ProjectVariants
  status: 'loading' | 'ready' | 'error'
  hasMore: boolean
  loadingMore: boolean
  now: number
  onMore(): void
  onRetry(): void
}

export function CaseRunsView(props: CaseRunsViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  // a run can stand here several times, once for each variant
  const runs = datesApart(props.items.map((x) => ({ id: x.runId, name: x.runName, createdAt: x.createdAt })), (run) => run.name, 'created', (run) => run.createdAt)
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2" data-case-runs="">
      <h2 id={`${id}-h`} className="text-label-lg font-semibold">{t('specs.tests.page.runs')}</h2>
      {props.status === 'loading' && props.items.length === 0 ? (
        <p className="text-label-sm text-foreground/70" role="status" data-answer-waits="">{t('specs.tests.page.runsLoading')}</p>
      ) : props.status === 'error' && props.items.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          <span>{t('specs.tests.page.runsFailed')}</span>
          <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onRetry}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      ) : props.items.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-case-runs-none="">{t('specs.tests.page.noRuns')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.tests.page.runs')}>
          {props.items.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5 text-label-sm" data-case-run={x.runId}>
              <ShellLink href={testRunPath(props.orgSlug, props.projectKey, x.runId, `?execution=${encodeURIComponent(x.id)}`)} className="min-w-0 break-words font-medium underline-offset-2 hover:underline" data-case-run-link="">
                <span {...nameProps(runs.get(x.runId)!, 200)} />
              </ShellLink>
              <RunStatusBadge status={x.runStatus} />
              <SystemTag system={x.runSystem} name={x.runSystemName} />
              {x.variant.length > 0 && <span className="min-w-0 wrap-anywhere" dir="auto" data-case-run-variant={x.variant.join(',')}>{oneName(x.variant, props.variants ?? [])}</span>}
              <ResultBadge result={x.result} />
              <span className="text-foreground/70">{x.tester ? <span {...nameProps(x.tester.name ?? t('specs.tests.assignee.former'), 120)} /> : t('specs.tests.run.noTester')}</span>
              {x.finishedAt && <time dateTime={x.finishedAt} className="text-foreground/70">{relativeTime(x.finishedAt, props.now, i18n.language) ?? ''}</time>}
            </li>
          ))}
        </ul>
      )}
      {props.hasMore && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={props.loadingMore} onClick={props.onMore} data-case-runs-more="">
          {props.loadingMore ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </section>
  )
}

export function CaseRuns({ orgId, orgSlug, projectId, projectKey, caseId, variants = [], client }: { orgId: string; orgSlug: string; projectId: string; projectKey: string; caseId: string; variants?: ProjectVariants; client: SpecsClient }) {
  const [runs, list] = usePagedList<TestCaseExecution>(`test-case-runs:${orgId}:${caseId}`, (cursor) =>
    client.call('specs.testCases.executions', { params: { orgId, caseId }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }),
    { quiet: true },
  )
  // somebody records a result in a run, or starts one with this case
  useProjectEventsOf(orgId, projectId, isTestEvent, () => void list.refresh())
  return (
    <CaseRunsView
      orgSlug={orgSlug}
      projectKey={projectKey}
      items={runs.items}
      variants={variants}
      status={runs.status}
      hasMore={runs.hasMore}
      loadingMore={runs.loadingMore}
      now={serverNow()}
      onMore={() => void list.loadMore()}
      onRetry={() => void list.refresh()}
    />
  )
}
