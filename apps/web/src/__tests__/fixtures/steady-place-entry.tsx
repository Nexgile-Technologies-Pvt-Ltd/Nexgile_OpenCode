/**
 * Browser fixture of ../steady-place.browser.test.ts: a list under a bar that sticks, in a browser that does not hold the place by itself. Its
 * groups have a name that sticks too, and each row a link and a button.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installSteadyPlaces } from '../../steady-place'

const ROWS = Array.from({ length: 60 }, (_, at) => `row-${at}`)

function Page() {
  const [rows, setRows] = useState(ROWS)
  const [notice, setNotice] = useState(0)
  const [words, setWords] = useState('')
  const [shift, setShift] = useState(0)
  const [tall, setTall] = useState(0)
  Object.assign(window, { setRows, setNotice, setWords, setShift, setTall, all: ROWS })
  const half = rows.indexOf('row-30')
  const group = (name: string, of: readonly string[]) => (
    <section aria-label={name}>
      <h2 style={{ position: 'sticky', top: 40, height: 30, margin: 0, background: 'white' }}>{name}</h2>
      <ul style={{ margin: 0, padding: 0 }}>
        {of.map((id) => (
          <li key={id} id={id} style={{ display: 'block', height: 50, transform: shift ? `translateY(${shift}px)` : undefined }}>
            <a href={`/${id}`}>{id}</a> <button type="button">Look</button>
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <main style={{ height: 400, overflowY: 'auto', position: 'relative' }}>
      <header style={{ position: 'sticky', top: 0, height: 40, background: 'white' }}>Open points</header>
      <div style={{ height: notice }}>{notice > 0 && 'A notice'}</div>
      <p style={{ margin: 0 }}>{words}</p>
      <canvas height={tall} width={10} style={{ display: 'block' }} />
      {group('First', rows.slice(0, half))}
      {group('Second', rows.slice(half))}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
// Chromium does it itself: its own way is off, in a style sheet, for one in the style of a list says that the list does it
document.head.append(Object.assign(document.createElement('style'), { textContent: '* { overflow-anchor: none }' }))
Object.assign(window, { hold: () => Object.assign(window, { stop: installSteadyPlaces(true) }) })
