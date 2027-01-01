/**
 * Runs in the browser, not in the test: a side sheet with a text that can be changed, put into the page that is open
 * (`specs-side-sheet.e2e.ts`). It uses the app's own component, and is there until the screens that have such a text come
 * (WRK-1, #1881). The development server or the build for the tests gives it to the page.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SideSheet } from '../../../src/specs/components/SideSheet'
import { useSheet } from '../../../src/specs/components/sheet-address'

const note = (n: number) => ({ kind: 'note', id: String(n) })

function Note({ keepsText }: { keepsText: boolean }) {
  const sheet = useSheet()
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [closed, setClosed] = useState(0)
  if (sheet?.kind !== 'note') return <output data-notes-closed={closed} />
  const n = Number(sheet.id)
  const text = texts[sheet.id] ?? ''
  return (
    <SideSheet sheet={sheet} title={`Note ${n}`} before={n > 1 ? note(n - 1) : null} after={n < 3 ? note(n + 1) : null} isUnsaved={text !== ''} keepsText={keepsText} onClose={() => { setClosed((was) => was + 1); setTexts({}) }}>
      <label>
        Text
        <textarea value={text} onChange={(event) => setTexts((was) => ({ ...was, [sheet.id]: event.target.value }))} />
      </label>
      <button type="button" onClick={() => setTexts((was) => ({ ...was, [sheet.id]: '' }))}>Save</button>
    </SideSheet>
  )
}

export function show(keepsText: boolean): void {
  createRoot(document.body.appendChild(document.createElement('div'))).render(<Note keepsText={keepsText} />)
}
