/**
 * HookFormDialog — create or edit a command or agent hook of the project's or
 * the global hooks.json (MSH-20). The server validates and writes the entry
 * (keeping the file's comments and the fields the form does not show), so the
 * form never saves an invalid hook; its error message is shown inline.
 */

import * as React from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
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
  HOOK_TRIGGERS,
  canHookTriggerBlock,
  canHookTriggerConfirm,
  maxHookTimeoutMs,
  type HookActionType,
  type HookFileScope,
  type HookTrigger,
} from '@nexgile/shared/hooks/types'
import type { LoadedHook } from '../../../shared/types'
import { hookDraftOf, hookInputOf, hookText, bothHooks, sameHook, type HookDraft } from './hook-draft'
import { hookMatcherRest, hookActionTypeName, hookEventLabel, hookCommandHint, hookTriggerHint, triggerTakesMatcher } from './hook-format'
import { ChangedMeanwhile } from '@/components/ui/changed-meanwhile'
import { useMeanwhile } from '@/hooks/useMeanwhile'
import { isChangedMeanwhile } from '@/lib/meanwhile'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'
import { toast } from 'sonner'
import { typedNumberWords } from '@/lib/typed-number-words'

export interface HookFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string
  /** The hook to edit; a new hook when omitted. */
  hook?: LoadedHook
  /** That hook as it is saved now: somebody else may change it meanwhile. null: it was deleted. */
  saved?: LoadedHook | null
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

export function HookFormDialog({ open, onOpenChange, workspaceId, workingDirectory, hook, saved = null, onSaved }: HookFormDialogProps) {
  const { t } = useTranslation()
  useRegisterModal(open, () => onOpenChange(false))
  const editing = !!hook

  const [draft, setDraft] = useState<HookDraft>(hookDraftOf)
  const { name, description, trigger, matcher, actionType, command, cwd, prompt, timeout, enabled, askFirst, confirmMessage, confirmOptions } = draft
  const change = (patch: Partial<HookDraft>) => setDraft(now => ({ ...now, ...patch }))
  const [scope, setScope] = useState<HookFileScope>('project')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Fill the fields each time the dialog opens, and only then: the page reads its hook again whenever any hook or
  // scheduled task changes, and what is being typed is not to go away with it
  const opened = useRef(hook)
  opened.current = hook
  useLayoutEffect(() => {
    if (!open) return
    setDraft(hookDraftOf(opened.current?.hook))
    setScope(opened.current?.scope ?? 'project')
    setError(null)
    setSaving(false)
  }, [open])
  const meanwhile = useMeanwhile<HookDraft>({
    of: open, now: saved ? hookDraftOf(saved.hook) : null, draft, setDraft, same: sameHook, merge: bothHooks,
  })

  const matcherKind = triggerTakesMatcher(trigger)
  const actionText = actionType === 'shell' ? command : prompt
  const canSave = name.trim().length > 0 && actionText.trim().length > 0 && !saving && !meanwhile.theirs
  const confirmEditable = canHookTriggerConfirm(trigger)
  // Kept as the file has it as long as the event stays the same (`hookDefinitionToEntry`)
  const fileLimits = hook && hook.hook.trigger === trigger ? hookMatcherRest(t, hook).join(' · ') : ''

  const sameOpening = useSameOpening(open)
  const handleSave = async () => {
    if (!canSave) return
    const timeoutProblem = typedNumberWords(t, timeout, { least: 1, most: maxHookTimeoutMs(scope) / 1000 })
    if (timeoutProblem) {
      setError(`${t('hooks.form.timeout')}: ${timeoutProblem}`)
      return
    }
    setSaving(true)
    setError(null)
    const isThisOne = sameOpening()
    try {
      const basedOn = meanwhile.begun?.stored
      const stored = await window.electronAPI.saveHook(
        workspaceId,
        // What the form does not show is kept as the file has it now
        { scope, ...(hook ? { id: hook.id } : {}), hook: hookInputOf(basedOn ? { ...draft, stored: basedOn } : draft), createOnly: !editing, ...(basedOn ? { basedOn } : {}) },
        workingDirectory,
      )
      if (isThisOne()) onOpenChange(false)
      onSaved?.(stored)
    } catch (err) {
      const message = isChangedMeanwhile(err) ? t('changedMeanwhile.refused') : err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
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
            <Input id="hook-name" value={name} onChange={(e) => change({ name: e.target.value })} placeholder={t('hooks.form.namePlaceholder')} autoFocus />
          </Field>
          <Field id="hook-description" label={t('hooks.form.description')}>
            <Input id="hook-description" value={description} onChange={(e) => change({ description: e.target.value })} />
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
            <Select value={trigger} onValueChange={(v) => change({ trigger: v as HookTrigger })}>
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
                onChange={(e) => change({ matcher: e.target.value })}
                placeholder={matcherKind === 'file' ? 'src/**/*.ts' : matcherKind === 'spec' ? 'checkout, billing-*' : 'write, @mcp'}
                className="font-mono"
              />
            </Field>
          )}
          {fileLimits && <p className="text-label-sm text-secondary">{t('hooks.form.fileLimits', { limits: fileLimits })}</p>}
          <Field id="hook-action" label={t('hooks.form.action')}>
            <Select value={actionType} onValueChange={(v) => change({ actionType: v as HookActionType })}>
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
                <Input spellCheck={false} id="hook-command" value={command} onChange={(e) => change({ command: e.target.value })} placeholder="bun run lint" className="font-mono" />
              </Field>
              <Field id="hook-cwd" label={t('hooks.form.cwd')}>
                <Input spellCheck={false} id="hook-cwd" value={cwd} onChange={(e) => change({ cwd: e.target.value })} placeholder={t('hooks.form.cwdPlaceholder')} className="font-mono" />
              </Field>
            </>
          ) : (
            <Field id="hook-prompt" label={t('hooks.form.prompt')}>
              <Textarea id="hook-prompt" value={prompt} onChange={(e) => change({ prompt: e.target.value })} rows={3} />
            </Field>
          )}
          {confirmEditable && (
            <div className="space-y-2.5 rounded-md border border-border p-2.5">
              <label className="flex items-center gap-2 text-label text-foreground">
                <Switch checked={askFirst} onCheckedChange={askFirst => change({ askFirst })} aria-label={t('hooks.form.confirm')} />
                <span aria-hidden>{t('hooks.form.confirm')}</span>
              </label>
              <p className="text-label-sm text-tertiary">{t('hooks.form.confirmHint', { placeholder: '{{confirm.value}}' })}</p>
              {askFirst && (
                <>
                  <Field id="hook-confirm-message" label={t('hooks.form.confirmMessage')}>
                    <Input
                      id="hook-confirm-message"
                      value={confirmMessage}
                      onChange={(e) => change({ confirmMessage: e.target.value })}
                      placeholder={t('hooks.form.confirmMessagePlaceholder')}
                    />
                  </Field>
                  <Field id="hook-confirm-options" label={t('hooks.form.confirmOptions')} hint={t('hooks.form.confirmOptionsHint')}>
                    <Input
                      id="hook-confirm-options"
                      value={confirmOptions}
                      onChange={(e) => change({ confirmOptions: e.target.value })}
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
                <Input id="hook-timeout" inputMode="decimal" autoComplete="off" value={timeout} onChange={(e) => change({ timeout: e.target.value })} />
              </Field>
            </div>
            <label className="flex h-control-lg items-center gap-2 text-label text-foreground">
              <Switch checked={enabled} onCheckedChange={enabled => change({ enabled })} aria-label={t('hooks.enabled')} />
              <span aria-hidden>{t('hooks.enabled')}</span>
            </label>
          </div>
          </SavingFields>
          {!saving && <ChangedMeanwhile meanwhile={meanwhile} text={hookText} filePath="hook.json" />}
          {error && !meanwhile.theirs && (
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
