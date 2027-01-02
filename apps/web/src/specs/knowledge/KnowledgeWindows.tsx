/** KNW-1: which window of the Knowledge page is open, and what each one sends. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeDeletion, KnowledgeFile, KnowledgeFolder, KnowledgeTreeItem, KnowledgeTreeRef, PrivatePublished } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { codeOf } from '../../shell/errors'
import { knowledgeFilePath, knowledgeFolderPath, privateFolderPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { DeleteForGoodDialog, FileNameDialog, KnowledgeFolderDialog, PageDialog } from './KnowledgeDialogs'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { DeleteTogetherDialog, MoveKnowledgeDialog, OpenToAllDialog } from './PageWindows'
import { wouldOpen } from './pages-model'
import { PublishDialog } from './private/PublishDialog'
import { moveInto, openedToAll, refOf, type NewPlace } from './tree-model'
import type { KnowledgeTreeStore } from './tree-store'

export type KnowledgeWindow =
  | { is: 'newFolder'; into: NewPlace }
  /** `path`: the names of what it goes below, from the top. `onMade`: takes the page in the place of opening it. */
  | { is: 'newPage'; isPrivate: boolean; under: KnowledgeTreeRef | null; path: readonly string[]; onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void }
  | { is: 'renameFolder'; folder: { id: string; name: string } }
  | { is: 'renameFile'; file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'> }
  | { is: 'move'; item: KnowledgeTreeItem; from: NewPlace }
  /** KNW-3. `hasBelow`: there are pages below it, which stay. */
  | { is: 'publish'; file: KnowledgeFile; hasBelow: boolean }
  | { is: 'delete'; item: KnowledgeTreeItem; from: NewPlace; onErase?: (() => void) | undefined }
  /** What a source brought. */
  | { is: 'deleteCopy'; file: { id: string; name: string }; onErase?: (() => void) | undefined }
  | { is: 'purge'; deletion: KnowledgeDeletion; isPrivate: boolean }
  /** `go`: moves it, or brings it back, to where others may open it. */
  | { is: 'openToAll'; name: string; isBack: boolean; go(): Promise<void> }

export interface KnowledgeWindowsProps {
  window: KnowledgeWindow
  where: KnowledgeWhere
  folders: readonly KnowledgeFolder[]
  /** KNW-3: the folders that only the person sees. */
  ownFolders: readonly KnowledgeFolder[]
  store: KnowledgeTreeStore
  onSay(words: string): void
  /** A file is this now. */
  onFile(file: KnowledgeFile): void
  /** The files and folders are others now. */
  onChanged(): void
  /** A folder or a page was made; it is at `path`, which is opened, or `take` is done in the place of that. */
  onMade(path: string, take?: () => void): void
  onCopyGone(file: { id: string; name: string }): void
  onDeleted(item: KnowledgeTreeItem, from: NewPlace, deletion: KnowledgeDeletion): void
  onPublished(file: KnowledgeFile, published: PrivatePublished): Promise<void>
  /** Another window in the place of this one. */
  onNext(window: KnowledgeWindow): void
  onClose(): void
}

const PAGES_FOUND = 50

export function KnowledgeWindows({ window: open, where, folders: shared, ownFolders, store, onSay, onFile, onChanged, onMade, onCopyGone, onDeleted, onPublished, onNext, onClose }: KnowledgeWindowsProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, projectId, projectKey } = where
  const isPrivate = 'into' in open ? open.into.isPrivate : 'from' in open ? open.from.isPrivate : 'isPrivate' in open && open.isPrivate
  const folders = isPrivate ? ownFolders : shared
  /** The project, or the person's own area in it, which begins with the first thing that is kept there. */
  const placeId = useCallback(async () => (isPrivate ? store.openArea() : projectId), [isPrivate, store, projectId])
  const placeParams = async () => ({ orgId, placeId: await placeId() })
  const findPages = useCallback(async (query: string) => client.call('specs.knowledge.project.list', { params: { orgId, projectId: await placeId() }, query: { query, kind: 'note', limit: PAGES_FOUND } }), [client, orgId, placeId])
  /** Makes something in a folder or below a page, which somebody else may have deleted while its name was typed. */
  const makeIn = async (into: string | undefined, make: () => Promise<void>): Promise<SpecsProblem | void> => {
    try {
      await make()
    } catch (error) {
      if (into === undefined || codeOf(error) !== 'not_found') throw error
      onChanged()
      return { key: 'specs.knowledge.tree.placeGone', values: { name: into } }
    }
  }
  switch (open.is) {
    case 'newFolder':
      return (
        <KnowledgeFolderDialog
          folders={folders}
          parentId={open.into.folderId}
          isPrivate={isPrivate}
          onClose={onClose}
          save={(name, into) =>
            makeIn(into, async () => {
              const { folder } = await client.call('specs.knowledge.project.folders.create', { params: { orgId, projectId: await placeId() }, body: { name, parentId: open.into.folderId } })
              onSay(t('specs.knowledge.folders.announce.created', { name: folder.name }))
              // its page would say that there is no such folder until the tree knows it
              await store.refresh()
              // what goes in it is added on its page
              onMade((isPrivate ? privateFolderPath : knowledgeFolderPath)(orgSlug, projectKey, folder.id))
            })
          }
        />
      )
    case 'newPage':
      return (
        <PageDialog
          path={open.path}
          isPrivate={isPrivate}
          onClose={onClose}
          save={(name) =>
            makeIn(open.path.at(-1), async () => {
              const { file } = await client.call('specs.knowledge.tree.createPage', { params: await placeParams(), body: { name, markdown: `# ${name}\n`, under: open.under } })
              onSay(t('specs.knowledge.announce.noteSaved', { name: file.name }))
              onChanged()
              const { onMade: take } = open
              onMade(knowledgeFilePath(orgSlug, projectKey, file.id), take && (() => take(file)))
            })
          }
        />
      )
    case 'renameFolder':
      return (
        <KnowledgeFolderDialog
          folders={folders}
          folder={open.folder}
          parentId={null}
          onClose={onClose}
          save={async (name, _in, was) => {
            if (name === was.name) return
            const { folder } = await client.call('specs.knowledge.folders.update', { params: { orgId, folderId: open.folder.id }, body: { name, was } })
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
          save={async (name, was) => {
            const { file } = await client.call('specs.knowledge.update', { params: { orgId, fileId: open.file.id }, body: { name, was } })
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
          from={open.from.folderId}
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
    case 'publish':
      return <PublishDialog client={client} orgId={orgId} projectId={projectId} file={open.file} hasBelow={open.hasBelow} folders={shared} onPublished={(published) => onPublished(open.file, published)} onChanged={onChanged} onClose={onClose} />
    case 'delete': {
      const { item, from } = open
      return (
        <DeleteTogetherDialog
          item={item}
          look={async () => client.call('specs.knowledge.tree.inside', { params: await placeParams(), query: refOf(item) })}
          onErase={open.onErase}
          onClose={onClose}
          remove={async (counts) => {
            const now = await unlessGone(client.call('specs.knowledge.tree.delete', { params: await placeParams(), body: { item: refOf(item), counts } }))
            if (now) onDeleted(item, from, now.deletion)
            else onChanged()
          }}
        />
      )
    }
    case 'deleteCopy':
      return (
        <DeleteForGoodDialog
          title={t('specs.knowledge.deleteConfirm', { name: open.file.name })}
          text={t('specs.knowledge.deleteNote')}
          onErase={open.onErase}
          onClose={onClose}
          remove={async () => {
            await unlessGone(client.call('specs.knowledge.delete', { params: { orgId, fileId: open.file.id } }))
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
            await unlessGone(client.call('specs.knowledge.tree.purge', { params: { ...(await placeParams()), deletionId: open.deletion.id } }))
            onSay(t('specs.knowledge.pages.purged', { name: open.deletion.name }))
            onChanged()
          }}
        />
      )
    case 'openToAll':
      return <OpenToAllDialog name={open.name} isBack={open.isBack} go={open.go} onClose={onClose} />
  }
}
