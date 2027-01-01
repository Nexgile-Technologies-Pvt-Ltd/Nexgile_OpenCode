/** Browser fixture of ../page-heading.browser.test.ts: a page whose heading comes when the test says so, with a menu, the agent's drawer and a field beside it. */
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { leaveCaretBehind, useLateHeadingFocus, useOpenedHeadingFocus, usePageHeadingFocus } from '../../page-heading'
import { navigateShell } from '../../router'

function Heading() {
  return <h1 id="page" tabIndex={-1} ref={usePageHeadingFocus()}>The page</h1>
}
function LateHeading() {
  return <h1 id="late" tabIndex={-1} ref={useLateHeadingFocus()}>The late page</h1>
}

/** A list that is gone while one of its things is open, as on a telephone. `answer` brings the thing. */
function List({ first }: { first: string | null }) {
  const [opened, setOpened] = useState(first)
  const [isThere, setThere] = useState(false)
  const heading = useOpenedHeadingFocus(opened, opened !== null)
  Object.assign(window, { answer: () => flushSync(() => setThere(true)) })
  const go = (to: string | null) => { setThere(false); setOpened(to) }
  if (opened === null) return <button type="button" id="link" onClick={() => go('one')}>One</button>
  return <>{isThere && <h2 id="opened" tabIndex={-1} ref={heading}>One</h2>}<button type="button" id="back" onClick={() => go(null)}>Back</button></>
}

let set: (what: 'none' | 'page' | 'late' | 'sheet' | 'list' | 'one') => void = () => {}
function Page() {
  const [shown, setShown] = useState<'none' | 'page' | 'late' | 'sheet' | 'list' | 'one'>('none')
  set = (what) => flushSync(() => setShown(what))
  return (
    <>
      <div role="menu"><button type="button" id="entry">Entry</button></div>
      <aside data-agent-drawer=""><h2 id="drawer" tabIndex={-1}>Ask the agent</h2><button type="button" id="cited">A page</button></aside>
      <input id="field" aria-label="Search" />
      <div id="document" role="textbox" tabIndex={0} aria-label="Document" contentEditable suppressContentEditableWarning>A text</div>
      <button type="button" id="button">Button</button>
      <button type="button" id="agent" data-agent-drawer-toggle="">Ask the agent</button>
      {shown === 'page' && <Heading />}
      {shown === 'late' && <LateHeading />}
      {(shown === 'list' || shown === 'one') && <List first={shown === 'one' ? 'one' : null} />}
      {/* a page in a sheet over the list: its heading is part of what is open */}
      <div role="dialog"><button type="button" id="row">Row</button>{shown === 'sheet' && <LateHeading />}</div>
    </>
  )
}
leaveCaretBehind()
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { go: navigateShell, show: (what: 'page' | 'late' | 'sheet' | 'list' | 'one') => set(what) })
