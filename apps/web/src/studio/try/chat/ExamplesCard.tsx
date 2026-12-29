/** The examples of right answers of a project (DAT-6): what later questions follow, how often, and what waits for an approval. */
import { useTranslation } from 'react-i18next'
import type { StudioExamples } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem, Reading } from '../../changes/parts'
import type { Answer } from '../../changes/use-read'
import { BADGE } from '../../judges/parts'

/** So many show beside a conversation. All of them stand in the business map, where they can be searched. */
export const EXAMPLES_SHOWN = 5

export function ExamplesCard({ examples, hrefOf, allHref }: { examples: Answer<StudioExamples>; hrefOf(entry: { kind: string; id: string }): string; allHref: string }) {
  const { t } = useTranslation()
  const { value, error, again } = examples
  return (
    <section aria-labelledby="chat-examples" className={ASIDE_CARD} data-chat-part="examples">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 id="chat-examples" className="text-label font-semibold">{t('studio.try.examples.title')}</h2>
        {value && value.waiting > 0 && <span className={`${BADGE} bg-info-tint text-info`} data-examples-waiting={value.waiting}>{t('studio.try.examples.waiting', { count: value.waiting, number: formatNumber(value.waiting) })}</span>}
      </div>
      {!value && (error === null ? <Reading text={t('studio.try.examples.reading')} /> : <Problem error={error} onRetry={again} />)}
      {value?.total === 0 && <p className="text-label-sm text-secondary" data-no-examples="">{t('studio.try.examples.none')}</p>}
      {value && value.examples.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {value.examples.slice(0, EXAMPLES_SHOWN).map(({ id, title, state, used, fits }) => (
            <li key={id} className="flex min-w-0 flex-col" data-example={id} data-example-used={used}>
              <ShellLink href={hrefOf({ kind: 'example', id })} dir="auto" className="line-clamp-2 w-fit max-w-full rounded-sm font-semibold outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-accent">{title}</ShellLink>
              <span className="text-label-sm text-secondary">
                {state === 'draft' || state === 'tested' ? t('studio.try.examples.waits') : state !== 'approved' ? t('studio.try.examples.outdated') : !fits ? t('studio.try.examples.doesNotFit') : used === 0 ? t('studio.try.examples.notUsed') : t('studio.try.examples.used', { count: used, number: formatNumber(used) })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {value && value.total > EXAMPLES_SHOWN && <ShellLink href={allHref} className={`${LINK} w-fit`} data-all-examples="">{t('studio.try.examples.all', { count: value.total, number: formatNumber(value.total) })}</ShellLink>}
    </section>
  )
}

/** One card beside the conversation. */
export const ASIDE_CARD = 'flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3'
