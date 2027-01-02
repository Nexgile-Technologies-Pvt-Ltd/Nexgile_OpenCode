/** Browser fixture of ../page-heading.browser.test.ts: a page whose heading comes when the test says so, with a menu, the agent's drawer and a field beside it. */
import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { standInFor } from '@nexgile/ui/focus-soon'
import { STAND_IN } from '@nexgile/ui/focus-when-gone'
import { leaveCaretBehind, useLateHeadingFocus, useOpenedHeadingFocus, usePageHeadingFocus } from '../../page-heading'
import { navigateShell } from '../../router'

function Heading() {
  return <h1 id="page" tabIndex={-1} ref={usePageHeadingFocus()}>The page</h1>
}
/** On a page that is slow to draw `keepFocusIn` is there first: it gives the heading the focus in place of what went. */
function StandInHeading() {
  const ref = usePageHeadingFocus()
  useLayoutEffect(() => {
    ref.current!.setAttribute(STAND_IN, '')
    standInFor(ref.current)?.focus()
  }, [ref])
  return <h1 id="slow" tabIndex={-1} ref={ref}>The slow page</h1>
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

let set: (what: 'none' | 'page' | 'late' | 'slow' | 'sheet' | 'list' | 'one') => void = () => {}
function Page() {
  const [shown, setShown] = useState<'none' | 'page' | 'late' | 'slow' | 'sheet' | 'list' | 'one'>('none')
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
      {shown === 'slow' && <StandInHeading />}
      {(shown === 'list' || shown === 'one') && <List first={shown === 'one' ? 'one' : null} />}
      {/* a page in a sheet over the list: its heading is part of what is open */}
      <div role="dialog"><button type="button" id="row">Row</button>{shown === 'sheet' && <LateHeading />}</div>
    </>
  )
}
leaveCaretBehind()
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { go: navigateShell, show: (what: 'page' | 'late' | 'slow' | 'sheet' | 'list' | 'one') => set(what) })
