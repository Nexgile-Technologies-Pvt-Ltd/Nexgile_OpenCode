/** Browser fixture of ../closed-typing.browser.test.ts: two forms that close by their own buttons, by a key, and without the person, and a title that is stored and closes when it is left. */
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { STUDIO_UNSENT_PREFIX } from '../../../security/clear-browser-data'
import { giveBack, watchClosed } from '../../closed-typing'
import { typedNow, watchTyping } from '../../kept-typing'
import { noteAnswer, noteAsked } from '../../refused-request'
import { navigateShell } from '../../router'

/** `keeps`: its words are there again at the next visit of the page, as those of a comment are. */
function Form({ name, keeps, onClose }: { name: string; keeps: boolean; onClose(): void }) {
  // As a form does that keeps what its person typed and did not send (`studio/unsent.ts`)
  const [text, setText] = useState(() => (JSON.parse(sessionStorage.getItem(`${STUDIO_UNSENT_PREFIX}olivia.${name}`) ?? 'null') as { is?: string } | null)?.is ?? '')
  const [busy, setBusy] = useState(false)
  /** Its button waits for the answer, its field does not. */
  const [isOpen, setOpen] = useState(false)
  /** The server answers a moment later: `status`. */
  const send = (status: number) => {
    setBusy(true)
    setTimeout(() => {
      noteAnswer('POST', status)
      onClose()
    }, 200)
  }
  /** The server answers when the test says so: `answer(status)`. */
  const sendOpen = () => {
    setOpen(true)
    Object.assign(window, { answer: (status: number) => { noteAnswer('POST', status); onClose() } })
  }
  /** The page hears what a colleague did before it has the answer, which comes when the test says so: `answerLate(status)`. */
  const sendSlowly = () => {
    setBusy(true)
    const asked = noteAsked('POST')
    Object.assign(window, { answerLate: (status: number) => noteAnswer('POST', status, asked) })
  }
  return (
    <form id={name} onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <label>{`Reason of ${name}`} <textarea id={`${name}-text`} readOnly={busy} value={text} onChange={(event) => setText(event.target.value)} {...(keeps ? { 'data-keeps-itself': 'page' } : {})} /></label>
      <label>Key <input id={`${name}-key`} data-is-secret="" /></label>
      <button type="button" id={`${name}-send`} onClick={() => send(200)}>Send</button>
      <button type="button" id={`${name}-open`} disabled={isOpen} onClick={sendOpen}>Send, with a field that is not locked</button>
      <button type="button" id={`${name}-slowly`} onClick={sendSlowly}>Send, and the answer takes its time</button>
      <button type="button" id={`${name}-cancel`} onClick={onClose}>Cancel</button>
      <button type="button" id={`${name}-late`} onClick={() => send(409)}>Send, when somebody was faster</button>
    </form>
  )
}

/** `isShown`: the page says the new title at once; without it the title is on its way. */
function Title({ isShown }: { isShown: boolean }) {
  const [text, setText] = useState('')
  const [isOpen, setOpen] = useState(true)
  return isOpen ? <input id="title" aria-label="Title" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => setOpen(false)} /> : <h1 id="title-shown">{isShown ? text : 'On its way'}</h1>
}

function Gone({ name }: { name: string }) {
  const [typed] = useState(() => typedNow(true, (field) => field.closest('form')?.id === name))
  return <p id="told">{typed.map(({ text }) => text).join()}</p>
}

function Page() {
  const [forms, setForms] = useState(['first', 'second'])
  const [title, setTitle] = useState<'shown' | 'waits' | null>(null)
  const [keeps, setKeeps] = useState(false)
  useEffect(() => {
    Object.assign(window, { setTitle, setKeeps, close: (name: string) => setForms((now) => now.filter((one) => one !== name)), tell: (name: string) => setForms((now) => now.map((one) => (one === name ? `gone:${name}` : one))) })
  }, [])
  return (
    <>
      {title && <Title isShown={title === 'shown'} />}
      {forms.map((name) => (name.startsWith('gone:') ? <Gone key={name} name={name.slice(5)} /> : <Form key={name} name={name} keeps={keeps} onClose={() => setForms((now) => now.filter((one) => one !== name))} />))}
    </>
  )
}
navigateShell('/o/acme/specs/SHOP/differences?sheet=difference:4')
watchTyping()
const gone: unknown[] = []
Object.assign(window, { gone, giveBack })
watchClosed((page, fields) => gone.push({ page, fields }), 'olivia')
createRoot(document.getElementById('root')!).render(<Page />)
