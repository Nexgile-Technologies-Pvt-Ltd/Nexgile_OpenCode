/** How often programs have asked today. Of one program its name stands in the heading, of several each has a line. */
import { useId } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { countIn, guardPath, msIn, programName, type Sums, type Use } from '../words.ts'

/** Before somebody goes to the page of all calls. */
const MOST = 8

export function UsedToday({ area, use: { programs } }: { area: AreaOfMe; use: Use }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [first] = programs
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold break-words">
        {programs.length === 1 ? t('guard.used.by', { name: programName(texts, first!.by) }) : t('guard.used')}
      </h2>
      {programs.length === 0 && <p className="text-label">{t('guard.used.none')}</p>}
      {programs.length === 1 && <Numbers {...first!} />}
      {programs.length > 1 && <SumTable isInCard label={t('guard.used')} rows={programs.slice(0, MOST).map((one) => ({ ...one, id: one.by.id, name: programName(texts, one.by) }))} />}
      {programs.length > MOST && <p className="text-label">{t('guard.used.more', { count: programs.length - MOST })}</p>}
      <p className="text-label text-secondary">{t('guard.used.noText')}</p>
      <p className="text-label">
        <Link to={guardPath(area.id, 'calls')} className="text-link underline underline-offset-2 hover:no-underline">
          {t('guard.calls.all')}
        </Link>
      </p>
    </section>
  )
}

type Three = Pick<Sums, 'calls' | 'found' | 'middleMs'>
const useThree = () => {
  const { t, language } = useTexts()
  return ({ calls, found, middleMs }: Three) => [['calls', countIn(language, calls)], ['found', countIn(language, found)], ['time', middleMs === null ? t('guard.time.none') : msIn(language, middleMs)]] as const
}

/** Side by side also where the page is narrow. */
function Numbers(one: Three) {
  const { t } = useTexts()
  const three = useThree()
  return (
    <dl className="grid grid-cols-3 text-label">
      {three(one).map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="border-b border-subtle px-2 pb-2 text-secondary">{t(`guard.column.${name}`)}</dt>
          <dd className="px-2 pt-2">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function SumTable({ label, first, isInCard = false, rows }: { label: string; first?: string; isInCard?: boolean; rows: ReadonlyArray<Three & { id: string; name: string }> }) {
  const { t } = useTexts()
  const three = useThree()
  return (
    <Table isInCard={isInCard} look="short" label={label} columns={[{ id: 'program', name: first ?? t('guard.column.program') }, ...(['calls', 'found', 'time'] as const).map((id) => ({ id, name: t(`guard.column.${id}`) }))]}>
      {rows.map(({ id, name, ...one }) => (
        <Row key={id}>
          <RowName>{name}</RowName>
          {three(one).map(([column, value]) => (
            <Cell key={column} of={column}>
              {value}
            </Cell>
          ))}
        </Row>
      ))}
    </Table>
  )
}
