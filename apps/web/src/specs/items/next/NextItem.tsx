/**
 * CWK-8: the next item in one short place, such as the heading of a phase: **Build the next one** for who may start it, "Next: SHOP-3"
 * for everybody else, and what holds the others up when none can start. Nothing, when nothing is left.
 */
import { useTranslation } from 'react-i18next'
import { Play } from 'lucide-react'
import type { WorkItemNext } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { ItemLink } from '../ItemLink'
import { heldWords, wayMore, whyWords } from './next-words'

export interface NextItemProps {
  orgSlug: string
  projectKey: string
  next: WorkItemNext
  canBuild: boolean
  isAsking: boolean
  onBuild(): void
  /** What a list with one Tab stop puts on the control. */
  stop?: { tabIndex: number }
}

/** Whether there is anything to show, for who counts the places of a line. */
export const saysNext = (next: WorkItemNext | null): next is WorkItemNext => next !== null && (next.item !== null || next.way !== null)

export function NextItem({ orgSlug, projectKey, next, canBuild, isAsking, onBuild, stop }: NextItemProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { item, way } = next
  if (item) {
    const hint = t('specs.next.hint', { key: item.key, title: item.title, why: whyWords(item, t, locale) })
    if (!canBuild) return <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={item.key} title={hint} className="next-is" data-next-item={item.key} {...stop}>{t('specs.next.is', { key: item.key })}</ItemLink>
    return (
      <SecondaryButton
        className="next-build h-7 !px-2.5 text-label-sm pointer-coarse:h-10"
        title={hint}
        aria-label={t('specs.next.buildLabel', { key: item.key, title: item.title })}
        aria-disabled={isAsking}
        aria-busy={isAsking || undefined}
        onClick={() => { if (!isAsking) onBuild() }}
        data-next-item={item.key}
        {...stop}
      >
        <Play aria-hidden="true" className="size-3.5 shrink-0" />
        {t('specs.next.build')}
      </SecondaryButton>
    )
  }
  if (!way) return null
  return (
    <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={way.key} title={wayMore(way, t)} className="next-is" data-next-way={way.heldBy} {...stop}>
      {t('specs.next.noneBecause', { why: heldWords(way, t, locale) })}
    </ItemLink>
  )
}
