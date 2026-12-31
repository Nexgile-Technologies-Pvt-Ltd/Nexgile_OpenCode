/** "Raise for today" (AUT-5): more runs in an hour and in a day, and more money for the month, until midnight. Then the limits of the task hold again. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { raiseOffered, type TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRegisterModal } from '@/context/ModalContext'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { fieldText, raisedOf, RAISED_NUMBERS, readField, type RaisedNumber } from './task-limit-fields'
import { LimitField, Problem } from './TaskLimitsPart'

export interface RaiseForTodayProps {
  workspaceId: string
  taskId: string
  view: TaskLimitsView
  /** Starts were skipped: they do not come back by themselves. */
  hasSkipped: boolean
  /** The page lists the messages that came in, where a skipped one is started again. */
  hasMessages: boolean
  onRaised(view: TaskLimitsView): void
  onClose(): void
}

export function RaiseForToday({ workspaceId, taskId, view, hasSkipped, hasMessages, onRaised, onClose }: RaiseForTodayProps) {
  const { t } = useTranslation()
  const { limits, timeZone } = view
  /** Without a limit there is nothing to raise. */
  const names = RAISED_NUMBERS.filter(name => limits[name] !== null)
  const [texts, setTexts] = useState<Record<RaisedNumber, string>>(() => {
    const offered = raiseOffered(limits, view.use.month.usd)
    const text = (name: RaisedNumber) => fieldText(name, view.raised?.[name] !== undefined ? view.raised[name] : offered[name])
    return { perHour: text('perHour'), perDay: text('perDay'), monthUsd: text('monthUsd') }
  })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef(false)
  const close = () => {
    if (!running.current) onClose()
  }
  useRegisterModal(true, close)

  const problems = Object.fromEntries(names.flatMap(name => {
    const read = readField(name, texts[name])
    return 'problem' in read ? [[name, read.problem]] : []
  }))
  const raised = raisedOf(limits, texts)
  const submit = async () => {
    if (running.current || Object.keys(problems).length > 0) return
    if (!raised) return setProblem(t('automations.limits.raiseDialog.nothing'))
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onRaised(await window.electronAPI.raiseTaskLimits(workspaceId, taskId, raised))
    } catch (error) {
      setProblem(t('automations.limits.notSaved', { reason: ipcErrorMessage(error) }))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-md" data-testid="raise-for-today">
        <form className="contents" noValidate onSubmit={event => { event.preventDefault(); void submit() }}>
          <DialogHeader>
            <DialogTitle>{t('automations.limits.raise')}</DialogTitle>
            <DialogDescription>{t('automations.limits.raiseDialog.text', { zone: timeZone.replaceAll('_', ' ') })}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {names.length === 0 && <p className="text-label text-secondary">{t('automations.limits.raiseDialog.noLimits')}</p>}
            <div className="flex flex-col gap-3">
              {names.map(name => (
                <LimitField key={name} name={name} value={limits[name]} text={texts[name]} used={t('automations.limits.raiseDialog.otherwise', { value: fieldText(name, limits[name]) })} problem={problems[name]} busy={busy} onType={text => { setProblem(null); setTexts(before => ({ ...before, [name]: text })) }} />
              ))}
            </div>
            {hasSkipped && <p className="text-label-sm text-secondary">{t(hasMessages ? 'automations.limits.raiseDialog.skippedMessages' : 'automations.limits.raiseDialog.skipped')}</p>}
            {limits.runUsd !== null && <p className="text-label-sm text-secondary">{t('automations.limits.raiseDialog.oneRun')}</p>}
            {problem && <Problem>{problem}</Problem>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" disabled={busy || names.length === 0} aria-busy={busy || undefined} data-testid="raise-for-today-save">{t(busy ? 'automations.limits.saving' : 'automations.limits.raise')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
