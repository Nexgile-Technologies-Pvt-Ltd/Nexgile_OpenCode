/** Browser fixture of ../lead-to-fault.browser.test.ts: a dialog that asks for a choice, for a name and for a reason, and says which are missing. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installRefusedField } from '@nexgile/ui/refused-field'
import { SettingsDialog } from '../../components/SettingsDialog'

/** `own`: the dialog itself leads to its choices, which carry no mark, as the decision of a change request does. */
function Decide({ own }: { own: boolean }) {
  const [choice, setChoice] = useState('')
  const [name, setName] = useState('')
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  return (
    <SettingsDialog
      title="Decide"
      onClose={() => {}}
      onSubmit={() => {
        setTried(true)
        if (own && !choice) document.getElementById('accept')?.focus()
      }}
      actions={<button type="submit" id="save">Save</button>}
    >
      {own && <label><input type="radio" id="accept" checked={choice === 'accept'} onChange={() => setChoice('accept')} /> Accept</label>}
      <label>Name <input id="name" value={name} aria-invalid={(tried && !name) || undefined} onChange={(event) => setName(event.target.value)} /></label>
      <label>Reason <textarea id="reason" value={reason} aria-invalid={(tried && !reason) || undefined} aria-describedby="reason-hint reason-problem" onChange={(event) => setReason(event.target.value)} /></label>
      <p id="reason-hint">For whoever reads it later.</p>
      {tried && !reason && <p id="reason-problem">Say why.</p>}
    </SettingsDialog>
  )
}

function App() {
  const [open, setOpen] = useState<'' | 'own' | 'marks'>('')
  return (
    <>
      <button type="button" id="open-own" onClick={() => setOpen('own')}>With choices</button>
      <button type="button" id="open-marks" onClick={() => setOpen('marks')}>Without choices</button>
      {open && <Decide own={open === 'own'} />}
    </>
  )
}

// as the app does when it starts (main.tsx)
installRefusedField()
createRoot(document.getElementById('root')!).render(<App />)
