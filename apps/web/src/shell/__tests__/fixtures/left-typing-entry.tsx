/** Browser fixture of ../left-typing.browser.test.ts: a page with a comment, a list whose rows open the same dialog, a menu with such an entry, and a side sheet. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { watchTyping } from '../../kept-typing'
import { useLeftTyping } from '../../left-typing'
import { navigateShell, useShellPath, useShellSearch } from '../../router'
import { ShellLink } from '../../ShellLink'

function Decline({ row, onClose }: { row: string; onClose(): void }) {
  const [reason, setReason] = useState('')
  const [key, setKey] = useState('')
  return (
    <SettingsDialog title="Decline" description={row === 'Rounding' ? 'It is about money.' : undefined} actions={<button type="button" id="cancel" onClick={onClose}>Cancel</button>} onClose={onClose}>
      <label>Reason <textarea id="reason" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label>Key <textarea id="key" data-is-secret="" value={key} onChange={(event) => setKey(event.target.value)} /></label>
    </SettingsDialog>
  )
}

function Comment() {
  const [text, setText] = useState('')
  return <label>Comment <textarea id="comment" value={text} onChange={(event) => setText(event.target.value)} /></label>
}

function List() {
  const [open, setOpen] = useState<string | null>(null)
  const sheet = new URLSearchParams(useShellSearch()).get('sheet')
  return (
    <>
      {['Basket', 'Voucher', 'Rounding'].map((row) => (
        <div key={row}>
          {row} <button type="button" id={`decline-${row}`} onClick={() => setOpen(row)}>Decline</button>
          <button type="button" id={`more-${row}`} aria-label={`More of ${row}`}>…</button>
          {/* As Radix does it: the menu is named by its button */}
          <div role="menu" aria-labelledby={`more-${row}`}><div role="menuitem" tabIndex={-1} id={`entry-${row}`} onClick={() => setOpen(row)}>Decline this one</div></div>
        </div>
      ))}
      <button type="button" id="new" onClick={() => setOpen('new')}>New reason</button>
      {open && <Decline row={open} onClose={() => setOpen(null)} />}
      {sheet && <section key={sheet} aria-label={sheet}><Comment /></section>}
    </>
  )
}

function Page() {
  const path = useShellPath()
  useLeftTyping('olivia')
  return (
    <>
      <ShellLink href="/o/acme/specs/list" id="to-list">List</ShellLink>
      <ShellLink href="/o/acme/specs/other" id="to-other">Other</ShellLink>
      {path === '/o/acme/specs/list' && <List />}
    </>
  )
}
watchTyping()
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { go: (path: string) => navigateShell(path) })
