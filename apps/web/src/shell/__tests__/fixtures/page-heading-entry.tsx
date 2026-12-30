/** Browser fixture of ../page-heading.browser.test.ts: a page whose heading comes when the test says so, with a menu, the agent's drawer and a field beside it. */
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useLateHeadingFocus, usePageHeadingFocus } from '../../page-heading'

function Heading() {
  return <h1 id="page" tabIndex={-1} ref={usePageHeadingFocus()}>The page</h1>
}
function LateHeading() {
  return <h1 id="late" tabIndex={-1} ref={useLateHeadingFocus()}>The late page</h1>
}

let set: (what: 'none' | 'page' | 'late' | 'sheet') => void = () => {}
function Page() {
  const [shown, setShown] = useState<'none' | 'page' | 'late' | 'sheet'>('none')
  set = (what) => flushSync(() => setShown(what))
  return (
    <>
      <div role="menu"><button type="button" id="entry">Entry</button></div>
      <aside data-agent-drawer=""><h2 id="drawer" tabIndex={-1}>Ask the agent</h2><button type="button" id="cited">A page</button></aside>
      <input id="field" aria-label="Search" />
      <button type="button" id="button">Button</button>
      <button type="button" id="agent" data-agent-drawer-toggle="">Ask the agent</button>
      {shown === 'page' && <Heading />}
      {shown === 'late' && <LateHeading />}
      {/* a page in a sheet over the list: its heading is part of what is open */}
      <div role="dialog"><button type="button" id="row">Row</button>{shown === 'sheet' && <LateHeading />}</div>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { show: (what: 'page' | 'late' | 'sheet') => set(what) })
