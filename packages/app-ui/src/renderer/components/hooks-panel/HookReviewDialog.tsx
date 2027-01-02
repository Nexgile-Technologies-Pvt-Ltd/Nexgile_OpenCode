/**
 * HookReviewDialog — "Review hooks" (MSH-15).
 *
 * Lists every project hook of the folder with its id, event and the exact
 * executable and arguments it runs (or the prompt an agent hook sends), and
 * whether it is approved. **Approve** approves them as they are now, so they
 * run; **Never** keeps the folder's project hooks off and stops asking. An
 * approval lapses when the hook or a script it names changes.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Info_Badge } from '@/components/info/Info_Badge'
import { useRegisterModal } from '@/context/ModalContext'
import type { HookTrustItem, HookTrustResult } from '../../../shared/types'
import { hookActionTypeName, hookEventLabel } from './hook-format'
import { useHookTrust } from './useHookTrust'

/** The hooks.json action types a review names (MSH-13). */
const REVIEW_TYPE_LABELS = {
  prompt: 'hooks.actionType.prompt',
  verifier: 'hooks.actionType.verifier',
  http: 'hooks.actionType.http',
  mcp_tool: 'hooks.actionType.mcpTool',
} as const

export interface HookReviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string
  /** Called with the new state after Approve or Never. */
  onDecided?: (result: HookTrustResult) => void
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
}

/** Quote an argument for display only when it needs it. */
function displayArg(arg: string): string {
  return arg === '' || /[\s"'\\]/.test(arg) ? JSON.stringify(arg) : arg
}

export function HookStateBadge({ state, changed }: { state: HookTrustItem['state']; changed?: boolean }) {
  const { t } = useTranslation()
  if (state === 'approved') return <Info_Badge color="success" className="shrink-0">{t('hooks.review.stateApproved')}</Info_Badge>
  if (state === 'never') return <Info_Badge color="destructive" className="shrink-0">{t('hooks.review.stateNever')}</Info_Badge>
  if (changed) return <Info_Badge color="warning" className="shrink-0">{t('hooks.review.stateChanged')}</Info_Badge>
  return <Info_Badge color="warning" className="shrink-0">{t('hooks.review.statePending')}</Info_Badge>
}

export function HookReviewDialog({ open, onOpenChange, workspaceId, workingDirectory, onDecided }: HookReviewDialogProps) {
  const { t } = useTranslation()
  useRegisterModal(open, () => onOpenChange(false))
  const { data, setData } = useHookTrust(open ? workspaceId : null, workingDirectory)
  const [busy, setBusy] = useState(false)

  const decide = async (choice: 'approve' | 'never') => {
    if (busy) return
    setBusy(true)
    try {
      const result = choice === 'approve'
        ? await window.electronAPI.approveHooks(workspaceId, workingDirectory)
        : await window.electronAPI.setHooksNever(workspaceId, workingDirectory)
      setData(result)
      onDecided?.(result)
      toast.success(choice === 'approve' ? t('hooks.review.approvedToast') : t('hooks.review.neverToast'))
      onOpenChange(false)
    } catch (err) {
      toast.error(t('hooks.review.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  const hooks = data?.hooks ?? []
  const folderName = data ? (data.projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? data.projectRoot) : ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]" data-testid="hook-review-dialog">
        <DialogHeader>
          <DialogTitle>{t('hooks.review.title')}</DialogTitle>
          <DialogDescription>{t('hooks.review.description', { folder: folderName })}</DialogDescription>
        </DialogHeader>
        {data && !data.folderTrusted && (
          <p className="rounded-md bg-info-tint px-3 py-2 text-label-sm text-secondary">{t('hooks.review.folderNotTrusted')}</p>
        )}
        <ScrollArea className="max-h-[55vh] -mx-1 px-1">
          {hooks.length === 0 ? (
            <p className="py-4 text-center text-label-sm text-tertiary">{data ? t('hooks.review.none') : t('common.loading')}</p>
          ) : (
            <ul className="space-y-2 pb-1" aria-label={t('hooks.review.title')}>
              {hooks.map(hook => (
                <li key={hook.id} aria-label={hook.id} data-hook-review={hook.id} className="rounded-md bg-raised p-3 shadow-elev-1">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-label text-foreground" title={hook.filePath}>{hook.id}</span>
                    {!hook.enabled && <Info_Badge className="shrink-0">{t('hooks.review.off')}</Info_Badge>}
                    <HookStateBadge state={hook.state} changed={hook.changed} />
                  </div>
                  <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-label-sm">
                    {hook.agentName && (
                      <>
                        <dt className="text-tertiary">{t('hooks.review.agent')}</dt>
                        <dd className="text-secondary">{hook.agentName}</dd>
                      </>
                    )}
                    {/* hooks.json's type names: command and agent as written there (NAM-03) */}
                    <dt className="text-tertiary">{t('hooks.review.type')}</dt>
                    <dd className={hook.actionType === 'shell' || hook.actionType === 'agent' ? 'font-mono text-secondary' : 'text-secondary'} data-testid="hook-review-type">
                      {hook.actionType === 'shell' || hook.actionType === 'agent' ? hookActionTypeName(hook.actionType) : t(REVIEW_TYPE_LABELS[hook.actionType])}
                    </dd>
                    <dt className="text-tertiary">{t('hooks.review.event')}</dt>
                    <dd className="text-secondary">{hook.event ?? (hook.trigger ? hookEventLabel(hook.trigger) : '')}</dd>
                    {hook.actionType === 'shell' ? (
                      <>
                        <dt className="text-tertiary">{t('hooks.review.executable')}</dt>
                        <dd className="font-mono text-[0.71875rem] text-foreground break-all select-text" data-testid="hook-review-executable">{writtenOut(hook.executable ?? '')}</dd>
                        <dt className="text-tertiary">{t('hooks.review.arguments')}</dt>
                        <dd className="font-mono text-[0.71875rem] text-foreground break-all select-text" data-testid="hook-review-args">
                          {hook.args && hook.args.length > 0 ? writtenOut(hook.args.map(displayArg).join(' ')) : t('hooks.review.noArguments')}
                        </dd>
                        {hook.cwd && (
                          <>
                            <dt className="text-tertiary">{t('hooks.detail.cwd')}</dt>
                            <dd className="font-mono text-[0.71875rem] text-secondary break-all select-text">{writtenOut(hook.cwd)}</dd>
                          </>
                        )}
                      </>
                    ) : hook.actionType === 'http' ? (
                      <>
                        <dt className="text-tertiary">{t('hooks.review.postsTo')}</dt>
                        <dd className="font-mono text-[0.71875rem] text-foreground break-all select-text" data-testid="hook-review-url">{writtenOut(hook.url ?? '')}</dd>
                        {hook.headerNames && hook.headerNames.length > 0 && (
                          <>
                            <dt className="text-tertiary">{t('hooks.review.headers')}</dt>
                            <dd className="font-mono text-[0.71875rem] text-secondary break-all select-text">{hook.headerNames.join(', ')}</dd>
                          </>
                        )}
                      </>
                    ) : hook.actionType === 'mcp_tool' ? (
                      <>
                        <dt className="text-tertiary">{t('hooks.review.mcpTool')}</dt>
                        <dd className="font-mono text-[0.71875rem] text-foreground break-all select-text" data-testid="hook-review-mcp-tool">{writtenOut(`${hook.server} → ${hook.tool}`)}</dd>
                        {hook.input && (
                          <>
                            <dt className="text-tertiary">{t('hooks.review.input')}</dt>
                            <dd className="max-h-24 overflow-auto font-mono text-[0.71875rem] text-secondary break-all select-text">{writtenOut(hook.input)}</dd>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <dt className="text-tertiary">{hook.actionType === 'prompt' || hook.actionType === 'verifier' ? t('hooks.review.question') : t('hooks.detail.prompt')}</dt>
                        <dd className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-secondary select-text">{writtenOut(hook.prompt ?? '')}</dd>
                      </>
                    )}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>{t('hooks.review.notNow')}</Button>
          <Button variant="secondary" onClick={() => void decide('never')} disabled={busy || !data || hooks.length === 0}>{t('hooks.review.never')}</Button>
          <Button onClick={() => void decide('approve')} disabled={busy || !data || hooks.length === 0 || !data.folderTrusted}>{t('hooks.review.approve')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
