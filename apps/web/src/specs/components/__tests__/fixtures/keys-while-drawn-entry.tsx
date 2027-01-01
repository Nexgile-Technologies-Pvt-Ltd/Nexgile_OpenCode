/** Browser fixture of ../keys-while-drawn.browser.test.ts: trees that are read again while somebody presses keys. */
import { startTransition, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import type { FeatureTreeNode, KnowledgeFolder, SpecFolder } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { ContentsTable } from '../../../contents/ContentsTable'
import { partRows } from '../../../contents/model'
import { FeatureTree } from '../../../features/FeatureTree'
import { FolderTree } from '../../../knowledge/KnowledgeFolders'

export type TreeName = 'features' | 'contents' | 'folders'

export interface KeysWhileDrawnPage {
  show(tree: TreeName, count: number): void
  /** The tree is there again with new data; the key is pressed after it is drawn and before the later effects of that drawing ran. */
  again(key: string): void
}

const page = window as unknown as KeysWhileDrawnPage
const NOTHING = () => undefined
const T0 = '2026-12-01T10:00:00.000Z'
const NONE: ReadonlySet<string> = new Set()

setupI18n([initReactI18next])

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const names = (count: number) => Array.from({ length: count }, (_, n) => ({ id: id(n + 1), name: `Row ${n + 1}` }))
const featuresOf = (count: number): FeatureTreeNode[] =>
  names(count).map((one) => ({ id: one.id, name: one.name.toLowerCase().replace(' ', '-'), title: one.name, parentId: null, position: 'i', level: 1, updatedAt: T0, unreadThreads: 0, suggestions: 0, specs: [], specCount: 0 }))
const partsOf = (count: number) =>
  names(count).map((one) => ({ ...one, parentId: null, position: one.id, description: '', createdAt: T0, updatedAt: T0 })) as unknown as SpecFolder[]
const foldersOf = (count: number) => names(count).map((one) => ({ ...one, parentId: null })) as unknown as KnowledgeFolder[]

function Tree({ tree, count }: { tree: TreeName; count: number }) {
  if (tree === 'features') return <FeatureTree nodes={featuresOf(count)} view="tree" filter="" orgSlug="acme" projectKey="NEX" mayMove={false} label="Features" now={Date.parse(T0)} onMove={async () => ({ ok: true })} />
  if (tree === 'folders') return <FolderTree folders={foldersOf(count)} selected={null} onSelect={NOTHING} canManage={false} onDropFile={NOTHING} onDropFolder={NOTHING} onRefused={NOTHING} />
  const folders = partsOf(count)
  return (
    <ContentsTable
      folders={folders} items={[]} rows={partRows(folders, [])} orgSlug="acme" projectKey="NEX" mayEdit={false} mayCreate={false} mayAsk={false} maySum={false} mayDownload="none" partial={false} now={Date.parse(T0)}
      selected={NONE} onSelected={NOTHING} onToggle={NOTHING} onAction={NOTHING} onMove={async () => null}
    />
  )
}

function Fixture() {
  const [shown, setShown] = useState<{ tree: TreeName; count: number; key?: string }>({ tree: 'features', count: 0 })
  page.show = (tree, count) => setShown({ tree, count })
  page.again = (key) => startTransition(() => setShown((was) => ({ ...was, key })))
  useLayoutEffect(() => {
    if (shown.key) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: shown.key, bubbles: true, cancelable: true }))
  }, [shown])
  return shown.count > 0 && <Tree key={`${shown.tree}-${shown.count}`} tree={shown.tree} count={shown.count} />
}

createRoot(document.getElementById('root')!).render(<Fixture />)
