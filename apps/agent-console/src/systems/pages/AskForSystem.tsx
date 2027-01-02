/** Somebody needs a system that the catalogue does not have: what works without it today, and the words of a request to take along. Nothing is sent from here. */
import { useEffect, useId, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { beginAt, letKeysScroll, openDialog } from '../../ui/open-dialog.ts'
import { Field } from '../../ui/PageField.tsx'

const TODAY = ['api', 'mcp', 'db', 'own', 'worker'] as const

/** `suggested`: what somebody has looked for and not found. */
export function AskForSystem({ suggested }: { suggested: string }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('connections.ask.title')}
      </Button>
      {isOpen && <Asking suggested={suggested} close={() => setOpen(false)} />}
    </>
  )
}

function Asking({ suggested, close }: { suggested: string; close(): void }) {
  const { t } = useTexts()
  const id = useId()
  const { voice } = useConsole()
  const dialog = useRef<HTMLDialogElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [system, setSystem] = useState(suggested)
  const [tasks, setTasks] = useState('')
  useEffect(() => {
    openDialog(dialog.current, voice)
    beginAt(dialog.current?.querySelector('input'), text.current!)
  }, [])
  useEffect(() => letKeysScroll(text.current!))
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={close} className="m-auto w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-3rem-2px)] flex-col">
        <h2 id={id} className="shrink-0 border-b border-subtle px-4 py-4 text-title break-words sm:px-6">
          {t('connections.ask.title')}
        </h2>
        <div ref={text} className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">
          <div>
            <p>{t('connections.ask.about')}</p>
            <ul className="mt-2 list-disc space-y-1 ps-5 text-label">
              {TODAY.map((one) => (
                <li key={one}>{t(`connections.ask.today.${one}`)}</li>
              ))}
            </ul>
          </div>
          <p>{t('connections.ask.write')}</p>
          <Field field="system" label={t('connections.ask.system')} error={null}>
            {(shared) => <input {...shared} maxLength={200} value={system} autoComplete="off" onChange={(event) => setSystem(event.target.value)} />}
          </Field>
          <Field field="tasks" label={t('connections.ask.tasks')} hint={t('connections.ask.tasks.hint')} error={null}>
            {(shared) => <textarea {...shared} rows={3} maxLength={2000} value={tasks} onChange={(event) => setTasks(event.target.value)} />}
          </Field>
          {system.trim() !== '' && (
            <CopyText
              text={t('connections.ask.text', { system: system.trim(), tasks: tasks.trim() || '…' })}
              name={t('connections.ask.text.title')}
              label={t('connections.ask.copy')}
              copied="connections.ask.copied"
              notCopied="connections.ask.copied.not"
              look="main"
            />
          )}
        </div>
        <div className="flex shrink-0 justify-end border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <Button onClick={() => dialog.current?.close()}>{t('reason.back')}</Button>
        </div>
      </div>
    </dialog>
  )
}
