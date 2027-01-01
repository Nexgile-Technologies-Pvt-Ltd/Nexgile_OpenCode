/** Small parts that the address of a task and the list of what came in share (AUT-1). They stand in the shared app's page, so they are made of its parts. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRegisterModal } from '@/context/ModalContext'
import type { AgentsProblem } from '../agents/agents-errors'
import { taskProblem, type Tone } from './task-words'

const TONES: Readonly<Record<Tone, string>> = {
  success: 'bg-success-tint text-success',
  warning: 'bg-info-tint text-info',
  destructive: 'bg-destructive-tint text-destructive',
  accent: 'bg-accent-tint text-accent',
  default: 'bg-fill-hover text-secondary',
}

export function StateChip({ tone, children, ...rest }: { tone: Tone; children: ReactNode } & { [data: `data-${string}`]: string }) {
  return (
    <span className={`inline-flex min-h-5 max-w-full items-center rounded-xs px-1.5 text-label-sm font-medium ${TONES[tone]}`} {...rest}>
      {children}
    </span>
  )
}

export function Problem({ problem }: { problem: AgentsProblem | null }) {
  const { t } = useTranslation()
  if (!problem || problem.silent) return null
  return (
    <p role="alert" className="flex items-start gap-2 text-label-sm text-destructive" data-task-problem="">
      <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{t(problem.key, problem.values)}</span>
    </p>
  )
}

/** One change at a time: a second press while the first is under way does nothing. */
export function useChange(): { busy: boolean; problem: AgentsProblem | null; run(work: () => Promise<void>, onFailed?: (error: unknown) => void): Promise<void>; clear(): void } {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const running = useRef(false)
  return {
    busy,
    problem,
    clear: () => setProblem(null),
    run: async (work, onFailed) => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setProblem(null)
      try {
        await work()
      } catch (error) {
        setProblem(taskProblem(error))
        onFailed?.(error)
      } finally {
        running.current = false
        setBusy(false)
      }
    },
  }
}

export interface FormDialogProps {
  name: string
  title: string
  description?: string
  saveLabel: string
  busyLabel: string
  cancelLabel?: string
  busy: boolean
  /** What is chosen cannot be saved yet. */
  cannotSave?: boolean
  danger?: boolean
  problem: AgentsProblem | null
  onSave(): void
  onClose(): void
  /** Another button, before Cancel. */
  more?: ReactNode
  /** A selector: what has the focus when it opens, in place of its first field. */
  focusOn?: string
  children?: ReactNode
}

/** A dialog with one thing to save: Enter saves, Escape and Cancel close it, and neither does while it is being saved. */
export function FormDialog({ name, title, description, saveLabel, busyLabel, cancelLabel, busy, cannotSave = false, danger = false, problem, onSave, onClose, more, focusOn, children }: FormDialogProps) {
  const { t } = useTranslation()
  const close = () => {
    if (!busy) onClose()
  }
  useRegisterModal(true, close)
  const end = useRef<HTMLDivElement>(null)
  // a long form is scrolled: what went wrong stands at its end, and has to be seen
  useEffect(() => {
    if (problem) end.current?.scrollIntoView({ block: 'nearest' })
  }, [problem])
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        scrollBody
        className="max-h-[85vh] sm:max-w-xl"
        data-task-dialog={name}
        onOpenAutoFocus={(event) => {
          const at = focusOn ? (event.target as HTMLElement).querySelector<HTMLElement>(focusOn) : null
          if (!at) return
          event.preventDefault()
          at.focus()
        }}
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && !cannotSave) onSave()
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <DialogBody>
            {children}
            <div ref={end} className="scroll-my-4 empty:hidden"><Problem problem={problem} /></div>
          </DialogBody>
          <DialogFooter>
            {more && <div className="mr-auto">{more}</div>}
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>{cancelLabel ?? t('common.cancel')}</Button>
            <Button type="submit" variant={danger ? 'danger-solid' : 'primary'} disabled={busy || cannotSave} aria-busy={busy || undefined}>{busy ? busyLabel : saveLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Choices of which one holds, with a sentence each; what belongs to the chosen one stands below it. */
export function Choices<T extends string>({ label, name, value, options, onChange }: { label: string; name: string; value: T; options: ReadonlyArray<{ value: NoInfer<T>; label: string; hint?: string; more?: ReactNode }>; onChange(value: NoInfer<T>): void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-label font-medium text-foreground">{label}</legend>
      <div className="flex flex-col gap-1">
        {options.map((option) => (
          <div key={option.value} className="min-w-0">
            <label className="flex min-h-control cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-fill-hover max-sm:min-h-11">
              <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
              <span className="min-w-0">
                <span className="block text-label text-foreground">{option.label}</span>
                {option.hint && <span className="block text-label-sm text-secondary">{option.hint}</span>}
              </span>
            </label>
            {value === option.value && option.more && <div className="py-1.5 pr-2 pl-8.5">{option.more}</div>}
          </div>
        ))}
      </div>
    </fieldset>
  )
}

/** Copies, and says below the button whether it worked. `said` is read out, also when the same is copied twice. */
export function useCopy(): { copied: { name: string; ok: boolean; at: number } | null; copy(name: string, text: string): void } {
  const [copied, setCopied] = useState<{ name: string; ok: boolean; at: number } | null>(null)
  return {
    copied,
    copy(name, text) {
      const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'))
      written.then(
        () => setCopied({ name, ok: true, at: Date.now() }),
        () => setCopied({ name, ok: false, at: Date.now() }),
      )
    },
  }
}
