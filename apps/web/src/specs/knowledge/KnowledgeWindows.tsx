/** KNW-1: which window of the Knowledge page is open, and what each one sends. */
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeDeletion, KnowledgeFile, KnowledgeFolder, KnowledgeTreeItem, KnowledgeTreeRef, PrivatePublished } from '@nexgile/platform-client'
import { knowledgeFilePath, knowledgeFolderPath } from '../paths'
import { DeleteForGoodDialog, FileNameDialog, KnowledgeFolderDialog, PageDialog } from './KnowledgeDialogs'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { DeleteTogetherDialog, MoveKnowledgeDialog, OpenToAllDialog } from './PageWindows'
import { wouldOpen } from './pages-model'
import { PublishDialog } from './PublishDialog'
import { moveInto, openedToAll, OURS, refOf, type KeptBy, type Spot } from './tree-model'
import type { JoinedTree } from './tree-store'

export type KnowledgeWindow =
  /** `path`: the names of what it goes below, from the top. */
  | { is: 'newFolder'; of: KeptBy; parentId: string | null; path: readonly string[] }
  /** `onMade`: takes the page in the place of opening it. */
  | { is: 'newPage'; of: KeptBy; under: KnowledgeTreeRef | null; path: readonly string[]; onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void }
  | { is: 'renameFolder'; folder: { id: string; name: string } }
  | { is: 'renameFile'; file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'> }
  | { is: 'move'; item: KnowledgeTreeItem; from: Spot }
  | { is: 'delete'; item: KnowledgeTreeItem; from: Spot; onErase?: (() => void) | undefined }
  /** What a source brought. */
  | { is: 'deleteCopy'; file: { id: string; name: string }; onErase?: (() => void) | undefined }
  | { is: 'purge'; of: KeptBy; deletion: KnowledgeDeletion }
  /** `go`: moves it, or brings it back, to where others may open it. */
  | { is: 'openToAll'; name: string; isBack: boolean; go(): Promise<void> }
  /** KNW-3. `hasBelow`: something is below the page, which stays. */
  | { is: 'publish'; file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'>; hasBelow: boolean }

export interface KnowledgeWindowsProps {
  window: KnowledgeWindow
  where: KnowledgeWhere
  /** The folders of what everybody has, or of what the person keeps for themselves. */
  foldersOf(of: KeptBy): readonly KnowledgeFolder[]
  /** The id that a place has for the server; the person's own one is made with the first thing in it. */
  placeOf(of: KeptBy): Promise<string>
  store: JoinedTree
  /** The person may put a page among the requirements. */
  canRequire: boolean
  onSay(words: string): void
  /** A file is this now. */
  onFile(file: KnowledgeFile): void
  /** The files and folders are others now. */
  onChanged(): void
  /** A folder or a page was made; it is at `path`, which is opened, or `take` is done in the place of that. */
  onMade(path: string, take?: () => void): void
  /** It is everybody's now: a file with the id it had, or a requirement. */
  onPublished(answer: PrivatePublished, name: string): void
  onCopyGone(file: { id: string; name: string }): void
  onDeleted(item: KnowledgeTreeItem, from: Spot, deletion: KnowledgeDeletion): void
  /** Another window in the place of this one. */
  onNext(window: KnowledgeWindow): void
  onClose(): void
}

const PAGES_FOUND = 50

export function KnowledgeWindows({ window: open, where, foldersOf, placeOf, store, canRequire, onSay, onFile, onChanged, onMade, onPublished, onCopyGone, onDeleted, onNext, onClose }: KnowledgeWindowsProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, projectId, projectKey } = where
  const movedIn = open.is === 'move' ? open.from.of : null
  const askPlace = useRef(placeOf)
  askPlace.current = placeOf
  const findPages = useCallback(
    async (query: string) => (movedIn === null ? [] : (await client.call('specs.knowledge.project.list', { params: { orgId, projectId: await askPlace.current(movedIn) }, query: { query, kind: 'note', limit: PAGES_FOUND } })).items),
    [client, orgId, movedIn],
  )
  const findRequirements = useCallback(() => client.call('specs.features.tree', { params: { orgId, projectId } }), [client, orgId, projectId])
  switch (open.is) {
    case 'newFolder':
      return (
        <KnowledgeFolderDialog
          path={open.path}
          onClose={onClose}
          save={async (name) => {
            const { folder } = await client.call('specs.knowledge.project.folders.create', { params: { orgId, projectId: await placeOf(open.of) }, body: { name, parentId: open.parentId } })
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
            const { file } = await client.call('specs.knowledge.tree.createPage', { params: { orgId, placeId: await placeOf(open.of) }, body: { name, markdown: `# ${name}\n`, under: open.under } })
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
          folder={open.folder}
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
          folders={foldersOf(open.from.of)}
          item={open.item}
          from={open.from.folderId}
          findPages={findPages}
          onClose={onClose}
          move={async (under) => {
            const move = async (openToAll: boolean) => {
              const plan = moveInto(open.item, open.from, under)
              const answer = await store.move(openToAll ? openedToAll(plan) : plan)
              if ('refused' in answer) throw answer.refused
              const folder = foldersOf(open.from.of).find((f) => f.id === answer.folderId)?.name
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
          look={async () => client.call('specs.knowledge.tree.inside', { params: { orgId, placeId: await placeOf(from.of) }, query: refOf(item) })}
          onErase={open.onErase}
          onClose={onClose}
          remove={async (counts) => onDeleted(item, from, (await client.call('specs.knowledge.tree.delete', { params: { orgId, placeId: await placeOf(from.of) }, body: { item: refOf(item), counts } })).deletion)}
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
            await client.call('specs.knowledge.tree.purge', { params: { orgId, placeId: await placeOf(open.of), deletionId: open.deletion.id } })
            onSay(t('specs.knowledge.pages.purged', { name: open.deletion.name }))
            onChanged()
          }}
        />
      )
    case 'publish':
      return (
        <PublishDialog
          file={open.file}
          hasBelow={open.hasBelow}
          folders={foldersOf(OURS)}
          findRequirements={canRequire && open.file.kind === 'note' ? findRequirements : null}
          publish={async (body) => onPublished(await client.call('specs.knowledge.private.publish', { params: { orgId, fileId: open.file.id }, body }), body.name ?? open.file.name)}
          onClose={onClose}
        />
      )
    case 'openToAll':
      return <OpenToAllDialog name={open.name} isBack={open.isBack} go={open.go} onClose={onClose} />
  }
}
