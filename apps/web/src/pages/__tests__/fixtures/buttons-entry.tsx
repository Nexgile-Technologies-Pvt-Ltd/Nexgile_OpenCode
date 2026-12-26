/** Browser fixture of ../locked-button.browser.test.ts: a form whose button waits for new words, and buttons that the test locks by itself. */
import { type ComponentProps, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { installFocusAfterLock, isFocusLost } from '@nexgile/ui/focus-soon'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../page-parts'

const seen: string[] = []
const did = (what: string) => () => void seen.push(what)
type Locks = Record<'yes' | 'no' | 'danger', boolean>

function Page() {
  const [words, setWords] = useState('Hello')
  const [busy, setBusy] = useState(false)
  const [locks, setLocks] = useState<Locks>({ yes: false, no: false, danger: false })
  const [isThere, setThere] = useState(true)
  Object.assign(window, {
    seen, isFocusLost,
    lock: (more: Partial<Locks>) => flushSync(() => setLocks((now) => ({ ...now, ...more }))),
    /** The answer of the server: the field is empty then. */
    answer: () => flushSync(() => { setBusy(false); setWords('') }),
    take: () => flushSync(() => setThere(false)),
  })
  const shared = (name: keyof Locks): ComponentProps<typeof PrimaryButton> => ({ id: name, disabled: locks[name], onClick: did(name), children: name })
  return (
    <main onClick={did('main')}>
      <form onSubmit={(event) => { event.preventDefault(); seen.push('sent'); setBusy(true) }}>
        <input id="words" value={words} onChange={(event) => setWords(event.target.value)} />
        <PrimaryButton id="send" type="submit" disabled={busy || words === ''}>Send</PrimaryButton>
      </form>
      <PrimaryButton {...shared('yes')} aria-describedby="words" />
      {isThere && <SecondaryButton {...shared('no')} aria-disabled={locks.no} />}
      <DangerButton {...shared('danger')} />
    </main>
  )
}

installFocusAfterLock()
createRoot(document.getElementById('root')!).render(<Page />)
