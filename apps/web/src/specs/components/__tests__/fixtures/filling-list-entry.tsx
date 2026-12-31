/** Browser fixture of ../filling-list.browser.test.ts: a list that can grow, with every number of rows that it was drawn with. `#safari`: a browser that does not say when it has time. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFilling } from '../../filling-list'

if (location.hash === '#safari') Object.assign(window, { requestIdleCallback: undefined, cancelIdleCallback: undefined })
const drawnWith: number[] = []

function Page() {
  const [count, setCount] = useState(1_000)
  const drawn = useFilling(count)
  if (drawnWith.at(-1) !== drawn) drawnWith.push(drawn)
  return (
    <>
      <button type="button" onClick={() => setCount((now) => now + 500)}>More</button>
      <button type="button" onClick={() => setCount(30)}>Fewer</button>
      <ol>{Array.from({ length: drawn }, (_, i) => <li key={i}>Row {i}</li>)}</ol>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { drawnWith })
