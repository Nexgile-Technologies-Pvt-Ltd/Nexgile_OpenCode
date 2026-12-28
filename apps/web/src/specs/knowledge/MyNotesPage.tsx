/** KNW-3: **My notes**: what somebody keeps for themselves in a project, which nobody else sees until they publish it (docs/specs/private-area.md). */
import { useTranslation } from 'react-i18next'
import { FilePlus2, FileUp, FolderPlus, Lock, Undo2 } from 'lucide-react'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar, type PageBarGroup } from '../components/PageBar'
import { SkeletonRows } from '../components/parts'
import { InFrame } from '../editor/DocumentFrame'
import { knowledgeMineDeletedPath, knowledgePath } from '../paths'
import type { ActionsOf } from './item-rows'
import { LevelList, type KnowledgeAdds, type KnowledgeWhere } from './KnowledgeMiddle'
import type { TreeLevel } from './tree-model'

export function MyNotesPage({ where, mayHave, canPublish, isMade, level, onMore, adds, actionsOf }: {
  where: KnowledgeWhere
  /** False: who sees a part of the project only, and a guest, can keep nothing here. */
  mayHave: boolean
  /** The person may add to the files of everybody. */
  canPublish: boolean
  /** Something was kept here before; otherwise there is nothing to ask for. */
  isMade: boolean
  level: TreeLevel | undefined
  onMore(): void
  adds: KnowledgeAdds
  actionsOf: ActionsOf
}) {
  const { t } = useTranslation()
  const { orgSlug, projectKey, headingRef } = where
  const title = t('specs.knowledge.mine.title')
  const menu: PageBarGroup[] = [
    { id: 'add', entries: mayHave ? [{ id: 'files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, onSelect: adds.onAddFiles }, { id: 'folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, onSelect: adds.onNewFolder }] : [] },
    { id: 'more', entries: [isMade && { id: 'deleted', label: t('specs.knowledge.pages.deleted.title'), icon: Undo2, href: knowledgeMineDeletedPath(orgSlug, projectKey) }] },
  ]
  const isEmpty = !isMade || (level?.state === 'ready' && level.items.length === 0)
  const sentence = t(canPublish || !mayHave ? 'specs.knowledge.mine.intro' : 'specs.knowledge.mine.introReader')
  return (
    <>
      <InFrame part="bar">
        <PageBar headingRef={headingRef} title={title} state={{ label: t('specs.knowledge.mine.onlyYou'), tone: 'accent', icon: Lock }} actions={[mayHave && !isEmpty && { id: 'page', label: t('specs.knowledge.tree.add.page'), icon: FilePlus2, onSelect: adds.onNewPage }]} menu={menu} />
      </InFrame>
      <div className="flex min-w-0 flex-col gap-3 font-sans text-foreground" data-knowledge-mine={isEmpty ? 'empty' : 'some'}>
        {!mayHave ? <EmptyWays icon={Lock} heading={title} sentence={t('specs.knowledge.mine.cannot')} main={{ label: t('specs.knowledge.page.gone.back'), href: knowledgePath(orgSlug, projectKey) }} />
          : isEmpty ? <EmptyWays icon={Lock} heading={t('specs.knowledge.mine.empty')} sentence={sentence} main={{ label: t('specs.knowledge.tree.add.page'), onPress: adds.onNewPage }} others={[{ label: t('specs.knowledge.tree.add.files'), onPress: adds.onAddFiles }]} />
          : (
            <>
              <p className="text-label-sm text-foreground/70">{sentence}</p>
              {level ? <LevelList where={where} level={level} name={title} onMore={onMore} actionsOf={actionsOf} /> : <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
            </>
          )}
      </div>
    </>
  )
}
