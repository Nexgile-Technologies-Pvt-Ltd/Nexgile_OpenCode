/** A page with the box of an agent's chat at the lower right, closed at first, for `toast-place.browser.test.ts` and `toast-time.browser.test.ts`. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from '@/lib/host-toast'
import ShellToaster from '../../ShellToaster'

function Page() {
  const [isOpen, setIsOpen] = useState(false)
  const [sent, setSent] = useState(0)
  const [seen, setSeen] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setIsOpen(!isOpen)}>Agent</button>
      <button type="button" onClick={() => toast('Work item assigned to you', { description: 'SHOP-4' })}>Notice</button>
      <button type="button" onClick={() => toast('Mia answered', { description: 'Why so long?', action: { label: 'View', onClick: () => setSeen(seen + 1) } })}>Answer</button>
      <button type="button" onClick={() => toast.error('The work item could not be saved.')}>Trouble</button>
      <form data-chat-form="" hidden={!isOpen} style={{ position: 'fixed', right: 0, bottom: 0, width: 'min(360px, 100%)', height: 200 }} onSubmit={(event) => { event.preventDefault(); setSent(sent + 1) }}>
        <textarea aria-label="Question" />
        <button type="submit" style={{ position: 'absolute', right: 20, bottom: 40 }}>Send</button>
      </form>
      <output>{sent}</output>
      <p data-seen="">{seen}</p>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<><Page /><ShellToaster /></>)
