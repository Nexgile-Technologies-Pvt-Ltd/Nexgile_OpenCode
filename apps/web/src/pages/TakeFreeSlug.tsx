/** Beside "This URL name is taken": one press takes the free one that the platform found, and the field has the focus again. */
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from './page-parts'

export function TakeFreeSlug({ slug, field, disabled, onTake }: { slug: string | undefined; field: RefObject<HTMLInputElement | null>; disabled: boolean; onTake(slug: string): void }) {
  const { t } = useTranslation()
  if (!slug) return null
  return (
    <SecondaryButton
      className="min-h-9 max-w-full self-start [overflow-wrap:anywhere] max-sm:min-h-11" disabled={disabled} data-take-free-slug={slug}
      onClick={() => {
        onTake(slug)
        field.current?.focus()
      }}
    >
      {t('web.orgs.create.slugTake', { slug })}
    </SecondaryButton>
  )
}
