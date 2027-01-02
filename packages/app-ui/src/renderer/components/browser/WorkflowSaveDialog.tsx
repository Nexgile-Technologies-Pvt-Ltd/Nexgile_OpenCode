/**
 * WorkflowSaveDialog — after recording a workflow in the browser (issue #76): name it, say what
 * it is for, drop any stray steps, and save it as a skill. Once saved, "Use in chat" puts the
 * skill in this session's message box so the agent repeats it.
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
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { toastWithUndo } from '@/lib/undo-toast'
import { useRegisterModal } from '@/context/ModalContext'
import { describeStep } from '../../../shared/browser-workflow-steps'
import type { RecordedStep, SaveWorkflowResult } from '../../../shared/types'

interface WorkflowSaveDialogProps {
  steps: RecordedStep[] | null
  defaultName: string
  sessionId: string
  onClose: () => void
  /** Undo after it was closed without saving: the same steps again. */
  onReopen: () => void
}

export function WorkflowSaveDialog({ steps: recordedSteps, defaultName, sessionId, onClose, onReopen }: WorkflowSaveDialogProps) {
  const { t } = useTranslation()
  const open = recordedSteps !== null
  const [name, setName] = React.useState(defaultName)
  const [description, setDescription] = React.useState('')
  const [steps, setSteps] = React.useState<RecordedStep[]>([])
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [saved, setSaved] = React.useState<SaveWorkflowResult | null>(null)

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
    setDescription('')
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
      setSaved(await window.electronAPI.browserWorkflow.save({ name: name.trim(), description: description.trim() || undefined, steps }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const useInChat = () => {
    if (!saved) return
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text: `[skill:${saved.slug}] `, sessionId } }))
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent className="sm:max-w-[560px]">
        {saved ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('browser.workflow.savedTitle')}</DialogTitle>
              <DialogDescription>{t('browser.workflow.savedDescription', { name: saved.name })}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>{t('common.done')}</Button>
              <Button variant="primary" onClick={useInChat}>{t('browser.workflow.useInChat')}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('browser.workflow.saveTitle')}</DialogTitle>
              <DialogDescription>{t('browser.workflow.saveDescription')}</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-medium">{t('browser.workflow.name')}</span>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  enterKeyHint="done"
                  onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
                  autoFocus
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-medium">{t('browser.workflow.purpose')}</span>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('browser.workflow.purposePlaceholder')}
                  rows={2}
                />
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
