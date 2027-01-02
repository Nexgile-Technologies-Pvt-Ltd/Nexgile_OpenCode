/**
 * A chat of a workspace whose last card asks something (`Start`, right above the message box), with the notices of the shared app, for `chat-toast.browser.test.ts`.
 * `?narrow`: the chat is as wide as a notice, as beside an open panel.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from '@/components/ui/sonner'
import { ThemeProvider } from '@/context/ThemeContext'
import { toast } from '@/lib/host-toast'

let notices = 0
const isNarrow = window.location.search === '?narrow'

function Page() {
  const [hasCard, setCard] = useState(true)
  const [started, setStarted] = useState(0)
  const chat = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { chat.current!.scrollTop = 10_000 }, [hasCard])
  return (
    <div style={{ marginInlineStart: 300, width: isNarrow ? 380 : undefined, height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <button type="button" style={{ height: 30 }} onClick={() => toast('The coordinator posted in the chat', { description: `hello-world ${(notices += 1)}`, action: { label: 'View', onClick: () => {} } })}>Notice</button>
      <div ref={chat} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 10 }}>
        <div style={{ height: 900 }}>An answer</div>
        {hasCard && <section><p>1. The table, 2. the route</p><button type="button" style={{ height: 30 }} onClick={() => { setStarted(started + 1); setCard(false) }}>Start</button></section>}
      </div>
      <div data-message-box="" style={{ height: 90, margin: 10, border: '1px solid' }}>Write to the coordinator</div>
      <output>{started}</output>
    </div>
  )
}

document.body.style.margin = '0'
document.documentElement.style.setProperty('--toast-anchor-left', '300px')
createRoot(document.getElementById('root')!).render(<ThemeProvider><Page /><Toaster /></ThemeProvider>)
