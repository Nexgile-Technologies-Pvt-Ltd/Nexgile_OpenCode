/**
 * Browser fixture of ../kept-place.browser.test.ts: a menu, and beside it a list whose rows come late and in parts, with a side sheet, a menu
 * that is a `<details>`, and one that unfolds a part of the page.
 */
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { closeSheet, openSheet, useSheet } from '../../../specs/components/sheet-address'
import { useKeptLines, useKeptMost, useKeptPlaces, useKeptTurned, useMoreAgain } from '../../kept-place'
import { navigateShell, useShellPath, useShellSearch } from '../../router'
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

/** A list that is there only once its answer came. `hold` in the tab: it does not come. */
function Late() {
  const [open, setOpen] = useKeptLines('late')
  return <button type="button" aria-expanded={open.has('a')} onClick={() => setOpen(new Set(open.has('a') ? [] : ['a']))}>Late line</button>
}

const PART = 20
/** Three lists that grow with a button: all of it is known (`most`), each part is asked for (`part`), and a group of lines opens (`group`). */
function Grows() {
  const find = new URLSearchParams(useShellSearch()).get('find') ?? ''
  const [most, setMost] = useKeptMost('most', PART, find)
  const [turned, setTurned] = useKeptTurned('groups')
  const [parts, setParts] = useState({ count: 0, isReading: true })
  const ask = () => setParts((now) => ({ ...now, isReading: true }))
  useEffect(() => {
    if (!parts.isReading) return
    const answer = setTimeout(() => {
      Object.assign(window, { asked: ((window as unknown as { asked?: number }).asked ?? 0) + 1 })
      const isLost = parts.count > 0 && (window as unknown as { loses?: boolean }).loses === true
      setParts({ count: isLost ? parts.count : Math.min(70, parts.count + PART), isReading: false })
    }, LATER_MS)
    return () => clearTimeout(answer)
  }, [parts])
  useMoreAgain('parts', parts.count || null, parts.isReading || parts.count === 70 ? null : ask)
  const line = (of: string, at: number) => <li key={at} style={{ height: 40 }}><ShellLink href={`${HOME}/SHOP-${of}${at}`}>{`${of} ${at}`}</ShellLink></li>
  return (
    <>
      <h1 tabIndex={-1}>Grows</h1>
      <ul id="most">{Array.from({ length: most }, (_, at) => line('most', at))}</ul>
      <button type="button" onClick={() => setMost(most + PART)}>More of most</button>
      <button type="button" aria-expanded={turned.get('a') === true} onClick={() => setTurned(new Map(turned).set('a', turned.get('a') !== true))}>Group</button>
      {turned.get('a') === true && <ul id="group">{line('group', 1)}</ul>}
      <ul id="part">{Array.from({ length: parts.count }, (_, at) => line('part', at))}</ul>
      {parts.count > 0 && sessionStorage.getItem('hold') === null && <Late />}
      {!parts.isReading && parts.count < 70 && <button type="button" onClick={ask}>More parts</button>}
      {/* a board: its columns come late too, and it scrolls to the side */}
      <div id="board" data-keeps-place="board" style={{ width: 300, overflowX: 'auto' }}>{parts.count > 0 && <div style={{ width: 2000, height: 40 }}><ShellLink href={`${HOME}/SHOP-card`}>card</ShellLink></div>}</div>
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
      {path === HOME ? <List /> : path === '/o/acme/specs/SHOP/grows' ? <Grows /> : path.startsWith(HOME) ? <Item name={path.slice(HOME.length + 1)} /> : null}
      {/* a menu that stands behind the page in the document, and is there at once */}
      <aside data-keeps-place="foot"><ShellLink href={`${HOME}/SHOP-part35`}>Part seen last</ShellLink></aside>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { go: (address: string) => navigateShell(address) })
