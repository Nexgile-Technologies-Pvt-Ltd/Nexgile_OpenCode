/**
 * The app's own confirmations, in place of the system's message boxes (`window.confirm`,
 * Electron's `showMessageBox`), so every question looks like the rest of the app.
 *
 * - `confirmDialog({ title, confirmLabel, … })`, from a component or plain code, resolves true
 *   when the person confirms and false when they cancel or close it (Esc, ✕, a click outside).
 * - `choiceDialog(request)` resolves the index of the button picked. The server's confirmations
 *   (`client:confirmDialog`: Delete Conversation, Log Out) come through it: `ConfirmDialogHost`
 *   registers with the preload, which falls back to the system's box only while nothing is.
 *
 * One shows at a time; the others wait their turn. `ConfirmDialogHost` is mounted once, at the root.
 */

import * as React from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export interface ChoiceButton {
  label: string
  /** cancel: the quiet button closing it also answers; danger: red, for what can't be undone */
  kind: 'cancel' | 'primary' | 'danger'
}

export interface ChoiceRequest {
  title: string
  description?: string
  detail?: string
  buttons: ChoiceButton[]
  /** The answer when it is closed without a button. */
  cancelIndex: number
}

/** What the server asks with (Electron's message box options, `ConfirmDialogSpec`). */
export interface MessageBoxSpec {
  type?: 'none' | 'info' | 'warning' | 'error' | 'question'
  title: string
  message: string
  detail?: string
  buttons: string[]
  defaultId?: number
  cancelId?: number
}

interface Pending extends ChoiceRequest {
  id: number
  resolve: (index: number) => void
}

let queue: Pending[] = []
let nextId = 1
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function choiceDialog(request: ChoiceRequest): Promise<number> {
  return new Promise(resolve => {
    queue = [...queue, { ...request, id: nextId++, resolve }]
    emit()
  })
}

export async function confirmDialog(options: {
  title: string
  description?: string
  confirmLabel: string
  cancelLabel?: string
  /** Red confirm button: deleting, discarding, clearing */
  destructive?: boolean
}): Promise<boolean> {
  const index = await choiceDialog({
    title: options.title,
    description: options.description,
    buttons: [
      { label: options.cancelLabel ?? i18n.t('common.cancel'), kind: 'cancel' },
      { label: options.confirmLabel, kind: options.destructive ? 'danger' : 'primary' },
    ],
    cancelIndex: 0,
  })
  return index === 1
}

/** Before a dialog closes with words that somebody typed in it and that stand nowhere else (`lib/typed-words.ts`). */
export function confirmTypedWordsGo(): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.typedWords.title'),
    description: i18n.t('dialog.typedWords.text'),
    cancelLabel: i18n.t('dialog.typedWords.stay'),
    confirmLabel: i18n.t('dialog.typedWords.go'),
    destructive: true,
  })
}

/** A server confirmation as a choice: its cancel button quiet, the others red for a warning or error. */
export function choiceFromMessageBox(spec: MessageBoxSpec): ChoiceRequest {
  const labels = spec.buttons.length > 0 ? spec.buttons : [i18n.t('common.ok')]
  const cancelIndex = spec.cancelId ?? 0
  const danger = spec.type === 'warning' || spec.type === 'error'
  return {
    title: spec.title,
    description: spec.message,
    detail: spec.detail,
    buttons: labels.map((label, index) => ({
      label,
      kind: labels.length > 1 && index === cancelIndex ? 'cancel' : danger ? 'danger' : 'primary',
    })),
    cancelIndex,
  }
}

const BUTTON_VARIANT = { cancel: 'ghost', primary: 'primary', danger: 'danger-solid' } as const

export function ConfirmDialogHost() {
  const current = React.useSyncExternalStore(subscribe, () => queue[0] ?? null)

  // The server's confirmations come here instead of the system's message box
  React.useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.setConfirmDialogHandler) return
    api.setConfirmDialogHandler(async (spec) => ({ response: await choiceDialog(choiceFromMessageBox(spec)) }))
    return () => api.setConfirmDialogHandler?.(null)
  }, [])

  if (!current) return null

  const answer = (index: number) => {
    queue = queue.filter(pending => pending.id !== current.id)
    emit()
    current.resolve(index)
  }
  // Cancel first, then the rest in their order: the first button has the focus, so Enter never confirms by accident
  const order = current.buttons
    .map((button, index) => ({ button, index }))
    .sort((a, b) => Number(b.button.kind === 'cancel') - Number(a.button.kind === 'cancel'))

  return (
    <Dialog key={current.id} open onOpenChange={(open) => { if (!open) answer(current.cancelIndex) }}>
      <DialogContent data-testid="confirm-dialog">
        <DialogHeader className="pr-8">
          <DialogTitle>{current.title}</DialogTitle>
          {current.description && <DialogDescription>{current.description}</DialogDescription>}
          {current.detail && <p className="text-label-sm text-tertiary">{current.detail}</p>}
        </DialogHeader>
        <DialogFooter>
          {order.map(({ button, index }) => (
            <Button key={index} variant={BUTTON_VARIANT[button.kind]} onClick={() => answer(index)}>
              {button.label}
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
