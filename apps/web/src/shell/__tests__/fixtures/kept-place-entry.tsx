/**
 * Browser fixture of ../kept-place.browser.test.ts: a menu, and beside it a list whose rows come late and in parts, with a side sheet, a menu
 * that is a `<details>`, and one that unfolds a part of the page.
 */
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { closeSheet, openSheet, useSheet } from '../../../specs/components/sheet-address'
import { useKeptPlaces } from '../../kept-place'
import { navigateShell, useShellPath } from '../../router'
import { ShellLink } from '../../ShellLink'

const HOME = '/o/acme/specs/SHOP/items'
/** A visit begins with the first rows; the others follow by themselves. */
const [FIRST, ALL, LATER_MS] = [10, 60, 150]

function List() {
  const [count, setCount] = useState(0)
  const [notes, setNotes] = useState(0)
  const [gone, setGone] = useState(-1)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const sheet = useSheet()
  Object.assign(window, { setNotes, setGone })
  useEffect(() => {
    if (count === ALL) return
    const next = setTimeout(() => setCount(count === 0 ? FIRST : ALL), LATER_MS)
    return () => clearTimeout(next)
  }, [count])
  return (
    <>
      <h1 tabIndex={-1} ref={heading}>Items</h1>
      <details id="menu" style={{ position: 'relative' }}><summary>Filter</summary><div style={{ position: 'absolute', background: 'white' }}>Open ones</div></details>
      <details id="more"><summary>Why</summary><p>Because of the basket.</p></details>
      {Array.from({ length: notes }, (_, at) => <p key={at} style={{ height: 40, margin: 0 }}>Seen last: {at}</p>)}
      {Array.from({ length: count }, (_, at) => at !== gone && (
        <div key={at} id={`row-${at}`} style={{ height: 40 }}>
          <ShellLink href={`${HOME}/SHOP-${at}`}>{`Item ${String.fromCharCode(65 + (at % 26))}${at}`}</ShellLink>
          <button type="button" onClick={() => openSheet({ kind: 'item', id: `SHOP-${at}` })}>Look</button>
        </div>
      ))}
      {sheet && <aside style={{ position: 'fixed', insetInlineEnd: 0, top: 0 }}><button type="button" id="close" onClick={closeSheet}>Close</button></aside>}
    </>
  )
}

const Item = ({ name }: { name: string }) => <><h1 tabIndex={-1} ref={(at) => at?.focus({ preventScroll: true })}>{name}</h1><div style={{ height: 3000 }} /></>

function Page() {
  const path = useShellPath()
  useKeptPlaces()
  return (
    <main style={{ height: 400, overflow: 'auto' }}>
      <nav data-keeps-place="menu" style={{ position: 'fixed', insetInlineEnd: 0, bottom: 0, height: 60, overflow: 'auto' }}>
        <ShellLink href={`${HOME}/SHOP-30`}>Last seen</ShellLink><div style={{ height: 300 }} />
      </nav>
      <div id="below-the-bar" data-page-scroll="" style={{ position: 'fixed', insetInlineStart: 0, bottom: 0, width: 60, height: 60, overflow: 'auto' }}><div style={{ height: 300 }} /></div>
      {path === HOME ? <List /> : path.startsWith(HOME) ? <Item name={path.slice(HOME.length + 1)} /> : null}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { go: (address: string) => navigateShell(address) })
