/**
 * Browser fixture of ../last-words.browser.test.ts: two buttons, one for each hook that sends, whose place the page takes away as it does when somebody
 * else was faster. `?when=`: `read` (the page reads itself again after the refusal), `late` (again, but after three seconds), `before` (it heard of it
 * before the answer came), `never`. `?silent`: what the session itself shows. `?said`: the page has its own words for it. `?form`: what sends is the form of the
 * dialog (`submission.ts`), and the person goes on to another page before the answer comes.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import ShellToaster from '../../../../notifications/ShellToaster'
import { navigateShell } from '../../../../shell/router'
import type { SpecsProblem } from '../../../specs-errors'
import { Submitter } from '../../../submission'
import { useSendOf } from '../../use-send'
import { useOneAction } from '../../useOneAction'

setupI18n([initReactI18next])
const query = new URLSearchParams(window.location.search)
const when = query.get('when') ?? 'never'
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const problemOf = (): SpecsProblem & { stale: boolean } => ({ key: 'specs.recovery.errors.active', stale: true, ...(query.has('silent') ? { silent: true } : {}) })
async function refused() {
  await wait(200)
  throw new Error('refused')
}
const form = new Submitter(refused)
async function sendForm() {
  setTimeout(() => navigateShell('/elsewhere'), 50)
  const outcome = await form.submit({})
  if (outcome.kind === 'failed') throw outcome.error
}
const act = query.has('form') ? sendForm : refused

interface PlaceProps {
  onGone(): void
  onClose(): void
}
const gone = (onGone: () => void) => {
  if (when === 'read') setTimeout(onGone, 100)
  if (when === 'late') setTimeout(onGone, 3_000)
}

function Line({ problem, onClose }: { problem: SpecsProblem | null; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <>
      {problem && !problem.silent && <p role="alert">{t(problem.key)}</p>}
      <button type="button" onClick={onClose}>Close</button>
    </>
  )
}
function Sends({ onGone, onClose }: PlaceProps) {
  const { problem, send } = useSendOf(problemOf, () => gone(onGone), query.has('said') ? { isSaid: () => true } : {})
  return <section aria-label="Sends"><button type="button" onClick={() => void send(act)}>Press</button><Line problem={problem} onClose={onClose} /></section>
}
function Acts({ onGone, onClose }: PlaceProps) {
  const { problem, run } = useOneAction(() => {
    gone(onGone)
    return problemOf()
  })
  return <section aria-label="Acts"><button type="button" onClick={() => void run(act)}>Press</button><Line problem={problem} onClose={onClose} /></section>
}

function Page() {
  const [there, setThere] = useState({ sends: true, acts: true })
  const without = (name: 'sends' | 'acts') => () => setThere((now) => ({ ...now, [name]: false }))
  const before = (name: 'sends' | 'acts') => () => void (when === 'before' && setTimeout(without(name), 50))
  return (
    <main>
      <h1>The run</h1>
      {there.sends && <div onClick={before('sends')}><Sends onGone={without('sends')} onClose={without('sends')} /></div>}
      {there.acts && <div onClick={before('acts')}><Acts onGone={without('acts')} onClose={without('acts')} /></div>}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<><Page /><ShellToaster /></>)
