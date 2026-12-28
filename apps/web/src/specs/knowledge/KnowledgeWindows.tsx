/** KNW-1: which window of the Knowledge page is open, and what each one sends. */
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, KnowledgeFolder, KnowledgeTreeItem } from '@nexgile/platform-client'
import { knowledgeFilePath, knowledgeFolderPath } from '../paths'
import { DeleteKnowledgeDialog, FileNameDialog, KnowledgeFolderDialog, MoveKnowledgeDialog, NoteDialog } from './KnowledgeDialogs'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { moveInto } from './tree-model'
import type { KnowledgeTreeStore } from './tree-store'

export type KnowledgeWindow =
  | { is: 'newFolder'; parentId: string | null }
  | { is: 'newNote'; folderId: string | null }
  | { is: 'renameFolder'; folder: { id: string; name: string } }
  | { is: 'renameFile'; file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'> }
  | { is: 'move'; item: KnowledgeTreeItem; from: string | null }
  | { is: 'deleteFolder'; folder: { id: string; name: string } }
  | { is: 'deleteFile'; file: { id: string; name: string }; onErase?: (() => void) | undefined }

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
  /** A folder or a note was made; its page is at `path`. */
  onMade(path: string): void
  onFileGone(file: { id: string; name: string }): void
  onFolderGone(folderId: string): void
  onClose(): void
}

export function KnowledgeWindows({ window: open, where, folders, store, onSay, onFile, onChanged, onMade, onFileGone, onFolderGone, onClose }: KnowledgeWindowsProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, projectId, projectKey } = where
  const params = { orgId, projectId }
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
    case 'newNote':
      return (
        <NoteDialog
          folders={folders}
          folderId={open.folderId}
          onClose={onClose}
          save={async (name) => {
            const { file } = await client.call('specs.knowledge.project.createNote', { params, body: { name, markdown: `# ${name}\n`, ...(open.folderId ? { folderId: open.folderId } : {}) } })
            onSay(t('specs.knowledge.announce.noteSaved', { name: file.name }))
            onChanged()
            onMade(knowledgeFilePath(orgSlug, projectKey, file.id))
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
          onClose={onClose}
          move={async (to) => {
            const refused = await store.move(moveInto(open.item, open.from, to))
            if (refused) return refused
            const { name } = open.item
            const folder = folders.find((f) => f.id === to)?.name ?? t('specs.knowledge.folders.top')
            onSay(open.item.folderId ? t('specs.knowledge.folders.announce.moved', { name, to: folder }) : to === null ? t('specs.knowledge.folders.announce.unfiled', { name }) : t('specs.knowledge.folders.announce.filed', { name, folder }))
            onChanged()
            return null
          }}
        />
      )
    case 'deleteFolder':
      return (
        <DeleteKnowledgeDialog
          name={open.folder.name}
          what="folder"
          onClose={onClose}
          remove={async () => {
            await client.call('specs.knowledge.folders.delete', { params: { orgId, folderId: open.folder.id } })
            onSay(t('specs.knowledge.folders.announce.deleted', { name: open.folder.name }))
            onFolderGone(open.folder.id)
          }}
        />
      )
    case 'deleteFile':
      return (
        <DeleteKnowledgeDialog
          name={open.file.name}
          what="file"
          onErase={open.onErase}
          onClose={onClose}
          remove={async () => {
            await client.call('specs.knowledge.delete', { params: { orgId, fileId: open.file.id } })
            onSay(t('specs.knowledge.announce.deleted', { name: open.file.name }))
            onFileGone(open.file)
          }}
        />
      )
  }
}
