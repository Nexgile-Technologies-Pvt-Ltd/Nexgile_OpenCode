/**
 * OLD-4: **Where code and handbook differ**: a bar for each kind with how many differences of it wait for a decision, the longest first.
 * A press shows them. Below: what is with an expert and what is decided, and how many rules the handbook has too.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSpecDifferenceKind, OldSpecDifferenceState, OldSpecKindCounts } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { barsOf, countsOf, KIND_KEYS } from './differences-model'

export type DifferencesHref = (kind: OldSpecDifferenceKind | null, state: OldSpecDifferenceState) => string

export function KindBars({ kinds, same, kind = null, hrefOf, children }: { kinds: OldSpecKindCounts | readonly never[]; /** Rules that the handbook has too. */ same: number; /** The one whose list is shown. */ kind?: OldSpecDifferenceKind | null; hrefOf: DifferencesHref; children?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const all = countsOf(kinds, null)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-old-kinds={`${all.open}/${all.asked}/${all.decided}`}>
      <h3 id={id} className="text-label-lg font-semibold">{t('specs.oldSpecs.difference.title')}</h3>
      {all.open + all.asked + all.decided === 0 ? (
        <p className="text-label-sm text-foreground/70" data-old-kinds-none="">{t('specs.oldSpecs.differs.none')}</p>
      ) : (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {barsOf(kinds).map((bar) => (
            <li key={bar.kind} className="min-w-0">
              <ShellLink
                href={hrefOf(bar.kind, 'open')}
                aria-current={bar.kind === kind ? 'true' : undefined}
                className={`flex min-h-11 min-w-0 flex-col justify-center gap-1.5 rounded-md px-2 py-1.5 no-underline hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${bar.kind === kind ? 'bg-info-tint' : ''}`}
                data-old-kind={bar.kind}
                data-old-kind-open={bar.open}
              >
                <span className="flex min-w-0 items-baseline justify-between gap-3 text-label-sm">
                  <span className="min-w-0 wrap-anywhere">{t(KIND_KEYS[bar.kind])}</span>{' '}
                  <span className="shrink-0 font-semibold tabular-nums">{formatNumber(bar.open, { locale })}</span>
                </span>
                <span aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                  <span className="block h-full rounded-full bg-info-solid forced-colors:bg-[CanvasText]" style={{ width: `${bar.part * 100}%` }} />
                </span>
              </ShellLink>
            </li>
          ))}
        </ul>
      )}
      <div className="flex min-w-0 flex-col gap-1 px-2 text-label-sm text-foreground/80 empty:hidden">
        {all.asked > 0 && <p><ShellLink href={hrefOf(null, 'asked')} className={SPECS_LINK} data-old-kinds-asked={all.asked}>{t('specs.oldSpecs.difference.asked', n(all.asked))}</ShellLink></p>}
        {all.decided > 0 && <p><ShellLink href={hrefOf(null, 'decided')} className={SPECS_LINK} data-old-kinds-decided={all.decided}>{t('specs.oldSpecs.difference.decided', n(all.decided))}</ShellLink></p>}
        {same > 0 && <p data-old-kinds-same={same}>{t('specs.oldSpecs.difference.same', n(same))}</p>}
        {children}
      </div>
    </section>
  )
}
