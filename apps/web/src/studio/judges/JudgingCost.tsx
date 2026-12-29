/** What the judges cost when the tests of a project run (QUA-1), said before somebody starts them. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioProjectJudges } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { useKept } from '../tests/use-kept'
import { dollars } from '../runtimes/runtime-words'

/** Judges that a sentence names. */
const NAMED = 5

/** "When all tests run, models judge 450 answers of 150 tests. Judging costs about $0.42." */
export function JudgingWords({ judging: { tests, answers, costUsd, unknown } }: { judging: NonNullable<StudioProjectJudges['judging']> }) {
  const { t } = useTranslation()
  const amount = { count: answers, number: formatNumber(answers), tests: formatNumber(tests) }
  return (
    <p className="text-label-sm wrap-anywhere" data-judging-cost={costUsd ?? 'unknown'}>
      {t('studio.judges.cost.answers', amount)} {costUsd !== null ? t('studio.judges.cost.known', { cost: dollars(costUsd) }) : t('studio.judges.cost.unknown', { count: unknown.length, names: formatList(unknown.slice(0, NAMED)) })}
    </p>
  )
}

interface Props {
  client: StudioClient
  params: { orgId: string; projectId: string }
}

/** The same beside the button that starts the tests. Without an answer, and in a project without a judge, it says nothing: "0 answers of 0 tests" helps nobody. */
export function JudgingCost({ client, params }: Props) {
  return useGap('qua', params.orgId) ? <Asked client={client} params={params} /> : null
}

function Asked({ client, params: { orgId, projectId } }: Props) {
  const ask = useCallback((signal: AbortSignal) => client.call('studio.judges.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId])
  const { value } = useKept(ask)
  return value?.judging && value.judging.answers > 0 ? <JudgingWords judging={value.judging} /> : null
}
