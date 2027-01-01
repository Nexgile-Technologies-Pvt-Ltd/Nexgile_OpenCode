/**
 * What extensions show in this window (#67): messages (window.showInformationMessage and friends)
 * as toasts, or a dialog when modal or with more than two buttons; quick picks; input boxes; and
 * status bar text. Editor requests (run an editor command, apply edits) go to the code editor.
 */

import { KEY_FIELD } from '@nexgile/ui/key-field'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ExtensionPrompt, ExtensionWindowRequest } from '@nexgile/shared/extensions'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRegisterModal } from '@/context/ModalContext'
import { answerEditorRequest, getExtensionsSnapshot, useExtensionsState } from '@/lib/extensions'

type DialogRequest = { id: number; prompt: ExtensionPrompt }

function respond(id: number, answer: unknown): void {
  void window.electronAPI?.respondToExtension?.(id, answer ?? null)
}

function extensionName(extensionId?: string): string | undefined {
  if (!extensionId) return undefined
  return getExtensionsSnapshot()?.extensions.find(item => item.id === extensionId)?.displayName ?? extensionId
}

function showMessageToast(id: number, prompt: Extract<ExtensionPrompt, { kind: 'message' }>): void {
  let answered = false
  const answer = (value: string | undefined) => {
    if (answered) return
    answered = true
    respond(id, value)
  }
  const show = prompt.severity === 'error' ? toast.error : prompt.severity === 'warning' ? toast.warning : toast.info
  const [first, second] = prompt.items
  show(prompt.message, {
    description: extensionName(prompt.extensionId),
    duration: prompt.items.length ? 15_000 : 6_000,
    ...(first ? { action: { label: first, onClick: () => answer(first) } } : {}),
    ...(second ? { cancel: { label: second, onClick: () => answer(second) } } : {}),
    onDismiss: () => answer(undefined),
    onAutoClose: () => answer(undefined),
  })
  // A message without buttons doesn't wait for the user
  if (!first) answer(undefined)
}

export function ExtensionPrompts() {
  const [queue, setQueue] = React.useState<DialogRequest[]>([])

  // Load the installed extensions early: their languages decide which files open in the code editor
  useExtensionsState()

  React.useEffect(() => {
    const api = window.electronAPI
    if (!api?.onExtensionRequest) return
    return api.onExtensionRequest((request: ExtensionWindowRequest) => {
      switch (request.kind) {
        case 'status':
          toast(request.text, { duration: request.timeoutMs ?? 4000 })
          return
        case 'editorCommand':
        case 'applyEdit':
          answerEditorRequest(request).then(
            result => respond(request.id, result),
            (error: unknown) => {
              console.warn('[extensions] Editor request failed:', error)
              respond(request.id, request.kind === 'applyEdit' ? false : undefined)
            },
          )
          return
        case 'prompt': {
          const { prompt } = request
          if (prompt.kind === 'message' && !prompt.modal && prompt.items.length <= 2) {
            showMessageToast(request.id, prompt)
            return
          }
          setQueue(current => [...current, { id: request.id, prompt }])
        }
      }
    })
  }, [])

  const current = queue[0]
  const close = React.useCallback((answer: unknown) => {
    setQueue((items) => {
      const [first, ...rest] = items
      if (first) respond(first.id, answer)
      return rest
    })
  }, [])

  if (!current) return null
  return <PromptDialog key={current.id} prompt={current.prompt} onAnswer={close} />
}

function PromptDialog({ prompt, onAnswer }: { prompt: ExtensionPrompt; onAnswer: (answer: unknown) => void }) {
  const { t } = useTranslation()
  const [value, setValue] = React.useState(prompt.kind === 'inputBox' ? prompt.value ?? '' : '')
  const [picked, setPicked] = React.useState<string[]>([])
  useRegisterModal(true, () => onAnswer(undefined))
  const source = extensionName(prompt.extensionId)

  const onOpenChange = (open: boolean) => {
    if (!open) onAnswer(undefined)
  }

  if (prompt.kind === 'quickPick') {
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="top-[20%] translate-y-0 overflow-hidden p-0 sm:max-w-[560px]" showCloseButton={false} data-testid="extension-quick-pick">
          <DialogTitle className="sr-only">{prompt.title ?? prompt.placeHolder ?? t('extensions.prompt.pick')}</DialogTitle>
          <Command>
            <CommandInput placeholder={prompt.placeHolder ?? prompt.title ?? t('extensions.prompt.pick')} />
            <CommandList>
              <CommandEmpty>{t('extensions.prompt.noMatches')}</CommandEmpty>
              {prompt.items.map(item => (
                <CommandItem
                  key={item.label}
                  value={`${item.label} ${item.description ?? ''}`}
                  onSelect={() => {
                    if (!prompt.canPickMany) {
                      onAnswer(item.label)
                      return
                    }
                    setPicked(current => current.includes(item.label) ? current.filter(l => l !== item.label) : [...current, item.label])
                  }}
                >
                  {prompt.canPickMany && <span aria-hidden className="w-4">{picked.includes(item.label) ? '✓' : ''}</span>}
                  <span>{item.label}</span>
                  {item.description && <span className="text-xs text-muted-foreground">{item.description}</span>}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
          {prompt.canPickMany && (
            <div className="flex justify-end gap-2 border-t border-separator p-2">
              <Button variant="ghost" onClick={() => onAnswer(undefined)}>{t('common.cancel')}</Button>
              <Button variant="primary" onClick={() => onAnswer(picked)}>{t('common.ok')}</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    )
  }

  if (prompt.kind === 'inputBox') {
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[440px]" data-testid="extension-input-box">
          <DialogHeader>
            <DialogTitle>{prompt.title ?? source ?? t('extensions.prompt.input')}</DialogTitle>
            {prompt.prompt && <DialogDescription>{prompt.prompt}</DialogDescription>}
          </DialogHeader>
          <Input
            autoFocus
            type={prompt.password ? 'password' : 'text'} {...(prompt.password && KEY_FIELD)}
            value={value}
            placeholder={prompt.placeHolder}
            onChange={event => setValue(event.target.value)}
            enterKeyHint="done"
            onKeyDown={(event) => { if (event.key === 'Enter') onAnswer(value) }}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => onAnswer(undefined)}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={() => onAnswer(value)}>{t('common.ok')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" data-testid="extension-message">
        <DialogHeader>
          <DialogTitle>{source ?? t('extensions.prompt.message')}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap">{prompt.message}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {prompt.items.length === 0 && <Button variant="primary" onClick={() => onAnswer(undefined)}>{t('common.ok')}</Button>}
          {prompt.items.length > 0 && <Button variant="ghost" onClick={() => onAnswer(undefined)}>{t('common.cancel')}</Button>}
          {prompt.items.map(item => (
            <Button key={item} variant="secondary" onClick={() => onAnswer(item)}>{item}</Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
