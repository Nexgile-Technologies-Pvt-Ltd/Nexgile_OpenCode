/** A box that says what is missing when it is sent, and counts how often it was drawn (`use-said-of.ts`). */
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useSaidOf } from '../../use-said-of'

const made = { drawn: 0 }
Object.assign(window, { made })

function Box() {
  const [text, setText] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [said, say] = useSaidOf<string>([text, isBusy])
  useLayoutEffect(() => {
    made.drawn++
  })
  return (
    <main>
      <textarea aria-label="Words" value={text} onChange={(event) => setText(event.target.value)} />
      <button type="button" onClick={() => say(text === '' ? 'Write something first' : null)}>Send</button>
      <button type="button" onClick={() => setBusy(!isBusy)}>Busy</button>
      {said !== null && <p role="alert">{said}</p>}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Box />)
