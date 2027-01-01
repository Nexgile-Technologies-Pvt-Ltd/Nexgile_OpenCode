/** What is not in the numbers, by name, and what they mean. A report that lacks something never looks as if it were whole. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_USE_APART, STUDIO_USE_LIMITS as L, type StudioUseColumn, type StudioUseReport } from '@nexgile/platform-client'
import { formatDateTime, formatDay, formatList, formatNumber } from '../../../format'
import { Notice } from '../../../pages/page-parts'

type Less = StudioUseReport['tellsLess'][number]
const KEPT = { runs: 'studio.use.kept.runs', failed: 'studio.use.kept.failed', cost: 'studio.use.kept.cost', waiting: 'studio.use.kept.waiting', quality: 'studio.use.kept.quality', agents: 'studio.use.kept.agents' } as const satisfies Record<Less['keepsBack'][number], string>
/** Names in one line, before the number of the rest. */
const NAMES = 5

/** Above the table: the Runtimes of which a part of these days has not come. */
export function Holes({ holes }: Pick<StudioUseReport, 'holes'>) {
  const { t } = useTranslation()
  if (holes.length === 0) return null
  return (
    <Notice tone="info">
      <span className="font-semibold">{t('studio.use.holes')}</span>
      <ul role="list" className="flex flex-col gap-0.5" data-use-holes={holes.length}>
        {holes.map(({ runtime, heardAt, isTakenBack, from }) => (
          <li key={runtime.id} data-use-hole={runtime.name}>
            {isTakenBack ? t('studio.use.holes.never', { runtime: written(runtime.name), day: formatDay(from) }) : t('studio.use.holes.one', { runtime: written(runtime.name), when: formatDateTime(heardAt), day: formatDay(from) })}
          </li>
        ))}
      </ul>
    </Notice>
  )
}

/** Which areas let Studio know less, and who changes that. */
export function TellsLess({ tellsLess, moreTellsLess }: Pick<StudioUseReport, 'tellsLess' | 'moreTellsLess'>) {
  const { t } = useTranslation()
  if (tellsLess.length === 0) return null
  const placeOf = ({ area, runtime }: Less): string => t('studio.use.less.place', { area: written(area), runtime: written(runtime.name) })
  const placesOf = (some: readonly Less[], more = 0): string => {
    const others = Math.max(0, some.length - NAMES) + more
    return formatList([...some.slice(0, NAMES).map(placeOf), ...(others > 0 ? [t('studio.use.less.others', { count: others, number: formatNumber(others) })] : [])])
  }
  const [none, old, numbers] = (['no', 'old', 'numbers'] as const).map((tells) => tellsLess.filter((one) => one.tells === tells)) as [Less[], Less[], Less[]]
  const keeping = tellsLess.filter(({ keepsBack }) => keepsBack.length > 0)
  return (
    <details className="min-w-0 rounded-xl border border-border bg-raised px-4 py-3 text-label-sm" data-use-less={tellsLess.length + moreTellsLess}>
      <summary className="cursor-pointer text-label font-semibold">{t('studio.use.less')}</summary>
      <div className="flex min-w-0 flex-col gap-2 pt-2">
        <p className="max-w-4xl text-secondary">{t('studio.use.less.more')}</p>
        <ul role="list" className="flex min-w-0 flex-col gap-1 wrap-anywhere">
          {none.length > 0 && <li data-less="no">{t('studio.use.less.no', { places: placesOf(none, moreTellsLess) })}</li>}
          {old.length > 0 && <li data-less="old">{t('studio.use.less.old', { places: placesOf(old) })}</li>}
          {numbers.length > 0 && <li data-less="numbers">{t('studio.use.less.numbers', { places: placesOf(numbers) })}</li>}
          {keeping.slice(0, NAMES).map((one) => <li key={placeOf(one)} data-less="kept">{t('studio.use.less.keepsBack', { place: placeOf(one), what: formatList(one.keepsBack.map((word) => t(KEPT[word]))) })}</li>)}
          {keeping.length > NAMES && <li data-less="more">{t('studio.asFile.more', { count: keeping.length - NAMES, number: formatNumber(keeping.length - NAMES) })}</li>}
        </ul>
      </div>
    </details>
  )
}

/** Below the table: what the numbers count. */
export function UseNotes({ report, columns, seesAll }: { report: StudioUseReport; columns: readonly StudioUseColumn[]; seesAll: boolean }) {
  const { t } = useTranslation()
  const { by, then, total, lines, moreLines, tellsLess } = report
  const isApart = [by, then].some((one) => one !== null && STUDIO_USE_APART.includes(one) && one !== 'workflow' && one !== 'release')
  const missing = moreLines + lines.reduce((sum, line) => sum + line.moreLines, 0)
  const unpriced = total.callsWithoutPrice ?? 0
  const notes: Array<[name: string, note: ReactNode]> = [
    ['unpriced', unpriced > 0 && t('studio.use.note.unpriced', { count: unpriced, number: formatNumber(unpriced) })],
    ['more', missing > 0 && t('studio.use.note.more', { count: missing, number: formatNumber(missing) })],
    ['both', isApart && t('studio.use.note.both')],
    ['people', columns.includes('people') && by !== 'person' && t('studio.use.note.people')],
    ['counted', t('studio.use.note.counted')],
    ['countedLess', tellsLess.some(({ tells }) => tells === 'no' || tells === 'old') && t('studio.use.note.countedLess')],
    ['kept', t('studio.use.note.kept', { number: formatNumber(L.days) })],
    ['seen', !seesAll && t('studio.use.note.seen')],
  ]
  return (
    <ul role="list" className="flex min-w-0 max-w-4xl flex-col gap-0.5 text-label-sm text-secondary" data-use-notes="">
      {notes.map(([name, note]) => note !== false && <li key={name} data-note={name}>{note}</li>)}
    </ul>
  )
}
