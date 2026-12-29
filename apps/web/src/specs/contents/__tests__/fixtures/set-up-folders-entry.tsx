/** Browser fixture of ../set-up-folders.browser.test.ts: **Set up folders** of a project whose features are read late. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { PartItem } from '../../model'
import { SetUpFolders } from '../../SetUpFolders'
import type { SetUpFoldersDialogProps } from '../../SetUpFoldersDialog'

export interface SetUpFoldersPage {
  /** The server answers now. */
  answer(): void
  /** The names of the folders of each request that was sent. */
  sent: string[][]
}

const page = window as unknown as SetUpFoldersPage
page.sent = []
const NOTHING = () => undefined

setupI18n([initReactI18next])

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const items: PartItem[] = Array.from({ length: 6 }, (_, i) => ({
  kind: 'spec',
  id: id(i + 1),
  title: `Spec ${i + 1}`,
  folderId: null,
  position: null,
  spec: { id: id(i + 1), title: `Spec ${i + 1}`, repositoryId: null, documents: [] },
})) as unknown as PartItem[]
const isRead = new Promise<void>((resolve) => (page.answer = resolve))
const client = {
  call: async (route: string) => {
    await isRead
    return { items: route === 'specs.features.tree' ? [{ id: id(50), parentId: null, title: 'Checkout', specs: items.map((item) => ({ id: item.id })) }] : [] }
  },
} as unknown as Parameters<typeof SetUpFolders>[0]['client']
const actions: SetUpFoldersDialogProps['actions'] = {
  arrange: (body) => {
    page.sent.push(body.folders.map((folder) => String(folder.name)))
    return new Promise<never>(NOTHING)
  },
}

createRoot(document.getElementById('root')!).render(
  <SetUpFolders client={client} orgId={id(90)} projectId={id(91)} folders={[]} items={items} mayCreate actions={actions} onClose={NOTHING} onDone={NOTHING} />,
)
