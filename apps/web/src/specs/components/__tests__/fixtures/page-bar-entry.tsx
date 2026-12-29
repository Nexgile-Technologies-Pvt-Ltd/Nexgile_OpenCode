/** Browser fixture of ../page-bar.browser.test.ts: one page bar in a box whose width and contents the test sets. */
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { Archive, History, Link2, Search, Sparkles } from 'lucide-react'
import { setupI18n } from '@nexgile/shared/i18n'
import { usePageHeadingFocus } from '../../../../shell/page-heading'
import { useShellPath } from '../../../../shell/router'
import { PageBar } from '../../PageBar'

export interface PageBarPage {
  /** Every action that ran, in order. */
  ran: string[]
  set(next: Partial<Shown>): void
}

interface Shown {
  width: number
  title: string
  state: string | null
  fact: string | null
  people: number
  /** The names of the first of them. */
  names?: string[]
  buttons: number
  hasMenu: boolean
  /** So many more entries in a group of their own. */
  many: number
  /** The page's own heading stands in its text, not in the bar. */
  namedInText: boolean
  /** Another number is another name in the place of this one. */
  name: number
  /** Another number is another bar in the place of this one. */
  bar: number
  /** With an entry that puts another bar in the place of this one. */
  leadsOn: boolean
}

const page = window as unknown as PageBarPage
page.ran = []
const run = (name: string) => () => void page.ran.push(name)

setupI18n([initReactI18next])

/** The name over the text, which takes the focus when it arrives, as the one of a document does. */
function Name() {
  return <h1 ref={usePageHeadingFocus()} tabIndex={-1} data-names-page="">Checkout</h1>
}

function Fixture() {
  const [shown, setShown] = useState<Shown>({ width: 1200, title: 'Checkout with saved cards', state: 'Draft', fact: 'Version 3, changed two days ago', people: 2, buttons: 2, hasMenu: true, many: 0, namedInText: false, name: 1, bar: 1, leadsOn: false })
  const menuOpen = useRef(false)
  const path = useShellPath()
  page.set = next => flushSync(() => setShown(before => ({ ...before, ...next })))
  return (
    <div id="box" style={{ width: shown.width }}>
      {shown.namedInText && <Name key={`name ${shown.name} ${path}`} />}
      <PageBar
        key={`bar ${shown.bar} ${path}`}
        menuOpen={menuOpen}
        title={shown.title}
        isHeading={!shown.namedInText}
        state={shown.state ? { label: shown.state } : null}
        fact={shown.fact}
        people={Array.from({ length: shown.people }, (_, index) => ({ id: `u${index}`, name: shown.names?.[index] ?? `Person ${index + 1}`, self: index === 0 }))}
        actions={[
          shown.buttons > 0 && { id: 'approve', label: 'Ask for approval', primary: true, onSelect: run('approve') },
          shown.buttons > 1 && { id: 'agent', label: 'Ask the agent', icon: Sparkles, shortcut: 'Alt+J', onSelect: run('agent') },
        ]}
        menu={shown.hasMenu ? [
          { id: 'go', label: 'Go to', entries: [{ id: 'history', label: 'History', icon: History, href: '/history' }, { id: 'search', label: 'Search', icon: Search, onSelect: run('search') }] },
          { id: 'this', label: 'This page', entries: [
            { id: 'link', label: 'Copy link', also: 'share, address, insert elsewhere', icon: Link2, onSelect: run('link') },
            shown.leadsOn && { id: 'next', label: 'Next page', onSelect: () => setShown(before => ({ ...before, bar: before.bar + 1 })) },
            { id: 'watch', label: 'Watch', also: 'look at it, follow', checked: true, onSelect: run('watch') },
            { id: 'archive', label: 'Archive', icon: Archive, danger: true, notNow: 'Only an admin can do this', onSelect: run('archive') },
          ] },
          { id: 'many', label: 'Add to the text', entries: Array.from({ length: shown.many }, (_, index) => ({ id: `add-${index + 1}`, label: `Insert part ${index + 1}`, onSelect: run(`add-${index + 1}`) })) },
        ] : []}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
