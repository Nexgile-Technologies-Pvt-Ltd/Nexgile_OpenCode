/** The dialogs and buttons of Cowork whose press may be a wrong one, for `wrong-click.browser.test.ts`. */
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RecordedStep } from '@nexgile/shared/browser-workflow/types'
import { WorkflowSaveDialog } from '@/components/browser/WorkflowSaveDialog'
import { PageCommentControls, useHeldPageComments } from '@/components/deliverables/PageComments'
import { ConfirmDialogHost } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { AppShellProvider, type AppShellContextType } from '@/context/AppShellContext'
import { ModalProvider, useModalRegistry, useRegisterModal } from '@/context/ModalContext'
import { useKeptWords, useWordsMovedToChat } from '@/hooks/useKeptWords'
import { DRAFTS_LOADED_EVENT } from '@/lib/drafts'
import { reviewCommentStore } from '@/lib/markdown-review'
import ShellToaster from '../../../notifications/ShellToaster'

setupI18n([initReactI18next])

const STEPS: RecordedStep[] = [
  { type: 'navigate', url: 'https://shop.example.test/', at: 1 },
  { type: 'key', key: 'Enter', at: 2 },
]
const FILE = '/workspace/report.html'

function Goal() {
  const [isOpen, setOpen] = useState(false)
  const [words, setWords] = useState('')
  const [saved, setSaved] = useState('')
  useRegisterModal(isOpen, () => setOpen(false))
  return (
    <>
      <button type="button" onClick={() => { setWords(''); setOpen(true) }}>New goal</button>
      <output data-open={isOpen}>{saved}</output>
      <Dialog open={isOpen} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Goal</DialogTitle>
          <input type="search" aria-label="Find a number" />
          <textarea aria-label="What should be true" value={words} onChange={(event) => setWords(event.target.value)} />
          <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" onClick={() => { setSaved(words); setOpen(false) }}>Save</button>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Recording() {
  const [steps, setSteps] = useState<RecordedStep[] | null>(null)
  return (
    <>
      <button type="button" onClick={() => setSteps([...STEPS])}>Stop recording</button>
      <WorkflowSaveDialog steps={steps} defaultName="Order a book" sessionId="chat-1" onClose={() => setSteps(null)} onReopen={() => setSteps(steps)} />
    </>
  )
}

function Review() {
  const held = useHeldPageComments(FILE)
  const write = (note: string) => reviewCommentStore.set(FILE, [...reviewCommentStore.get(FILE), { id: note, quote: 'Total', occurrence: 0, note, createdAt: 1 }])
  return (
    <>
      <button type="button" onClick={() => write(`note ${held.length + 1}`)}>Write a comment</button>
      <PageCommentControls filePath={FILE} active={false} onToggle={() => {}} onSendToAgent={() => {}} />
      <p data-held="">{held.map(({ note }) => note).join(', ')}</p>
    </>
  )
}

const drafts = new Map<string, string>()
const shell = {
  getDraft: (key: string) => drafts.get(key) ?? '',
  onInputChange: (key: string, words: string) => void (words ? drafts.set(key, words) : drafts.delete(key)),
} as unknown as AppShellContextType
/** The server's drafts come a moment after a page that was loaded anew. */
;(window as unknown as { load: (kept: Record<string, string>) => void }).load = (kept) => {
  for (const [key, words] of Object.entries(kept)) drafts.set(key, words)
  window.dispatchEvent(new Event(DRAFTS_LOADED_EVENT))
}

function BeforeTheChat() {
  const [words, setWords] = useKeptWords('thread:t1')
  return <textarea aria-label="Add to the task" value={words} onChange={(event) => setWords(event.target.value)} />
}

function TheChat() {
  const [words, setWords] = useState(() => drafts.get('chat-1') ?? '')
  useEffect(() => {
    const restore = (event: Event) => setWords((event as CustomEvent<{ text: string }>).detail.text)
    window.addEventListener('craft:restore-input', restore)
    return () => window.removeEventListener('craft:restore-input', restore)
  }, [])
  return <textarea aria-label="Message" value={words} onChange={(event) => setWords(event.target.value)} />
}

function TheThreadsChat() {
  useWordsMovedToChat('thread:t1', 'chat-1')
  return <TheChat />
}

function Thread() {
  const [shown, setShown] = useState<'none' | 'waiting' | 'started'>('none')
  return (
    <AppShellProvider value={shell}>
      <button type="button" onClick={() => setShown('none')}>Another thread</button>
      <button type="button" onClick={() => setShown('waiting')}>The thread</button>
      <button type="button" onClick={() => setShown('started')}>It starts</button>
      {shown === 'waiting' && <BeforeTheChat />}
      {shown === 'started' && <TheThreadsChat />}
    </AppShellProvider>
  )
}

/** The key that closes the window closes the dialog on top first. */
function CloseKey() {
  const { closeTopModal } = useModalRegistry()
  ;(window as unknown as { closeTop: () => void }).closeTop = () => { closeTopModal() }
  return null
}

createRoot(document.getElementById('root')!).render(
  <ModalProvider><Goal /><Recording /><Review /><Thread /><CloseKey /><ConfirmDialogHost /><ShellToaster /></ModalProvider>,
)
