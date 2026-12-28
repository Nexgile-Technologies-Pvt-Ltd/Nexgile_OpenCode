/** KNW-1: which window of the Knowledge page is open, and what each one sends. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeDeletion, KnowledgeFile, KnowledgeFolder, KnowledgeTreeItem, KnowledgeTreeRef } from '@nexgile/platform-client'
import { knowledgeFilePath, knowledgeFolderPath } from '../paths'
import { DeleteForGoodDialog, FileNameDialog, KnowledgeFolderDialog, PageDialog } from './KnowledgeDialogs'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { DeleteTogetherDialog, MoveKnowledgeDialog, OpenToAllDialog } from './PageWindows'
import { wouldOpen } from './pages-model'
import { moveInto, openedToAll, refOf } from './tree-model'
import type { KnowledgeTreeStore } from './tree-store'

export type KnowledgeWindow =
  | { is: 'newFolder'; parentId: string | null }
  /** `path`: the names of what it goes below, from the top. `onMade`: takes the page in the place of opening it. */
  | { is: 'newPage'; under: KnowledgeTreeRef | null; path: readonly string[]; onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void }
  | { is: 'renameFolder'; folder: { id: string; name: string } }
  | { is: 'renameFile'; file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'> }
  | { is: 'move'; item: KnowledgeTreeItem; from: string | null }
  | { is: 'delete'; item: KnowledgeTreeItem; from: string | null; onErase?: (() => void) | undefined }
  /** What a source brought. */
  | { is: 'deleteCopy'; file: { id: string; name: string }; onErase?: (() => void) | undefined }
  | { is: 'purge'; deletion: KnowledgeDeletion }
  /** `go`: moves it, or brings it back, to where others may open it. */
  | { is: 'openToAll'; name: string; isBack: boolean; go(): Promise<void> }

export interface KnowledgeWindowsProps {
  window: KnowledgeWindow
  where: KnowledgeWhere
  folders: readonly KnowledgeFolder[]
  store: KnowledgeTreeStore
  onSay(words: string): void
  /** A file is this now. */
  onFile(file: KnowledgeFile): void
  /** The files and folders are others now. */
  onChanged(): void
  /** A folder or a page was made; it is at `path`, which is opened, or `take` is done in the place of that. */
  onMade(path: string, take?: () => void): void
  onCopyGone(file: { id: string; name: string }): void
  onDeleted(item: KnowledgeTreeItem, from: string | null, deletion: KnowledgeDeletion): void
  /** Another window in the place of this one. */
  onNext(window: KnowledgeWindow): void
  onClose(): void
}

const PAGES_FOUND = 50

export function KnowledgeWindows({ window: open, where, folders, store, onSay, onFile, onChanged, onMade, onCopyGone, onDeleted, onNext, onClose }: KnowledgeWindowsProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, projectId, projectKey } = where
  const params = { orgId, projectId }
  const place = { orgId, placeId: projectId }
  const findPages = useCallback(async (query: string) => (await client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: { query, kind: 'note', limit: PAGES_FOUND } })).items, [client, orgId, projectId])
  switch (open.is) {
    case 'newFolder':
      return (
        <KnowledgeFolderDialog
          folders={folders}
          parentId={open.parentId}
          onClose={onClose}
          save={async (name) => {
            const { folder } = await client.call('specs.knowledge.project.folders.create', { params, body: { name, parentId: open.parentId } })
            onSay(t('specs.knowledge.folders.announce.created', { name: folder.name }))
            onChanged()
            // what goes in it is added on its page
            onMade(knowledgeFolderPath(orgSlug, projectKey, folder.id))
          }}
        />
      )
    case 'newPage':
      return (
        <PageDialog
          path={open.path}
          onClose={onClose}
          save={async (name) => {
            const { file } = await client.call('specs.knowledge.tree.createPage', { params: place, body: { name, markdown: `# ${name}\n`, under: open.under } })
            onSay(t('specs.knowledge.announce.noteSaved', { name: file.name }))
            onChanged()
            const { onMade: take } = open
            onMade(knowledgeFilePath(orgSlug, projectKey, file.id), take && (() => take(file)))
          }}
        />
      )
    case 'renameFolder':
      return (
        <KnowledgeFolderDialog
          folders={folders}
          folder={open.folder}
          parentId={null}
          onClose={onClose}
          save={async (name) => {
            if (name === open.folder.name) return
            const { folder } = await client.call('specs.knowledge.folders.update', { params: { orgId, folderId: open.folder.id }, body: { name } })
            onSay(t('specs.knowledge.folders.announce.renamed', { name: folder.name }))
            onChanged()
          }}
        />
      )
    case 'renameFile':
      return (
        <FileNameDialog
          file={open.file}
          onClose={onClose}
          save={async (name) => {
            const { file } = await client.call('specs.knowledge.update', { params: { orgId, fileId: open.file.id }, body: { name } })
            onSay(t('specs.knowledge.announce.renamed', { before: open.file.name, name: file.name }))
            onFile(file)
          }}
        />
      )
    case 'move':
      return (
        <MoveKnowledgeDialog
          folders={folders}
          item={open.item}
          from={open.from}
          findPages={findPages}
          onClose={onClose}
          move={async (under) => {
            const move = async (openToAll: boolean) => {
              const plan = moveInto(open.item, open.from, under)
              const answer = await store.move(openToAll ? openedToAll(plan) : plan)
              if ('refused' in answer) throw answer.refused
              const folder = folders.find((f) => f.id === answer.folderId)?.name
              onSay(t(folder === undefined ? (under === null ? 'specs.knowledge.tree.moved.top' : 'specs.knowledge.pages.move.done') : 'specs.knowledge.tree.moved.into', { name: open.item.name, folder }))
              onChanged()
            }
            await move(false).catch((error: unknown) => {
              if (wouldOpen(error)) onNext({ is: 'openToAll', name: open.item.name, isBack: false, go: () => move(true) })
              throw error
            })
          }}
        />
      )
    case 'delete': {
      const { item, from } = open
      return (
        <DeleteTogetherDialog
          item={item}
          look={() => client.call('specs.knowledge.tree.inside', { params: place, query: refOf(item) })}
          onErase={open.onErase}
          onClose={onClose}
          remove={async (counts) => onDeleted(item, from, (await client.call('specs.knowledge.tree.delete', { params: place, body: { item: refOf(item), counts } })).deletion)}
        />
      )
    }
    case 'deleteCopy':
      return (
        <DeleteForGoodDialog
          title={t('specs.knowledge.deleteConfirm', { name: open.file.name })}
          onErase={open.onErase}
          onClose={onClose}
          remove={async () => {
            await client.call('specs.knowledge.delete', { params: { orgId, fileId: open.file.id } })
            onSay(t('specs.knowledge.announce.deleted', { name: open.file.name }))
            onCopyGone(open.file)
          }}
        />
      )
    case 'purge':
      return (
        <DeleteForGoodDialog
          title={t('specs.knowledge.pages.purgeConfirm', { name: open.deletion.name })}
          text={t('specs.knowledge.pages.purgeText')}
          onClose={onClose}
          remove={async () => {
            await client.call('specs.knowledge.tree.purge', { params: { ...place, deletionId: open.deletion.id } })
            onSay(t('specs.knowledge.pages.purged', { name: open.deletion.name }))
            onChanged()
          }}
        />
      )
    case 'openToAll':
      return <OpenToAllDialog name={open.name} isBack={open.isBack} go={open.go} onClose={onClose} />
  }
}
