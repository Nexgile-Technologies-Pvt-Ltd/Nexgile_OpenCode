/** In a list, a table or on a card: a requirement of the item says something else than when the work on it began (docs/specs/work-items.md). */
import { useTranslation } from 'react-i18next'

export function RewordedMark({ criteria, className }: { criteria: readonly string[]; className: string }) {
  const { t } = useTranslation()
  return (
    <span className={className} title={t('specs.views.list.rewordedTitle', { count: criteria.length, ids: criteria.join(', ') })} data-attention="reworded">
      {t('specs.views.list.reworded', { count: criteria.length })}
    </span>
  )
}
