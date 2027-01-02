/**
 * HookFormDialog — create or edit a command or agent hook of the project's or
 * the global hooks.json (MSH-20). The server validates and writes the entry
 * (keeping the file's comments and the fields the form does not show), so the
 * form never saves an invalid hook; its error message is shown inline.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Info_Alert } from '@/components/info'
import { useRegisterModal } from '@/context/ModalContext'
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  HOOK_TRIGGERS,
  canHookTriggerBlock,
  canHookTriggerConfirm,
  maxHookTimeoutMs,
  type HookActionType,
  type HookConfirm,
  type HookDefinitionInput,
  type HookFileScope,
  type HookTrigger,
} from '@nexgile/shared/hooks/types'
import type { LoadedHook } from '../../../shared/types'
import { confirmOptionsText, hookMatcherRest, hookMatcherText, hookActionTypeName, hookEventLabel, hookCommandHint, hookTriggerHint, parseConfirmOptionsField, parseMatcherField, triggerTakesMatcher } from './hook-format'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'
import { toast } from 'sonner'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import { typedNumberWords } from '@/lib/typed-number-words'

export interface HookFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string
  /** The hook to edit; a new hook when omitted. */
  hook?: LoadedHook
  onSaved?: (saved: LoadedHook) => void
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-label-sm font-medium text-secondary">{label}</label>
      {children}
      {hint && <p className="text-label-sm text-tertiary">{hint}</p>}
    </div>
  )
}

export function HookFormDialog({ open, onOpenChange, workspaceId, workingDirectory, hook, onSaved }: HookFormDialogProps) {
  const { t } = useTranslation()
  useRegisterModal(open, () => onOpenChange(false))
  const editing = !!hook

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [scope, setScope] = useState<HookFileScope>('project')
  const [trigger, setTrigger] = useState<HookTrigger>('manual')
  const [matcher, setMatcher] = useState('')
  const [actionType, setActionType] = useState<HookActionType>('shell')
  const [command, setCommand] = useState('')
  const [cwd, setCwd] = useState('')
  const [prompt, setPrompt] = useState('')
  const [timeout, setTimeoutText] = useState(String(DEFAULT_HOOK_TIMEOUT_SECONDS))
  const [enabled, setEnabled] = useState(true)
  const [askFirst, setAskFirst] = useState(false)
  const [confirmMessage, setConfirmMessage] = useState('')
  const [confirmOptions, setConfirmOptions] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Reset the fields each time the dialog opens
  useEffect(() => {
    if (!open) return
    const def = hook?.hook
    setName(def?.name ?? '')
    setDescription(def?.description ?? '')
    setScope(hook?.scope ?? 'project')
    setTrigger(def?.trigger ?? 'manual')
    setMatcher(hookMatcherText(def?.matcher))
    setActionType(def?.action.type ?? 'shell')
    setCommand(def?.action.type === 'shell' ? def.action.command : '')
    setCwd(def?.action.type === 'shell' ? def.action.cwd ?? '' : '')
    setPrompt(def?.action.type === 'agent' ? def.action.prompt : '')
    setTimeoutText(String(def?.timeout ?? DEFAULT_HOOK_TIMEOUT_SECONDS))
    setEnabled(def?.enabled ?? true)
    const confirm = def?.confirm
    setAskFirst(confirm !== undefined && confirm !== false)
    setConfirmMessage(typeof confirm === 'object' ? confirm.message ?? '' : '')
    setConfirmOptions(typeof confirm === 'object' ? confirmOptionsText(confirm.options) : '')
    setError(null)
    setSaving(false)
  }, [open, hook])

  const matcherKind = triggerTakesMatcher(trigger)
  const actionText = actionType === 'shell' ? command : prompt
  const canSave = name.trim().length > 0 && actionText.trim().length > 0 && !saving
  const confirmEditable = canHookTriggerConfirm(trigger)
  // Kept as the file has it as long as the event stays the same (`hookDefinitionToEntry`)
  const fileLimits = hook && hook.hook.trigger === trigger ? hookMatcherRest(t, hook).join(' · ') : ''

  /** The confirm block to save: edited for Agent Stop hooks, kept as it was for other triggers. */
  const confirmToSave = (): HookConfirm | undefined => {
    if (!confirmEditable) return hook?.hook.confirm
    if (!askFirst) return undefined
    const options = parseConfirmOptionsField(confirmOptions)
    const message = confirmMessage.trim()
    if (!message && options.length === 0) return true
    return { ...(message ? { message } : {}), ...(options.length > 0 ? { options } : {}) }
  }

  const sameOpening = useSameOpening(open)
  const handleSave = async () => {
    if (!canSave) return
    const timeoutProblem = typedNumberWords(t, timeout, { least: 1, most: maxHookTimeoutMs(scope) / 1000 })
    if (timeoutProblem) {
      setError(`${t('hooks.form.timeout')}: ${timeoutProblem}`)
      return
    }
    const timeoutRead = readTypedNumber(timeout)
    const input: HookDefinitionInput = {
      name: name.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      enabled,
      trigger,
      ...(matcherKind && parseMatcherField(matcher) !== undefined ? { matcher: parseMatcherField(matcher) } : {}),
      action: actionType === 'shell'
        ? { type: 'shell', command: command.trim(), ...(cwd.trim() ? { cwd: cwd.trim() } : {}) }
        : { type: 'agent', prompt: prompt.trim() },
      ...(timeoutRead.is === 'number' ? { timeout: timeoutRead.value } : {}),
      ...(confirmToSave() !== undefined ? { confirm: confirmToSave() } : {}),
    }
    setSaving(true)
    setError(null)
    const isThisOne = sameOpening()
    try {
      const saved = await window.electronAPI.saveHook(
        workspaceId,
        { scope, ...(hook ? { id: hook.id } : {}), hook: input, createOnly: !editing },
        workingDirectory,
      )
      if (isThisOne()) onOpenChange(false)
      onSaved?.(saved)
    } catch (err) {
      const message = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
      if (!isThisOne()) {
        toast.error(message)
        return
      }
      setError(message)
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{editing ? t('hooks.form.titleEdit') : t('hooks.form.titleNew')}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3.5"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSave()
          }}
        >
          <SavingFields saving={saving} className="space-y-3.5">
          <Field id="hook-name" label={t('hooks.form.name')}>
            <Input id="hook-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('hooks.form.namePlaceholder')} autoFocus />
          </Field>
          <Field id="hook-description" label={t('hooks.form.description')}>
            <Input id="hook-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          {!editing && (
            <Field id="hook-location" label={t('hooks.form.location')}>
              <Select value={scope} onValueChange={(v) => setScope(v as HookFileScope)}>
                <SelectTrigger id="hook-location" aria-label={t('hooks.form.location')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="z-floating-menu">
                  <SelectItem value="project">{t('hooks.form.locationWorkspace')}</SelectItem>
                  <SelectItem value="global">{t('hooks.form.locationGlobal')}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field
            id="hook-trigger"
            label={t('hooks.form.trigger')}
            hint={hookTriggerHint(t, trigger, canHookTriggerBlock(trigger))}
          >
            <Select value={trigger} onValueChange={(v) => setTrigger(v as HookTrigger)}>
              <SelectTrigger id="hook-trigger" aria-label={t('hooks.form.trigger')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-floating-menu">
                {HOOK_TRIGGERS.map(tr => (
                  <SelectItem key={tr} value={tr}><span className="font-mono">{hookEventLabel(tr)}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {matcherKind && (
            <Field
              id="hook-matcher"
              label={t('hooks.form.matcher')}
              hint={matcherKind === 'file' ? t('hooks.form.matcherFileHint') : matcherKind === 'spec' ? t('hooks.form.matcherSpecHint') : t('hooks.form.matcherToolHint')}
            >
              <Input
                spellCheck={false}
                id="hook-matcher"
                value={matcher}
                onChange={(e) => setMatcher(e.target.value)}
                placeholder={matcherKind === 'file' ? 'src/**/*.ts' : matcherKind === 'spec' ? 'checkout, billing-*' : 'write, @mcp'}
                className="font-mono"
              />
            </Field>
          )}
          {fileLimits && <p className="text-label-sm text-secondary">{t('hooks.form.fileLimits', { limits: fileLimits })}</p>}
          <Field id="hook-action" label={t('hooks.form.action')}>
            <Select value={actionType} onValueChange={(v) => setActionType(v as HookActionType)}>
              <SelectTrigger id="hook-action" aria-label={t('hooks.form.action')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-floating-menu">
                <SelectItem value="shell"><span className="font-mono">{hookActionTypeName('shell')}</span> · {t('hooks.actionShell')}</SelectItem>
                <SelectItem value="agent"><span className="font-mono">{hookActionTypeName('agent')}</span> · {t('hooks.actionAgent')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {actionType === 'shell' ? (
            <>
              <Field id="hook-command" label={t('hooks.form.command')} hint={hookCommandHint(t, trigger)}>
                <Input spellCheck={false} id="hook-command" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="bun run lint" className="font-mono" />
              </Field>
              <Field id="hook-cwd" label={t('hooks.form.cwd')}>
                <Input spellCheck={false} id="hook-cwd" value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={t('hooks.form.cwdPlaceholder')} className="font-mono" />
              </Field>
            </>
          ) : (
            <Field id="hook-prompt" label={t('hooks.form.prompt')}>
              <Textarea id="hook-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} />
            </Field>
          )}
          {confirmEditable && (
            <div className="space-y-2.5 rounded-md border border-border p-2.5">
              <label className="flex items-center gap-2 text-label text-foreground">
                <Switch checked={askFirst} onCheckedChange={setAskFirst} aria-label={t('hooks.form.confirm')} />
                <span aria-hidden>{t('hooks.form.confirm')}</span>
              </label>
              <p className="text-label-sm text-tertiary">{t('hooks.form.confirmHint', { placeholder: '{{confirm.value}}' })}</p>
              {askFirst && (
                <>
                  <Field id="hook-confirm-message" label={t('hooks.form.confirmMessage')}>
                    <Input
                      id="hook-confirm-message"
                      value={confirmMessage}
                      onChange={(e) => setConfirmMessage(e.target.value)}
                      placeholder={t('hooks.form.confirmMessagePlaceholder')}
                    />
                  </Field>
                  <Field id="hook-confirm-options" label={t('hooks.form.confirmOptions')} hint={t('hooks.form.confirmOptionsHint')}>
                    <Input
                      id="hook-confirm-options"
                      value={confirmOptions}
                      onChange={(e) => setConfirmOptions(e.target.value)}
                      placeholder="Unit tests=unit, All tests=all"
                    />
                  </Field>
                </>
              )}
            </div>
          )}
          <div className="flex items-end gap-4">
            <div className="w-40">
              <Field id="hook-timeout" label={t('hooks.form.timeout')}>
                <Input id="hook-timeout" inputMode="decimal" autoComplete="off" value={timeout} onChange={(e) => setTimeoutText(e.target.value)} />
              </Field>
            </div>
            <label className="flex h-control-lg items-center gap-2 text-label text-foreground">
              <Switch checked={enabled} onCheckedChange={setEnabled} aria-label={t('hooks.enabled')} />
              <span aria-hidden>{t('hooks.enabled')}</span>
            </label>
          </div>
          </SavingFields>
          {error && (
            <Info_Alert variant="error" inline icon={<AlertCircle />} role="alert">
              <Info_Alert.Description className="whitespace-pre-wrap break-words">{error}</Info_Alert.Description>
            </Info_Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={!canSave}>
              {editing ? t('common.save') : t('hooks.form.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
