/**
 * RUL-8: the test cases of a rule that did not pass on the old system, on the page of the open point about the rule. The
 * result and its evidence stand on the run's page; here a person sees that either the rule or the test is wrong, and
 * opens both.
 */
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenPointTest } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { testRunPath } from '../paths'
import { ResultBadge } from '../tests/parts'
import type { Place } from './parts'

export function TestsOfPoint({ tests, more = 0, at }: { tests: readonly OpenPointTest[]; /** So many older ones are not among them. */ more?: number; at: Pick<Place, 'orgSlug' | 'projectKey'> }) {
  const { t } = useTranslation()
  const id = useId()
  if (tests.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-point-tests={tests.length}>
      <h3 id={id} className="text-label font-semibold">{t('specs.openPoints.tests.title')}</h3>
      <p className="text-label-sm text-foreground/70">{t('specs.openPoints.tests.hint')}</p>
      <ul aria-labelledby={id} className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
        {tests.map((x) => (
          <li key={x.executionId} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-point-test={x.caseKey} data-point-test-result={x.result}>
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ShellLink
                href={testRunPath(at.orgSlug, at.projectKey, x.runId, `?execution=${encodeURIComponent(x.executionId)}`)}
                className={SPECS_LINK_WRAP}
              >
                <span className="font-mono">{x.caseKey}</span> <span dir="auto">{x.caseTitle}</span>
              </ShellLink>
              {x.result !== 'none' && <ResultBadge result={x.result} />}
            </p>
            <p className="min-w-0 wrap-anywhere text-foreground/70">
              <span dir="auto">{x.runName}</span>, {formatDate(x.at)}
              {x.files > 0 && <>, {t('specs.openPoints.tests.files', { count: x.files })}</>}
            </p>
            {x.result === 'none' && <p>{t('specs.openPoints.tests.takenBack')}</p>}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-label-sm text-foreground/70" data-point-tests-more={more}>{t('specs.openPoints.tests.more', { count: more, number: formatNumber(more) })}</p>}
    </section>
  )
}
