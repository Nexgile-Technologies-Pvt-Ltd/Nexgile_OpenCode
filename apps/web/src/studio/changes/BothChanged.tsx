/** One place that two changed at the same time: what stood there before, and what each of the two says. A person decides. */
import { useTranslation } from 'react-i18next'
import type { StudioConflict } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from './parts'

/** What to show of a place, in this order, each with the text over it. */
export type BothSides = ReadonlyArray<readonly [side: 'base' | 'theirs' | 'mine', label: string]>

export function BothChanged({ conflict, sides }: { conflict: StudioConflict; sides: BothSides }) {
  const { t } = useTranslation()
  const text = (value: unknown): string => (value === undefined ? t('studio.git.conflict.nothing') : written(typeof value === 'string' ? value : JSON.stringify(value)))
  return (
    <li className="flex min-w-0 flex-col gap-1" data-conflict={conflict.what}>
      <p dir="ltr" className="font-mono text-label-sm wrap-anywhere">{conflict.path.length > 0 ? conflict.path.join(' › ') : t('studio.git.conflict.wholeFile')}</p>
      {conflict.long
        ? <p className="text-label-sm text-secondary">{t('studio.git.conflict.long')}</p>
        : (
            <dl className={`grid min-w-0 gap-2 ${sides.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {sides.map(([side, label]) => (
                <div key={side} className="flex min-w-0 flex-col gap-0.5" data-side={side}>
                  <dt className="text-label-sm text-secondary">{t(label)}</dt>
                  <dd dir="auto" tabIndex={0} className={`max-h-40 min-w-0 overflow-auto rounded-md border border-border bg-sunken px-2 py-1 text-label-sm whitespace-pre-wrap wrap-anywhere ${conflict[side] === undefined ? 'text-secondary italic' : ''} ${FOCUS}`}>{text(conflict[side])}</dd>
                </div>
              ))}
            </dl>
          )}
    </li>
  )
}
