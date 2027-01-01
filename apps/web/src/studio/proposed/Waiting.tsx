/** How many tests from real cases wait for somebody who takes them over (QUA-3), on the page with all tests of a project. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Section } from '../tests/parts'
import type { TestsPlace } from '../tests/place'
import { useKeptFresh } from '../tests/use-kept'

interface WaitingProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
}

export function Waiting({ client, params, hrefOf, onMove }: WaitingProps) {
  const { t } = useTranslation()
  const ask = useCallback((signal: AbortSignal) => client.call('studio.caseTests.list', { params }, { signal }), [client, params])
  // without an answer the way to the page is still here, and the page says what is wrong
  const { value, error } = useKeptFresh(ask)
  return (
    <Section title={t('studio.proposed.title')} name="proposed">
      <p className="text-secondary">{t('studio.proposed.overview')}</p>
      {!value && error === null && <div data-answer-waits="" />}
      <SaidHere>{value && <p data-proposed-waiting={value.open.length}>{value.open.length === 0 ? t('studio.proposed.noneWaits') : t('studio.proposed.waits', { count: value.open.length, number: formatNumber(value.open.length) })}</p>}</SaidHere>
      <ShellLink href={hrefOf({ page: 'proposed' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-proposed="">{t('studio.proposed.open')}</ShellLink>
    </Section>
  )
}
