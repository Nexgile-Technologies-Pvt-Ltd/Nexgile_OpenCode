/**
 * JourneySaveDialog — after Record test in the browser (BRW-09): name the test, drop any stray
 * steps, and save it as a Playwright journey in the chat's e2e folder. Passwords were never
 * recorded; the test reads them from `E2E_` variables. Once saved, "Rerun in chat" asks the agent
 * to rerun it with `run_journeys`.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { toastWithUndo } from '@/lib/undo-toast'
import { useRegisterModal } from '@/context/ModalContext'
import { describeStep } from '../../../shared/browser-workflow-steps'
import { journeyFileName, recordedOrigin } from '../../../shared/browser-journey-test'
import type { RecordedStep, SaveJourneyTestResult } from '../../../shared/types'

interface JourneySaveDialogProps {
  steps: RecordedStep[] | null
  defaultName: string
  sessionId: string
  onClose: () => void
  /** Undo after it was closed without saving: the same steps again. */
  onReopen: () => void
}

export function JourneySaveDialog({ steps: recordedSteps, defaultName, sessionId, onClose, onReopen }: JourneySaveDialogProps) {
  const { t } = useTranslation()
  const open = recordedSteps !== null
  const [name, setName] = React.useState(defaultName)
  const [steps, setSteps] = React.useState<RecordedStep[]>([])
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [saved, setSaved] = React.useState<SaveJourneyTestResult | null>(null)

  // Discard, Escape, ✕ or a click beside it: nobody can record the same again, so Undo opens it as it was
  const close = () => {
    onClose()
    if (!saved && steps.length > 0) toastWithUndo(t('browser.workflow.discarded'), onReopen, { id: 'browser-recording' })
  }
  useRegisterModal(open, close)

  // A new recording: start over. The same one again after Undo: the name and the steps stay as they were left
  const shownRef = React.useRef<RecordedStep[] | null>(null)
  React.useEffect(() => {
    if (!recordedSteps || shownRef.current === recordedSteps) return
    shownRef.current = recordedSteps
    setName(defaultName)
    setSteps(recordedSteps)
    setSaving(false)
    setError(null)
    setSaved(null)
  }, [recordedSteps, defaultName])

  const canSave = !saving && name.trim().length > 0 && steps.length > 0

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      setSaved(await window.electronAPI.browserWorkflow.saveTest({ sessionId, name: name.trim(), steps }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const rerunInChat = () => {
    if (!saved) return
    // Without the address the agent had to ask for it, or guess: the file names pages without their host
    const address = recordedOrigin(steps)
    const text = address
      ? t('browser.journey.rerunPromptAt', { file: saved.relative, address })
      : t('browser.journey.rerunPrompt', { file: saved.relative })
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId } }))
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent className="sm:max-w-[560px]">
        {saved ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('browser.journey.savedTitle')}</DialogTitle>
              <DialogDescription>
                {t('browser.journey.savedDescription', { file: saved.relative, count: saved.stepCount })}
                {saved.variables.length > 0 && ` ${t('browser.journey.variables', { variables: saved.variables.join(', ') })}`}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>{t('common.done')}</Button>
              <Button variant="primary" onClick={rerunInChat}>{t('browser.journey.rerunInChat')}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('browser.journey.saveTitle')}</DialogTitle>
              <DialogDescription>{t('browser.journey.saveDescription')}</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-medium">{t('browser.journey.name')}</span>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  enterKeyHint="done"
                  onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
                  autoFocus
                />
                <span className="text-label text-secondary">{t('browser.journey.fileHint', { file: `e2e/${journeyFileName(name)}` })}</span>
              </label>
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="text-label font-medium">{t('browser.workflow.steps')}</span>
                {steps.length === 0 ? (
                  <p className="text-label text-secondary">{t('browser.workflow.noSteps')}</p>
                ) : (
                  <ol aria-label={t('browser.workflow.steps')} className="max-h-64 overflow-y-auto rounded-md border border-subtle">
                    {steps.map((step, index) => (
                      <li key={`${index}-${step.at}`} className="group flex items-start gap-2 border-b border-subtle px-2.5 py-1.5 text-label last:border-b-0">
                        <span className="w-5 shrink-0 text-right tabular-nums text-tertiary">{index + 1}.</span>
                        <span className="min-w-0 flex-1 break-words">{describeStep(step, { hints: false })}</span>
                        <button
                          type="button"
                          aria-label={t('browser.workflow.removeStep', { number: index + 1 })}
                          onClick={() => setSteps(prev => prev.filter((_, i) => i !== index))}
                          className="flex size-5 shrink-0 items-center justify-center rounded text-tertiary opacity-0 hover:bg-fill-hover hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <X className="size-3.5" />
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
              {error && <p role="alert" className="text-label text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={close}>{t('browser.workflow.discard')}</Button>
              <Button variant="primary" onClick={() => { void save() }} disabled={!canSave}>{t('common.save')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
