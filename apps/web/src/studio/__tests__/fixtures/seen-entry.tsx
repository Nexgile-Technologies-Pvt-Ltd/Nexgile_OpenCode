/** A form as those of Studio (`seen.ts`): its page reads itself again when `#read` is pressed, and somebody else changes what stands there with `change`. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PlatformApiError } from '@nexgile/platform-client'
import { useSeen } from '../../seen'

declare global {
  interface Window {
    sent: number[]
    change(over: { name?: string; looks?: number }): void
  }
}
let there = { version: 1, name: 'Europe', looks: 0 }
window.sent = []
window.change = (over) => { there = { ...there, ...over, version: there.version + 1 } }
async function save(version: number, isAway: boolean): Promise<void> {
  window.sent.push(version)
  if (isAway) throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'no', details: { reason: 'away' } })
  if (version !== there.version) throw new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason: 'changed' } })
  there = { ...there, version: there.version + 1 }
}

type There = typeof there
function Form({ first }: { first: There | null | undefined }) {
  const [now, setNow] = useState(first)
  const [isHeld, setHeld] = useState(true)
  const [said, setSaid] = useState('')
  const [seen, orTold] = useSeen(now, (one) => one?.name, isHeld)
  const press = (isAway: boolean) => void orTold(save(seen?.version ?? 0, isAway)).then(() => setSaid('saved'), () => setSaid('refused'))
  return (
    <main>
      <p id="seen">{seen ? `${seen.name} ${seen.version}` : String(seen)}</p>
      <p id="said">{said}</p>
      <button id="read" onClick={() => setNow(there)}>Read</button>
      <button id="hold" onClick={() => setHeld(!isHeld)}>Hold</button>
      <button id="save" onClick={() => press(false)}>Save</button>
      <button id="away" onClick={() => press(true)}>Save, away</button>
    </main>
  )
}
/** `#late`: the form is open before its page has read anything, as after a reload of an address that opens it. `#none`: what it read is that there is nothing. */
function App() {
  const [from, setFrom] = useState<'there' | 'late' | 'none'>('there')
  const first = { there, late: undefined, none: null }[from]
  return <><button id="late" onClick={() => setFrom('late')}>Late</button><button id="none" onClick={() => setFrom('none')}>None</button><Form key={from} first={first} /></>
}
createRoot(document.getElementById('root')!).render(<App />)
