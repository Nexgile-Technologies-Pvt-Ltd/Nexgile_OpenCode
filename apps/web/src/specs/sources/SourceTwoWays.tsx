/**
 * #2547: the values of a quoted passage that can be read in two ways, each with both readings, and a button for each where this person may say which one
 * is meant. Once somebody said it, what it means and who said so; the other one can still be chosen.
 */
import { useTranslation } from 'react-i18next'
import type { RequirementSource } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import type { SourceValueOfTwo } from './means'

/** A button for each thing that a value can mean (without the one that is settled already). */
export function MeansButtons({ value, readings = value.readings, busy, onMeans }: { value: SourceValueOfTwo; readings?: readonly [string, string]; busy: boolean; onMeans(which: 0 | 1): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={t('specs.sources.twoWays.choose', { written: value.written })}>
      {([0, 1] as const).filter((which) => value.values[which] !== value.meant).map((which) => (
        <button
          key={which}
          type="button"
          className="rounded border border-border px-2 py-0.5 text-start text-label-sm hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-disabled={busy || undefined}
          onClick={() => !busy && onMeans(which)}
          data-source-means={value.values[which]}
        >
          {t('specs.sources.twoWays.means', { reading: readings[which] })}
        </button>
      ))}
    </div>
  )
}

export function SourceTwoWays({ twoWays, busy, onMeans }: { twoWays: NonNullable<RequirementSource['twoWays']>; busy: boolean; onMeans: ((value: SourceValueOfTwo, which: 0 | 1) => void) | null }) {
  const { t } = useTranslation()
  const { said } = twoWays
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-source-two-ways={twoWays.values.filter(({ meant }) => meant === undefined).length}>
      {twoWays.values.map((value) => {
        const { written, readings: [first, second], values, meant, like } = value
        return (
          <div key={`${written} ${values[0]}`} className="flex min-w-0 flex-col items-start gap-1">
            <p className="min-w-0 wrap-anywhere">
              {meant === undefined
                ? t('specs.sources.twoWays.both', { written, first, second })
                : t(like === undefined ? 'specs.sources.twoWays.meant' : 'specs.sources.twoWays.meantLike', { written, reading: meant === values[0] ? first : second, like })}
            </p>
            {onMeans && <MeansButtons value={value} busy={busy} onMeans={(which) => onMeans(value, which)} />}
          </div>
        )
      })}
      {said && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-source-means-said="">{t('specs.sources.twoWays.saidBy', { name: said.byName ?? t('specs.comments.deletedUser'), date: formatDate(said.at) })}</p>}
    </div>
  )
}
