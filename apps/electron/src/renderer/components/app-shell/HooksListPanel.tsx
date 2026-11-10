/**
 * HooksListPanel — the Hooks navigator (Customize → Hooks).
 *
 * Groups:
 * - Workspace: `<projectRoot>/.nexgile/hooks/<id>.json`
 * - Global: `<config dir>/hooks/<id>.json`
 * - From automations.json: agent-event automations (read-only; they map to hook
 *   triggers and can be converted to hook files from their detail page)
 *
 * Each hook row shows its trigger and matcher and an Enabled switch; hook files
 * that do not load are listed with an "Invalid" badge (their page says why).
 * Workspace hooks run only once approved on this machine (MSH-15): rows show
 * "Needs approval" or "Never", and the group offers Review Workspace Hooks and
 * Revoke Hook Approval.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Bot, ListTodo, SquareTerminal, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { Info_Badge } from '@/components/info/Info_Badge'
import { cn } from '@/lib/utils'
import type { HookScope, LoadedHook } from '../../../shared/types'
import type { AutomationHookEntry, HookLoadIssue } from '@nexgile/shared/hooks/types'
import { useHooksList } from '../hooks-panel/useHooksList'
import { StarterHooksDialog } from '../hooks-panel/StarterHooksDialog'
import { HookReviewDialog, HookStateBadge } from '../hooks-panel/HookReviewDialog'
import { Button } from '@/components/ui/button'
import { hookMatcherText, hookTriggerLabel } from '../hooks-panel/hook-format'

export interface HooksListPanelProps {
  workspaceId: string
  workingDirectory?: string
  selected: { scope: HookScope; hookId: string } | null
  onHookClick: (scope: HookScope, hookId: string) => void
  className?: string
}

interface RowProps {
  icon: React.ReactNode
  title: string
  subtitle?: string
  badge?: React.ReactNode
  selected: boolean
  dimmed?: boolean
  onClick: () => void
  trailing?: React.ReactNode
  rowId: string
}

/** One row: the row button (title, subtitle) with the Enabled switch beside it, never inside it. */
function HookRow({ icon, title, subtitle, badge, selected, dimmed, onClick, trailing, rowId }: RowProps) {
  return (
    <div
      role="listitem"
      data-hook-row={rowId}
      className={cn(
        'relative flex items-center border-b border-separator',
        selected ? 'bg-fill-selected' : 'hover:bg-fill-hover',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-start gap-2.5 py-[9px] pl-gutter pr-2 text-left text-label -outline-offset-2"
      >
        <span className={cn('mt-0.5 shrink-0 text-secondary [&>svg]:size-4', dimmed && 'opacity-50')}>{icon}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('truncate', dimmed ? 'text-tertiary' : 'text-foreground')}>{title}</span>
            {badge}
          </span>
          {subtitle && <span className="truncate text-label-sm text-secondary">{subtitle}</span>}
        </span>
      </button>
      {trailing && <div className="shrink-0 pr-gutter">{trailing}</div>}
    </div>
  )
}

function Group({ label, note, children }: { label: string; note?: string; children: React.ReactNode[] }) {
  return (
    <section aria-label={label} className="pb-2">
      <h3 className="px-gutter pt-3 pb-1 text-label-sm font-semibold text-secondary">{label}</h3>
      {note && <p className="px-gutter pb-2 text-label-sm text-tertiary">{note}</p>}
      {children.length > 0 && <div role="list" aria-label={label}>{children}</div>}
    </section>
  )
}

export function HooksListPanel({ workspaceId, workingDirectory, selected, onHookClick, className }: HooksListPanelProps) {
  const { t } = useTranslation()
  const { data, error, reload } = useHooksList(workspaceId, workingDirectory)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  // Optimistic switch state while the file is rewritten
  const [pendingEnabled, setPendingEnabled] = useState<Record<string, boolean>>({})

  const revoke = async () => {
    try {
      await window.electronAPI.revokeHookApprovals(workspaceId, workingDirectory)
      await reload()
      toast.success(t('hooks.review.revokedToast'))
    } catch (err) {
      toast.error(t('hooks.review.failed'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  const isSelected = (scope: HookScope, id: string) => selected?.scope === scope && selected.hookId === id

  const toggle = async (hook: LoadedHook, enabled: boolean) => {
    const key = `${hook.scope}/${hook.id}`
    setPendingEnabled(prev => ({ ...prev, [key]: enabled }))
    try {
      await window.electronAPI.setHookEnabled(workspaceId, hook.scope, hook.id, enabled, workingDirectory)
      await reload()
    } catch (err) {
      toast.error(t('hooks.toggleFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setPendingEnabled(prev => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  const hookRow = (hook: LoadedHook) => {
    const key = `${hook.scope}/${hook.id}`
    const enabled = pendingEnabled[key] ?? hook.hook.enabled
    const matcher = hookMatcherText(hook.hook.matcher)
    return (
      <HookRow
        key={key}
        rowId={key}
        icon={hook.hook.action.type === 'shell' ? <SquareTerminal /> : <Bot />}
        title={hook.hook.name}
        subtitle={[hookTriggerLabel(t, hook.hook.trigger), matcher].filter(Boolean).join(' · ')}
        badge={hook.untrusted
          ? <Info_Badge color="warning" className="shrink-0">{t('hooks.untrusted')}</Info_Badge>
          : hook.scope === 'project' && hook.approval && hook.approval !== 'approved' ? <HookStateBadge state={hook.approval} /> : undefined}
        selected={isSelected(hook.scope, hook.id)}
        dimmed={!enabled || hook.untrusted || (hook.scope === 'project' && hook.approval !== undefined && hook.approval !== 'approved')}
        onClick={() => onHookClick(hook.scope, hook.id)}
        trailing={
          <Switch
            checked={enabled}
            aria-label={t('hooks.enabled')}
            onCheckedChange={(checked) => { void toggle(hook, checked) }}
          />
        }
      />
    )
  }

  const issueRow = (issue: HookLoadIssue) => (
    <HookRow
      key={`${issue.scope}/${issue.id}`}
      rowId={`${issue.scope}/${issue.id}`}
      icon={<AlertCircle className="text-destructive" />}
      title={issue.name ?? issue.id}
      subtitle={issue.messages[0]}
      badge={<Info_Badge color="destructive" className="shrink-0">{t('hooks.invalid')}</Info_Badge>}
      selected={isSelected(issue.scope, issue.id)}
      onClick={() => onHookClick(issue.scope, issue.id)}
    />
  )

  const automationRow = (entry: AutomationHookEntry) => (
    <HookRow
      key={`automation/${entry.id}`}
      rowId={`automation/${entry.id}`}
      icon={<ListTodo />}
      title={entry.name}
      subtitle={`${entry.event} → ${entry.trigger ? hookTriggerLabel(t, entry.trigger) : t('hooks.noTrigger')}`}
      badge={entry.converted ? <Info_Badge color="success" className="shrink-0">{t('hooks.converted')}</Info_Badge> : undefined}
      selected={isSelected('automation', entry.id)}
      dimmed={!entry.enabled}
      onClick={() => onHookClick('automation', entry.id)}
    />
  )

  if (error && !data) {
    return (
      <div className={cn('flex flex-1 items-center justify-center p-4 text-center text-label-sm text-tertiary', className)}>
        {error}
      </div>
    )
  }
  if (!data) return <div className={cn('flex-1', className)} />

  const byName = <T,>(name: (item: T) => string) => (a: T, b: T) => name(a).localeCompare(name(b))
  const projectItems = [
    ...data.hooks.filter(h => h.scope === 'project').map(h => ({ name: h.hook.name, node: hookRow(h) })),
    ...data.issues.filter(i => i.scope === 'project').map(i => ({ name: i.name ?? i.id, node: issueRow(i) })),
  ].sort(byName(i => i.name))
  const globalItems = [
    ...data.hooks.filter(h => h.scope === 'global').map(h => ({ name: h.hook.name, node: hookRow(h) })),
    ...data.issues.filter(i => i.scope === 'global').map(i => ({ name: i.name ?? i.id, node: issueRow(i) })),
  ].sort(byName(i => i.name))

  const trustedProjectHooks = data.hooks.filter(h => h.scope === 'project' && !h.untrusted)
  const projectNote = projectItems.length === 0
    ? t('hooks.noWorkspaceHooks')
    : data.hooks.some(h => h.scope === 'project' && h.untrusted) ? t('hooks.untrustedNote')
      : trustedProjectHooks.some(h => h.approval === 'never') ? t('hooks.review.neverNote')
        : trustedProjectHooks.some(h => h.approval === 'pending') ? t('hooks.review.pendingNote') : undefined

  if (projectItems.length === 0 && globalItems.length === 0 && data.automations.length === 0) {
    return (
      <EntityListEmptyScreen
        className={cn('flex-1', className)}
        icon={<Workflow />}
        title={t('hooks.emptyTitle')}
        description={t('hooks.emptyDescription')}
      >
        <Button variant="secondary" size="sm" onClick={() => setGalleryOpen(true)}>
          {t('hooks.gallery.browse')}
        </Button>
        <StarterHooksDialog open={galleryOpen} onOpenChange={setGalleryOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} />
      </EntityListEmptyScreen>
    )
  }

  return (
    <ScrollArea className={cn('flex-1', className)}>
      <div data-list-role="hooks" className="pb-4">
        <Group label={t('hooks.groupWorkspace')} note={projectNote}>
          {projectItems.map(i => i.node)}
        </Group>
        {trustedProjectHooks.length > 0 && (
          <div className="flex flex-wrap gap-2 px-gutter pb-2">
            <Button variant="secondary" size="sm" onClick={() => setReviewOpen(true)}>{t('hooks.review.reviewWorkspaceHooks')}</Button>
            {trustedProjectHooks.some(h => h.approval !== 'pending') && (
              <Button variant="ghost" size="sm" onClick={() => void revoke()}>{t('hooks.review.revoke')}</Button>
            )}
          </div>
        )}
        <HookReviewDialog open={reviewOpen} onOpenChange={setReviewOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} onDecided={() => void reload()} />
        {globalItems.length > 0 && (
          <Group label={t('hooks.groupGlobal')}>
            {globalItems.map(i => i.node)}
          </Group>
        )}
        {data.automations.length > 0 && (
          <Group label={t('hooks.groupAutomations')} note={t('hooks.automationsNote')}>
            {data.automations.map(automationRow)}
          </Group>
        )}
      </div>
    </ScrollArea>
  )
}
