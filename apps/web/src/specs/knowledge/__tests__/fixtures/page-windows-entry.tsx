/** Browser fixture of ../page-windows.browser.test.ts: the windows of a page with others below it, the pages below one, and what was deleted. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { PlatformApiError, type KnowledgeDeletion, type KnowledgeFile, type KnowledgeFolder, type KnowledgeTreeCounts, type KnowledgeTreeItem, type KnowledgeTreeRef } from '@nexgile/platform-client'
import { DeletedPages } from '../../DeletedPages'
import type { KnowledgeWhere } from '../../KnowledgeMiddle'
import { DeleteTogetherDialog, MoveKnowledgeDialog, OpenToAllDialog } from '../../PageWindows'
import { PagesBelow } from '../../PagesBelow'
import type { TreeLevel } from '../../tree-model'

export interface WindowsPage {
  /** What was asked for, in order. */
  did: unknown[]
  /** What the next question is refused with. */
  refuse: { status: number; code: string; details?: object } | null
  inside: { counts: KnowledgeTreeCounts; hidden: number; refused: string | null }
  /** The names that were searched for are answered after so long. */
  slow: Record<string, number>
  /** Whether the person changes the files of the project, and how much they deleted of what only they see; null: they keep nothing. */
  canManage: boolean
  own: number | null
}

const page = window as unknown as WindowsPage
page.did = []
page.refuse = null
page.inside = { counts: { pages: 3, files: 1, folders: 0 }, hidden: 0, refused: null }
page.slow = {}
page.canManage = true
page.own = null

setupI18n([initReactI18next])

const folder = (id: string, name: string, parentId: string | null, pageId?: string) => ({ id, name, parentId, fileCount: pageId ? 1 : 0, folderCount: 0, ...(pageId ? { pageId } : {}) }) as KnowledgeFolder
const folders = [folder('f1', 'Research', null, 'research'), folder('f2', 'Interviews', 'f1'), folder('f3', 'Third', 'f2'), folder('f4', 'Fourth', 'f3'), folder('f5', 'Fifth', 'f4'), folder('f6', 'Prices', null)]
const item = (over: Partial<KnowledgeTreeItem>): KnowledgeTreeItem => ({ kind: 'page', fileId: 'plan', folderId: null, documentId: 'd', name: 'Plan', contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false, ...over })
const inFolder: Record<string, string> = { Refunds: 'f6', Chapter: 'f2', Depths: 'f5' }
const pages = ['Returns', 'Refunds', 'Plan', 'Chapter', 'Depths'].map((name) => ({ id: name.toLowerCase(), name, kind: 'note', folderId: inFolder[name] ?? null, source: null }) as unknown as KnowledgeFile)

const did = async <T,>(what: unknown, answer: T): Promise<T> => {
  page.did.push(what)
  const { refuse } = page
  page.refuse = null
  if (refuse) throw new PlatformApiError({ message: 'refused', requestId: 'r', ...refuse } as never)
  return answer
}

const deletion = (n: number, over: Partial<KnowledgeDeletion> = {}): KnowledgeDeletion => ({ id: `d${n}`, kind: 'page', name: `Old page ${n}`, counts: { pages: n, files: 0, folders: 0 }, deletedBy: { userId: 'u', name: 'Pia' }, deletedAt: '2026-12-20T10:00:00.000Z', goneAt: '2027-01-19T10:00:00.000Z', ...over }) as KnowledgeDeletion
const client = {
  call: (route: string, { params, query }: { params: { placeId: string }; query: { cursor?: string } }) =>
    params.placeId === 'area' ? did([route, 'area'], { items: Array.from({ length: page.own! }, (_, n) => deletion(n + 7, { name: `My page ${n + 7}` })), nextCursor: null }) : did([route, query], query.cursor ? { items: [deletion(1), deletion(3, { kind: 'folder', deletedBy: null })], nextCursor: null } : { items: [deletion(1), deletion(2)], nextCursor: 'next' }),
}
const where = { client, orgId: 'org', orgSlug: 'acme', projectId: 'p', projectKey: 'SHOP', get canManage() { return page.canManage } } as unknown as KnowledgeWhere

function Fixture() {
  const [open, setOpen] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [restoring, setRestoring] = useState<string | null>(null)
  const close = () => setOpen(null)
  const level: TreeLevel = { items: [item({ name: 'First', fileId: 'a', below: 2, folderId: 'fa' }), item({ name: 'Second', fileId: 'b', needs: 'unread' })], nextCursor: 'n', state: 'ready', noPages: null, hidden: 1 }
  return (
    <>
      {['move', 'move Research', 'delete', 'erase', 'opens', 'back', 'below', 'deleted'].map((name) => <button key={name} type="button" onClick={() => setOpen(name)}>{`Open ${name}`}</button>)}
      <button type="button" onClick={() => setRound(round + 1)}>Again</button>
      <output>{open ?? 'closed'}</output>
      {open?.startsWith('move') && (
        <MoveKnowledgeDialog
          folders={folders}
          item={open === 'move' ? item({}) : item({ name: 'Research', fileId: 'research', folderId: 'f1', below: 1 })}
          from={open === 'move' ? 'f6' : null}
          findPages={async (words) => {
            await new Promise((done) => setTimeout(done, page.slow[words] ?? 0))
            return did(['find', words], { items: pages.filter(({ name }) => name.toLowerCase().includes(words.toLowerCase())), nextCursor: null })
          }}
          move={(under: KnowledgeTreeRef | null) => did(['move', under], undefined)}
          onClose={close}
        />
      )}
      {(open === 'delete' || open === 'erase') && (
        <DeleteTogetherDialog
          item={item({})}
          look={() => did(['look'], page.inside as never)}
          remove={(counts) => did(['remove', counts], undefined)}
          onErase={open === 'erase' ? () => void did(['erase'], undefined) : undefined}
          onClose={close}
        />
      )}
      {(open === 'opens' || open === 'back') && <OpenToAllDialog name="Plan" isBack={open === 'back'} go={() => did(['go'], undefined)} onClose={close} />}
      {open === 'below' && <PagesBelow where={where} isPrivate={false} level={level} onMore={() => void did(['more'], undefined)} onNewPage={() => void did(['new'], undefined)} actionsOf={() => []} />}
      {open === 'deleted' && <DeletedPages where={where} areaId={page.own === null ? null : 'area'} round={round} restoring={restoring} onRestore={({ id }, isPrivate) => { setRestoring(id); void did(['restore', id, ...(isPrivate ? ['private'] : [])], undefined) }} onPurge={({ id }, isPrivate) => void did(['purge', id, ...(isPrivate ? ['private'] : [])], undefined)} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
