/** KNW-2: at the end of a page the pages below it, as a short list. */
import { useTranslation } from 'react-i18next'
import { FilePlus2 } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { RowList } from '../components/RowList'
import { HiddenPages, useItemRow, type ActionsOf } from './item-rows'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import type { TreeLevel } from './tree-model'

export interface PagesBelowProps {
  where: Pick<KnowledgeWhere, 'orgSlug' | 'projectKey'>
  /** Only the person sees them (KNW-3). */
  isPrivate: boolean
  /** Undefined: nothing is below it, or that is not read yet. */
  level: TreeLevel | undefined
  onMore(): void
  /** Null where no page can be made. */
  onNewPage: (() => void) | null
  actionsOf: ActionsOf
}

export function PagesBelow({ where, isPrivate, level, onMore, onNewPage, actionsOf }: PagesBelowProps) {
  const { t } = useTranslation()
  const rowOf = useItemRow(where, actionsOf, isPrivate)
  if (!level || (level.items.length === 0 && level.hidden === 0 && level.state !== 'failed')) return null
  return (
    <section aria-labelledby="pages-below" className="mt-6 flex min-w-0 flex-col gap-2 border-t border-border pt-4 font-sans text-foreground" data-knowledge-pages-below={level.items.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="pages-below" className="text-label font-semibold">{t('specs.knowledge.pages.below')}</h2>
        {onNewPage && level.noPages === null && <SecondaryButton className="gap-1.5" onClick={onNewPage} data-knowledge-new-below=""><FilePlus2 aria-hidden="true" className="size-4" />{t('specs.knowledge.tree.add.page')}</SecondaryButton>}
      </div>
      {level.items.length > 0 && <RowList items={level.items} rowOf={rowOf} labelledBy="pages-below" />}
      <HiddenPages count={level.hidden} />
      {level.state === 'failed' && <SpecsProblemNotice problem={{ key: 'specs.knowledge.tree.failed' }} onRetry={onMore} />}
      {level.state !== 'failed' && level.nextCursor !== null && <SecondaryButton className="self-start" onClick={onMore} disabled={level.state === 'more'}>{t(level.state === 'more' ? 'specs.knowledge.loading' : 'specs.knowledge.tree.more')}</SecondaryButton>}
    </section>
  )
}
