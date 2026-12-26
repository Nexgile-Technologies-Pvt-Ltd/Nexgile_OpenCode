/**
 * Browser fixture of ../next-choice.browser.test.ts: the folders of the knowledge files with their forms (as a project
 * shows them, or with `#popover` as the settings of the organisation do), a box for comments with three people, and a
 * message with the menu of commands that the agent's chat shows for "/".
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { InlineSlashCommand, type SlashCommand } from '@/components/ui/slash-command-menu'
import { setupI18n } from '@nexgile/shared/i18n'
import type { KnowledgeFolder } from '@nexgile/platform-client'
import { CommentComposer } from '../../comments/MentionPicker'
import { sessionDrafts } from '../../comments/model'
import { FolderActions, FolderTree, type FolderActionsProps } from '../../knowledge/KnowledgeFolders'

setupI18n([initReactI18next])

export interface NextChoicePage {
  /** The names of the folders that were deleted. */
  deleted: string[]
  sent: string[]
  commands: string[]
}
const page = window as unknown as NextChoicePage
page.deleted = []
page.sent = []
page.commands = []

const folderOf = (id: string, name: string, fileCount: number) => ({ id, name, parentId: null, fileCount, position: 0 }) as unknown as KnowledgeFolder
const people = ['Ana Alba', 'Anton Berg', 'Antje Celik'].map((name) => ({ userId: `00000000-0000-4000-8000-00000000000${name.length}`, name }))
const drafts = sessionDrafts(null)

function Knowledge() {
  const [folders, setFolders] = useState([folderOf('interviews', 'Interviews', 3), folderOf('pricing', 'Pricing', 0)])
  const [selected, setSelected] = useState<string | null>(null)
  const done = async () => ({ ok: true }) as const
  const actions: FolderActionsProps = {
    folders,
    selected,
    onCreate: done,
    onRename: done,
    onMove: done,
    async onDelete(id) {
      const folder = folders.find((f) => f.id === id)!
      await new Promise((later) => setTimeout(later, 50))
      if (folder.fileCount > 0) return { ok: false, message: 'It still holds files.' }
      page.deleted.push(folder.name)
      setFolders((now) => now.filter((f) => f.id !== id))
      return { ok: true }
    },
  }
  const tree = (renderActions?: Parameters<NonNullable<FolderActionsProps['renderTree']>>[0]) => (
    <FolderTree folders={folders} selected={selected} onSelect={setSelected} canManage onDropFile={() => {}} onDropFolder={() => {}} onRefused={() => {}} renderActions={renderActions} />
  )
  if (location.hash === '#popover') return <FolderActions {...actions} renderTree={(renderActions, button) => <>{button}{tree(renderActions)}</>} />
  return <>{tree()}<FolderActions {...actions} /></>
}

function Comments() {
  return <CommentComposer label="Comment" sendLabel="Send" people={people} drafts={drafts} draftKey="one" busy={false} onSend={async (body) => (page.sent.push(body), true)} />
}

const commands = ['plan', 'plant', 'plain'].map((name): SlashCommand => ({ id: `command:${name}`, label: name, description: '', icon: null }))

function Message() {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  return (
    <>
      <input
        aria-label="Message"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setOpen(event.target.value.startsWith('/'))
        }}
      />
      <InlineSlashCommand open={open} onOpenChange={setOpen} sections={[{ id: 'commands', label: 'Commands', items: commands }]} onSelectCommand={(id) => page.commands.push(id)} filter={text.slice(1)} position={{ x: 0, y: 600 }} />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<><Knowledge /><Comments /><Message /></>)
