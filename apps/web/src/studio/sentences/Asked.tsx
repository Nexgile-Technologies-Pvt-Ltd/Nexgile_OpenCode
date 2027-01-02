/** What somebody has asked for, and which of it is in the answer (docs/agents/sources-of-answers.md#what-was-asked), in a step of a try and below an answer of a chat. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { TrySentences } from '@nexgile/agent-spec/studio-link'

/** A word of a later Runtime is none of these, and gets no sign. */
const PILLS: Readonly<Record<string, string>> = { answered: 'bg-success-tint text-success', put_off: 'bg-fill-selected text-secondary', left_out: 'bg-info-tint text-info' }

export function Asked({ asked }: { asked: NonNullable<TrySentences['asked']> }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p id={id} className="text-label-sm text-secondary">{t('studio.sentences.asked.list')}</p>
      <ul aria-labelledby={id} className="flex min-w-0 flex-col divide-y divide-border">
        {asked.map(({ quote, says, is, by }, at) => (
          <li key={at} className="flex min-w-0 flex-col gap-1 py-1.5 text-label-sm" data-asked={is}>
            <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <bdi className="min-w-0 font-medium wrap-anywhere">{written(says || quote)}</bdi>
              {PILLS[is] && <span className={`inline-block rounded-xl px-2 py-0.5 font-medium ${PILLS[is]}`}>{t(`studio.sentences.asked.is.${is}`)}</span>}
            </p>
            {quote !== '' && says !== '' && <blockquote dir="auto" className="border-s-4 border-border ps-3 whitespace-pre-wrap wrap-anywhere text-secondary">{written(quote)}</blockquote>}
            {by.length > 0 && <p dir="auto" className="wrap-anywhere">{t('studio.sentences.asked.answeredBy', { text: written(by.join(' ')) })}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}
