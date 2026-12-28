/** How many runs a Runtime had in the last days, and what they cost: by package, and by day. Read when somebody opens it. */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioRuntimeNumbers } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { dayWords } from '../words'
import { dollars } from './runtime-words'

export const NUMBER_DAYS = 30

type Counts = Omit<StudioRuntimeNumbers['days'][number], 'day'>
const COLUMNS = [
  ['started', 'studio.runtimes.numbers.started'], ['done', 'studio.runtimes.numbers.done'], ['failed', 'studio.runtimes.numbers.failed'],
  ['canceled', 'studio.runtimes.numbers.canceled'], ['overdue', 'studio.runtimes.numbers.overdue'],
] as const satisfies readonly (readonly [keyof Counts, string])[]

/** What the Runtime keeps back (OBS-5) is no 0. */
const isKept = ({ keptBack = [] }: Counts, column: (typeof COLUMNS)[number][0]): boolean => keptBack.includes(column === 'failed' ? 'failed' : 'runs')
const KeptBack = () => <span className="whitespace-nowrap text-secondary" data-kept-back="">{useTranslation().t('studio.runtimes.numbers.keptBack')}</span>

function Table({ caption, first, rows }: { caption: string; first: string; rows: { key: string; name: ReactNode; counts: Counts }[] }) {
  const { t } = useTranslation()
  return (
    // Reached by the keyboard, because it scrolls sideways on a narrow page
    <div className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-label-sm tabular-nums">
        <caption className="pb-1 text-start font-medium">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            <th scope="col" className="py-1 pe-3 text-start font-medium">{first}</th>
            {COLUMNS.map(([key, word]) => <th key={key} scope="col" className="px-2 py-1 text-end font-medium">{t(word)}</th>)}
            <th scope="col" className="py-1 ps-2 text-end font-medium">{t('studio.runtimes.numbers.cost')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, name, counts }) => (
            <tr key={key} className="border-b border-border last:border-b-0" data-numbers-row={key}>
              <th scope="row" className="py-1 pe-3 text-start font-normal">{name}</th>
              {COLUMNS.map(([column]) => <td key={column} className="px-2 py-1 text-end">{isKept(counts, column) ? <KeptBack /> : formatNumber(counts[column])}</td>)}
              <td className="py-1 ps-2 text-end">{counts.keptBack?.includes('cost') ? <KeptBack /> : dollars(counts.costUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function NumbersView({ numbers }: { numbers: StudioRuntimeNumbers }) {
  const { t } = useTranslation()
  if (numbers.days.length === 0) return <p className="text-label-sm text-secondary" data-numbers="none">{t('studio.runtimes.numbers.none', { count: NUMBER_DAYS })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-4" data-numbers={numbers.days.length}>
      <Table
        caption={t('studio.runtimes.numbers.byPackage')} first={t('studio.runtimes.numbers.package')}
        rows={numbers.packages.map(({ area, package: name, ...counts }) => ({ key: `${area} ${name}`, name: <><span className="font-medium">{name}</span> <span className="text-secondary">{t('studio.runtimes.numbers.inArea', { area })}</span></>, counts }))}
      />
      {numbers.more && <p className="text-label-sm text-secondary">{t('studio.runtimes.numbers.more', { count: numbers.packages.length })}</p>}
      <Table caption={t('studio.runtimes.numbers.byDay')} first={t('studio.runtimes.numbers.day')} rows={numbers.days.map(({ day, ...counts }) => ({ key: day, name: <span className="whitespace-nowrap">{dayWords(day)}</span>, counts }))} />
      <p className="text-label-sm text-secondary">{t('studio.runtimes.numbers.note')}</p>
      {[...numbers.packages, ...numbers.days].some(({ keptBack }) => keptBack?.length) && <p className="text-label-sm text-secondary" data-numbers-kept-back="">{t('studio.runtimes.numbers.keptBackNote')}</p>}
    </div>
  )
}

export function Numbers({ client, orgId, runtimeId }: { client: StudioClient; orgId: string; runtimeId: string }) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.runtimes.numbers', { params: { orgId, runtimeId }, query: { days: NUMBER_DAYS } }, { signal }), [client, orgId, runtimeId])
  const { value, error, again } = useRead(read)
  if (error !== null) return <Problem error={error} onRetry={again} />
  return value ? <NumbersView numbers={value} /> : <Reading text={t('studio.runtimes.numbers.reading')} />
}
