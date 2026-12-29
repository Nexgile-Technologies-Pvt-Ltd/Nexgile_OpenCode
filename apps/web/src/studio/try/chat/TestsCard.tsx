/** The tests of a project that ask a question and say which rows have to come back (DAT-6), and how the tests came out when they ran last. */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { BADGE } from '../../judges/parts'
import { useKeptFresh } from '../../tests/use-kept'
import { ASIDE_CARD } from './ExamplesCard'

export interface TestsCardProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  model: PackageModel
  version: number
  /** `studio.gaps.qua`: the reports of all versions can be read. */
  hasReports: boolean
  href: string
}

export function TestsCard({ client, params, model, version, hasReports, href }: TestsCardProps) {
  const { t } = useTranslation()
  const count = useMemo(() => Object.values(model.tests).filter(({ talk }) => talk?.some((turn) => typeof turn !== 'string' && turn.answer?.rows !== undefined)).length, [model])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version of the project may have a report
  const ask = useCallback((signal: AbortSignal) => client.call('studio.testReports.list', { params }, { signal }), [client, params, version])
  const { value } = useKeptFresh(hasReports ? ask : null)
  const last = value?.reports.find(({ counts, read }) => counts && read !== null && read.numbers.tests > 0)
  const numbers = last?.read?.numbers
  return (
    <section aria-labelledby="chat-tests" className={ASIDE_CARD} data-chat-part="tests">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="chat-tests" className="text-label font-semibold">{t('studio.try.rowTests.title')}</h2>
        {numbers && (
          <span className={`${BADGE} ${numbers.right === numbers.tests ? 'bg-success-tint text-success' : 'bg-info-tint text-info'}`} data-tests-right={`${numbers.right} ${numbers.tests}`}>
            {t('studio.try.rowTests.right', { right: formatNumber(numbers.right), all: formatNumber(numbers.tests) })}
          </span>
        )}
      </div>
      <p className="text-label-sm text-secondary" data-row-tests={count}>{count === 0 ? t('studio.try.rowTests.none') : t('studio.try.rowTests.count', { count, number: formatNumber(count) })}</p>
      {last && last.version !== version && <p className="text-label-sm text-secondary" data-tests-of={last.version}>{t('studio.try.rowTests.older', { version: formatNumber(last.version) })}</p>}
      <ShellLink href={href} className={`${LINK} w-fit`} data-to-tests="">{t('studio.try.rowTests.all')}</ShellLink>
    </section>
  )
}
