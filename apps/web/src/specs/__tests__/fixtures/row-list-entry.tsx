/** Browser fixture of ../row-list.browser.test.ts: a list whose server answers late, and refuses what it is told to. `#<number>` is how
 * many rows; with `?asks` a row can be deleted, after a question. */
import { useCallback, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { installFocusAfterLock } from '@nexgile/ui/focus-soon'
import { setupI18n } from '@nexgile/shared/i18n'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { RowWords } from '../../components/ListRow'
import { RowList } from '../../components/RowList'

export interface RowListPage {
  /** What was asked of the server, in its order. */
  calls: string[]
  opened: string[]
  /** Somebody else takes a row away. */
  remove(id: string): void
  /** How many milliseconds a list of this many rows takes until it stands in the page, and how many elements it has. */
  measure(rows: number): { ms: number; elements: number }
}
const page = window as unknown as RowListPage
page.calls = []
page.opened = []

setupI18n([initReactI18next])
installFocusAfterLock()

const count = Number(location.hash.slice(1)) || 6
const answer = (what: string, isRefused = false) => new Promise<void>((resolve, reject) => {
  page.calls.push(what)
  setTimeout(() => (isRefused ? reject(new Error('refused')) : resolve()), 400)
})

function Page() {
  const [ids, setIds] = useState(() => Array.from({ length: count }, (_, n) => `r${n + 1}`))
  const [names, setNames] = useState<Record<string, string>>({})
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [asksFor, setAsksFor] = useState<string | null>(null)
  page.remove = (gone) => setIds((now) => now.filter((id) => id !== gone))
  const rowOf = useCallback((id: string): RowWords => ({
    id,
    name: names[id] ?? `Row ${id.slice(1)}`,
    second: 'more about it',
    onOpen: () => page.opened.push(id),
    actions: [
      { id: 'rename', label: 'Rename', run: () => answer(`rename ${id}`).then(() => setNames((now) => ({ ...now, [id]: `New name of ${id}` }))) },
      { id: 'refuse', label: 'Try it', run: () => answer(`refuse ${id}`, true) },
      { id: 'at-once', label: 'Count', run: () => void page.calls.push(`at once ${id}`) },
      ...(location.search === '?asks' ? [{ id: 'delete', label: 'Delete', run: () => setAsksFor(id) }] : []),
    ],
  }), [names])
  return (
    <main id="main" style={{ height: 400, overflow: 'auto' }}>
      <button type="button" id="before">Before</button>
      <p style={{ height: 120 }}>Something above the list</p>
      <RowList items={ids} rowOf={rowOf} label="Things" chosen={chosen} onChosen={setChosen} />
      <button type="button" id="after">After</button>
      <output data-chosen={[...chosen].sort().join(' ')} />
      {asksFor !== null && (
        <SettingsDialog
          title="Delete it?"
          onClose={() => setAsksFor(null)}
          onSubmit={async () => {
            await answer(`delete ${asksFor}`)
            setAsksFor(null)
            // the list is read again
            setTimeout(() => page.remove(asksFor), 150)
          }}
          actions={
            <>
              <button type="button" onClick={() => setAsksFor(null)}>Cancel</button>
              <button type="submit">Delete</button>
            </>
          }
        />
      )}
    </main>
  )
}

const opens = () => {}
page.measure = (rows) => {
  const box = document.body.appendChild(document.createElement('div'))
  box.style.cssText = 'height: 900px; overflow: auto'
  const root = createRoot(box)
  const items = Array.from({ length: rows }, (_, n) => n + 1)
  const start = performance.now()
  flushSync(() => root.render(<RowList items={items} rowOf={(n) => ({ id: `m${n}`, name: `Row ${n}`, second: 'more about it', facts: ['12 January'], onOpen: opens, actions: [{ id: 'a', label: 'Do it', run: opens }] })} label="Many" />))
  const { length: elements } = box.querySelectorAll('*')
  void box.scrollHeight
  const ms = performance.now() - start
  root.unmount()
  box.remove()
  return { ms, elements }
}

createRoot(document.getElementById('root')!).render(<Page />)
