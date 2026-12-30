/** Browser fixture of ../tree-rows.browser.test.ts: a tree of plain rows that is read again while somebody presses keys. */
import { startTransition, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RowAction } from '../../../components/ListRow'
import type { TreeLine } from '../../spec-tree'
import { TreeRows } from '../../TreeRows'

export interface TreeRowsPage {
  /** Draws the rows with these names; `keyMeanwhile` is pressed after they are drawn and before the effects of that render ran. */
  draw(names: readonly string[], keyMeanwhile?: string): void
  /** Draws the rows with these names, each with a menu, and with a sign where the name has an exclamation mark. */
  drawWithMenus(names: readonly string[]): void
}

const page = window as unknown as TreeRowsPage
const NOTHING = () => undefined
const ACTION: RowAction = { id: 'rename', label: 'Rename', run: NOTHING }

setupI18n([initReactI18next])

const lineOf = (name: string, index: number, all: readonly string[]): TreeLine => ({
  key: name,
  node: { kind: 'item', title: name, href: null },
  level: 1,
  parentKey: null,
  posinset: index + 1,
  setsize: all.length,
  hasChildren: false,
  expanded: false,
})

function Fixture() {
  const [{ names, keyMeanwhile, withMenus = false }, setDrawn] = useState<{ names: readonly string[]; keyMeanwhile?: string; withMenus?: boolean }>({ names: ['Ann', 'Bo', 'Cy', 'Di'] })
  page.draw = (next, key) => startTransition(() => setDrawn({ names: next, ...(key ? { keyMeanwhile: key } : {}) }))
  page.drawWithMenus = (next) => setDrawn({ names: next, withMenus: true })
  useLayoutEffect(() => {
    if (keyMeanwhile) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: keyMeanwhile, bubbles: true, cancelable: true }))
  }, [names, keyMeanwhile])
  return (
    <TreeRows
      rows={names.map(lineOf)}
      label="People"
      currentKey={null}
      placeKey={null}
      lookOf={({ node }) => ({ icon: null, ...(node.title.includes('!') ? { mark: <span className="tree-sign">!</span> } : {}) })}
      isMovable={() => false}
      actionsOf={() => (withMenus ? [ACTION] : [])}
      onToggle={NOTHING}
      onOpen={NOTHING}
      onArrow={NOTHING}
      dropOf={() => null}
      onSay={NOTHING}
      onAction={NOTHING}
    />
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
