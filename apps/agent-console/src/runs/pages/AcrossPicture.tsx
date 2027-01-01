/** The same as the table of the sources, as a small picture: which source was asked first, which one only for what belongs to it, and where their rows were put together. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { type PartOfAnswer, stagesOf, type TryOfAnswer } from '../across.ts'
import { tagOf } from '../lengths.ts'

/** More of them side by side are no picture any more, and the table has all of them. */
const MOST = 8
const BOX = 'min-w-0 max-w-full rounded-lg border bg-paper px-3 py-1.5 text-label @[36rem]/flow:max-w-48'
const LINE = 'stroke-current text-secondary forced-colors:text-[CanvasText]'

/** From the left to the right, and on a narrow page from the top to the bottom. */
const Arrow = ({ keys }: { keys: string | null }) => (
  <div className="flex shrink-0 flex-row items-center gap-2 text-label-sm text-secondary @[36rem]/flow:flex-col @[36rem]/flow:gap-0.5" data-arrow="">
    {keys !== null && <span className="order-2 tabular-nums @[36rem]/flow:order-none">{keys}</span>}
    <svg aria-hidden="true" width="14" height="20" viewBox="0 0 14 20" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`ms-4 @[36rem]/flow:hidden ${LINE}`}><path d="M7 2v15M3 13l4 4 4-4" /></svg>
    <svg aria-hidden="true" width="36" height="12" viewBox="0 0 36 12" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`hidden rtl:-scale-x-100 @[36rem]/flow:block ${LINE}`}><path d="M1 6h33M30 2l4 4-4 4" /></svg>
  </div>
)

export function AcrossPicture({ of: { parts, rows, end }, titleOf }: { of: TryOfAnswer; /** The name of a connection. */ titleOf(part: PartOfAnswer): string }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(tagOf(language))
  const stages = stagesOf(parts)
  const gave = (one: PartOfAnswer): string => (one.times === 0 ? t('runs.across.picture.notAsked') : one.rows === null ? t('runs.across.picture.asked') : t('runs.across.picture.rows', { count: one.rows, number: number.format(one.rows) }))
  return (
    <div role="img" aria-label={t('runs.across.picture')} className="@container/flow min-w-0 rounded-lg bg-fill-selected/40 p-3" data-across-picture="">
      <div className="flex min-w-0 flex-col items-stretch gap-1.5 @[36rem]/flow:flex-row @[36rem]/flow:items-center @[36rem]/flow:gap-3">
        {stages.map((stage, at) => {
          const keys = stage.reduce((all, one) => all + (one.keys?.count ?? 0), 0)
          return (
            <div key={at} className="contents">
              {at > 0 && <Arrow keys={keys === 0 ? null : t('runs.across.picture.keys', { count: keys, number: number.format(keys) })} />}
              <div className="flex min-w-0 flex-col gap-1.5">
                {stage.slice(0, MOST).map((one) => (
                  <div key={one.id} className={`${BOX} ${one.times === 0 ? 'border-dashed' : ''}`} data-box={one.id}>
                    <div dir="auto" className="font-medium wrap-anywhere line-clamp-2">{visible(titleOf(one))}</div>
                    <div className="tabular-nums text-secondary">{gave(one)}</div>
                  </div>
                ))}
                {stage.length > MOST && <div className="px-3 text-label text-secondary">{t('runs.across.picture.more', { count: stage.length - MOST })}</div>}
              </div>
            </div>
          )
        })}
        <Arrow keys={null} />
        <div className={`${BOX} border-accent ring-2 ring-accent-tint`} data-box="here">
          <div className="font-medium">{t('figures.how.sources.here')}</div>
          <div className="tabular-nums text-secondary">{rows === null ? t(end === 'going' ? 'runs.across.picture.asked' : 'runs.across.picture.none') : t('runs.across.picture.rows', { count: rows, number: number.format(rows) })}</div>
        </div>
      </div>
    </div>
  )
}
