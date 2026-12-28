/** KNW-1: how what stands in a folder, or below a page, shows in a list of the middle. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { KnowledgeTreeItem } from '@nexgile/platform-client'
import type { RowWords } from '../components/ListRow'
import { knowledgeFilePath, knowledgeFolderPath, privateFolderPath } from '../paths'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { kindIcon, NEEDS } from './tree-look'

export type ActionsOf = (item: KnowledgeTreeItem) => RowWords['actions']

/** `isPrivate`: the folders among them are ones that only the person sees (KNW-3). */
export function useItemRow({ orgSlug, projectKey }: Pick<KnowledgeWhere, 'orgSlug' | 'projectKey'>, actionsOf: ActionsOf, isPrivate = false): (item: KnowledgeTreeItem) => RowWords {
  const { t } = useTranslation()
  return useCallback(
    (item) => {
      const Icon = kindIcon(item)
      const second = item.needs ? t(NEEDS[item.needs].words)
        : item.status === 'uploading' || item.status === 'processing' ? t('specs.knowledge.tree.beingRead')
        : item.kind === 'folder' || item.below > 0 ? t(item.kind === 'folder' ? 'specs.knowledge.folder.holds' : 'specs.knowledge.pages.holds', { count: item.below })
        : null
      return {
        id: item.fileId ?? item.folderId!,
        name: item.name,
        symbol: <Icon aria-hidden="true" className="size-4" />,
        second,
        href: item.fileId ? knowledgeFilePath(orgSlug, projectKey, item.fileId) : (isPrivate ? privateFolderPath : knowledgeFolderPath)(orgSlug, projectKey, item.folderId!),
        actions: actionsOf(item) ?? [],
      }
    },
    [t, orgSlug, projectKey, isPrivate, actionsOf],
  )
}

/** "1 page you cannot open": it is told that there is one, and nothing else about it. */
export function HiddenPages({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <p className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-label-sm text-foreground/70" data-knowledge-hidden={count}>
      <Lock aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.knowledge.tree.hidden', { count })}
    </p>
  )
}
