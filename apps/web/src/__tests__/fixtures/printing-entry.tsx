/** A list that draws two of its names on the screen and all of them on paper, for `printing.browser.test.ts`. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installWholeNames, usePrinting } from '../../printing'
import { nameProps } from '../../shell/display'

const name = (n: number, more = '') => `Name ${n} ${'of a customer who writes long names '.repeat(3)}and its end ${n}${more}`

function List() {
  const isPrinting = usePrinting()
  const [more, setMore] = useState('')
  return (
    <>
      <ul>{(isPrinting ? [1, 2, 3, 4] : [1, 2]).map((n) => <li key={n} {...nameProps(name(n, n === 1 ? more : ''))} />)}</ul>
      <p id="short" {...nameProps('A short name')} />
      <p id="advice" title="What a press on this does">Open…</p>
      <p id="mixed" title={name(5)}><b>5</b> Name 5 of a…</p>
      <button type="button" onClick={() => setMore(' that is new')}>Another name</button>
    </>
  )
}

installWholeNames()
createRoot(document.getElementById('root')!).render(<List />)
