/**
 * Browser fixture of ../use-rows.browser.test.ts: a list of a server whose answers come when the test lets them go (`window.answers`). Each answer holds what was there
 * when it was asked for. "Add" writes one more line and asks for the list again, as a form does that was saved. `?lines=`: how many there are at first.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useRows } from '../../use-rows'

interface Row { id: string }
const made: Row[] = Array.from({ length: Number(new URLSearchParams(location.search).get('lines') ?? 1) }, (_, i) => ({ id: `line ${i + 1}` }))
/** Each lets one answer go, in the order in which they were asked for. */
const answers: Array<(how?: 'fails') => void> = []
Object.assign(window, { answers })

function List() {
  const [of, setOf] = useState('one')
  const rows = useRows<Row>(of, ({ limit, cursor }, signal) => new Promise((resolve, reject) => {
    const end = Number(cursor ?? 0) + limit
    const items = made.slice(Number(cursor ?? 0), end).map(({ id }) => ({ id: `${of}: ${id}` }))
    const nextCursor = end < made.length ? String(end) : null
    signal.addEventListener('abort', () => reject(new Error('stopped')))
    answers.push((how) => (how === 'fails' ? reject(new Error('no answer')) : resolve({ items, nextCursor })))
  }), ({ id }) => id)
  return (
    <>
      <button type="button" onClick={() => { made.push({ id: `line ${made.length + 1}` }); rows.again() }}>Add</button>
      <button type="button" onClick={rows.more}>More</button>
      <button type="button" onClick={() => setOf('two')}>Another question</button>
      <p role="status">{rows.reading ? 'reading' : 'still'}</p>
      <ul>{rows.items?.map(({ id }) => <li key={id}>{id}</li>)}</ul>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<List />)
