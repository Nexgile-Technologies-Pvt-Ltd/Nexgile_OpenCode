/** What is judged of one agent: how much of each kind of its work, at most how many a day, and what is not judged at all (EVA-3). */
import { useId } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { useTexts } from '../../state/console.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type SampleRow, sampleRows, shareText } from '../kinds.ts'
import type { AgentScore } from '../words.ts'

export function SampleCard({ agent }: { agent: AgentScore }) {
  const { t, language } = useTexts()
  const id = useId()
  const rows = sampleRows(agent)
  if (agent.money === null || rows.length === 0) return null
  const talk = rows.find(({ sample }) => sample?.kind === 'talk')?.sample
  const only = rows.find(({ sample }) => sample?.kind === 'call')?.sample?.only
  return (
    <section aria-labelledby={id} data-samples className="min-w-0 rounded-lg border bg-paper px-4 py-3.5">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('quality.judged')}
      </h2>
      <Table label={t('quality.judged')} look="short" isInCard columns={[{ id: 'kind', name: t('quality.samples.kind') }, { id: 'sample', name: t('quality.samples.sample') }, { id: 'most', name: t('quality.samples.most') }]}>
        {rows.map((row) => (
          <Row key={row.kind}>
            <RowName>{kindText(t, row)}</RowName>
            <Cell of="sample">{row.sample === null ? <span className="text-secondary">{t('quality.samples.none')}</span> : shareText({ t, language }, row.sample)}</Cell>
            <Cell of="most">
              {row.sample && t('quality.samples.aDay', { count: row.sample.atMost })}
              {row.sample?.money && <span className="block">{t('quality.samples.moneyADay', { money: dollarsIn(language, row.sample.money) })}</span>}
            </Cell>
          </Row>
        ))}
      </Table>
      <div className="mt-2 space-y-1 text-label text-secondary">
        {talk?.quietMinutes && <p>{t('quality.samples.quiet', { count: talk.quietMinutes })}</p>}
        {(only === 'changes' || only === 'failed') && <p>{t(`quality.samples.${only}`)}</p>}
        <p>{t('quality.samples.money', { money: dollarsIn(language, agent.money), today: dollarsIn(language, agent.spentToday) })}</p>
      </div>
    </section>
  )
}

export const kindText = (t: ReturnType<typeof useTexts>['t'], { kind, isBoth }: Pick<SampleRow, 'kind' | 'isBoth'>): string => t(isBoth ? 'quality.kind.both' : `quality.kind.${kind}`)
