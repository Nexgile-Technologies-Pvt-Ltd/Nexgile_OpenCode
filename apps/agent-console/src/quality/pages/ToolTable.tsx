/** The calls of each tool side by side: how many were judged, how many of them were right or got wrong values, how many failed, and how long they took (EVA-3). */
import { type ReactNode } from 'react'
import { lengthIn } from '../../runs/lengths.ts'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { ONLY, type Only } from '../kinds.ts'
import type { ToolOfDays } from '../words.ts'

export const TOOLS_HEADING = 'quality-tools'
/** Before somebody asks for the others. */
const FIRST = 12
/** From so many percent on it stands out. Where a tool changes something, one wrong call is enough. */
const MANY = 5

export interface ToolTableProps {
  tools: readonly ToolOfDays[]
  only: Only | undefined
  /** The tool whose days and calls are shown below. */
  shown: string | null
  pathOf(more: { tool?: string | null; only?: Only | null }): string
}

export function ToolTable({ tools, only, shown, pathOf }: ToolTableProps) {
  const { t, language } = useTexts()
  const [isAll, setAll] = useOpened('tools', false)
  const percent = (share: number): ReactNode => <span className="whitespace-nowrap">{new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(share)}</span>
  const found = tools.filter(({ changes, failed }) => (only === 'changes' ? changes : only === 'failed' ? failed > 0 : true))
  const rows = isAll ? found : found.filter(({ tool }, index) => index < FIRST || tool === shown)
  return (
    <section aria-labelledby={TOOLS_HEADING} data-tools className="min-w-0 rounded-lg border bg-paper px-4 py-3.5">
      <h2 id={TOOLS_HEADING} className="mb-1 text-label-lg font-semibold">
        {t('quality.tools')}
      </h2>
      {found.length === 0 ? (
        <p className="py-3 text-label text-secondary">{t(tools.length === 0 ? 'quality.tools.none' : 'quality.tools.noneSuch')}</p>
      ) : (
        <Table label={t('quality.tools')} look="numbers" isInCard columns={[{ id: 'tool', name: t('quality.tools.tool'), className: '@2xl:w-2/5' }, { id: 'judged', name: t('quality.table.judged.short') }, { id: 'right', name: t('quality.tools.right') }, { id: 'wrong', name: t('quality.tools.wrong') }, { id: 'failed', name: t('quality.tools.failed') }, { id: 'time', name: t('quality.tools.time') }]}>
          {rows.map(({ tool, title, changes, isRare, judged, calls, right, wrongValues, failed, refused, middleMs, slowMs }) => (
            <Row key={tool} data-tool={tool}>
              <RowName>
                <Link to={pathOf({ tool: tool === shown ? null : tool })} aria-current={tool === shown ? 'true' : undefined} className="inline-flex min-h-6 items-center font-medium underline-offset-2 wrap-anywhere hover:underline aria-[current]:underline pointer-coarse:min-h-11">
                  {visible(title)}
                </Link>{' '}
                {changes && <Pill tone="info">{t('quality.tools.changes')}</Pill>} {isRare && <Pill>{t('quality.tools.rare')}</Pill>}
              </RowName>
              <Cell of="judged" className="tabular-nums">{t('quality.tools.judged', { judged, calls })}</Cell>
              <Cell of="right" className="tabular-nums">{right === null ? '–' : percent(right)}</Cell>
              <Cell of="wrong" className="tabular-nums">
                {wrongValues === null ? <span className="text-secondary">{t('quality.tools.unknown')}</span> : Math.round(wrongValues * 100) >= (changes ? 1 : MANY) ? <Pill tone="bad">{percent(wrongValues)}</Pill> : percent(wrongValues)}
              </Cell>
              <Cell of="failed" className="tabular-nums">
                {percent(failed)}
                {refused > 0 && <span className="block text-secondary">{t('quality.tools.refused', { count: refused })}</span>}
              </Cell>
              <Cell of="time" className="tabular-nums">
                {middleMs === null ? '–' : lengthIn(language, middleMs)}
                {slowMs !== null && slowMs !== middleMs && <span className="block text-secondary">{t('quality.tools.slow', { time: lengthIn(language, slowMs) })}</span>}
              </Cell>
            </Row>
          ))}
        </Table>
      )}
      {rows.length < found.length && (
        <Button className="mt-2" onClick={() => setAll(true)}>
          {t('quality.tools.more', { count: found.length - rows.length })}
        </Button>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-label">
        <nav aria-label={t('quality.tools.only')} className="flex flex-wrap gap-2">
          {ONLY.map((one) => (
            <Link
              key={one} to={pathOf({ only: only === one ? null : one })} aria-current={only === one ? 'true' : undefined}
              className={`inline-flex min-h-7 items-center rounded-full border px-3 pointer-coarse:min-h-11 ${only === one ? 'border-accent bg-accent-tint font-semibold text-accent' : 'border-control hover:bg-fill-hover'}`}
            >
              {t(`quality.tools.only.${one}`)}
            </Link>
          ))}
        </nav>
        <p className="text-secondary">{t('quality.tools.always')}</p>
      </div>
    </section>
  )
}
