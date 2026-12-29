/** Browser fixture of ../long-list.browser.test.ts: 600 rows in a box that scrolls, below something that can grow. It counts how often the page is asked for its styles and places. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { RowList } from '../../RowList'

setupI18n([initReactI18next])

const asked = { styles: 0, places: 0 }
const styles = window.getComputedStyle.bind(window)
window.getComputedStyle = (...of) => { asked.styles += 1; return styles(...of) }
const places = Element.prototype.getBoundingClientRect
Element.prototype.getBoundingClientRect = function (this: Element) { if (this.matches('ul, #box')) asked.places += 1; return places.call(this) }

const ROWS = Array.from({ length: 600 }, (_, at) => ({ id: `r${at}`, name: `Row ${at}` }))
const rowOf = (row: { id: string; name: string }) => ({ id: row.id, name: row.name, href: `/rows/${row.id}` })

function Page() {
  const [above, setAbove] = useState(100)
  return (
    <div id="box" style={{ height: 500, overflowY: 'auto', overflowAnchor: 'none' }}>
      {/* the classes of the app are not here */}
      <style>{'ul { position: relative; margin: 0; padding: 0 } li { position: absolute; inset: 0 0 auto; height: 32px; overflow: hidden }'}</style>
      <button type="button" style={{ display: 'block', height: above }} onClick={() => setAbove(above + 300)}>Above</button>
      <RowList items={ROWS} rowOf={rowOf} label="Rows" />
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { asked })
