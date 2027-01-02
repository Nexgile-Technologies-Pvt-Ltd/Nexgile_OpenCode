/**
 * HooksListPanel — the Hooks navigator (Customize → Hooks).
 *
 * Groups:
 * - Workspace: the hooks of `<projectRoot>/.nexgile/hooks.json`
 * - Global: the hooks of `<config dir>/hooks.json`
 * - From automations.json: agent-event automations (read-only; they map to hook
 *   triggers and can be converted to hook files from their detail page)
 *
 * Each hook row shows its trigger and matcher and an Enabled switch; hook files
 * that do not load are listed with an "Invalid" badge (their page says why).
 * Workspace hooks run only once approved on this machine (MSH-15): rows show
 * "Needs approval" or "Never", and the group offers Review Workspace Hooks and
 * Revoke Hook Approval.
 *
 * OpenCode's older per-hook files (`hooks/<id>.json`) move into hooks.json once
 * (MSH-20); the panel shows that move's report, a failed move with Retry, and
 * files that wait for the folder to be trusted, above the groups.
 *
 * hooks.json hooks the form cannot edit, and the hooks of Claude Code's settings files
 * (`.claude/settings*.json`, `~/.claude/settings.json`), are listed in the same
 * groups as read-only rows (MSH-16); a Claude Code hook carries a
 * "Claude format" badge naming the Claude Code event it was written for.
 *
 * Settings → Hooks (MSH-17) holds the switches (Enable hooks, Log full hook
 * output, Model for prompt hooks) and the hooks.json files: the panel says when
 * hooks are off or project hooks are off by policy, and links there.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Bot, Globe, ListTodo, MessageCircleQuestionMark, Plug, ScanSearch, SquareTerminal, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { Info_Badge } from '@/components/info/Info_Badge'
import { cn } from '@/lib/utils'
import type { HookScope, LoadedHook } from '../../../shared/types'
import type { AutomationHookEntry, HookLoadIssue, HooksJsonListEntry } from '@nexgile/shared/hooks/types'
import { useRoleAllows } from '@/host'
import { useHooksList } from '../hooks-panel/useHooksList'
import { StarterHooksDialog } from '../hooks-panel/StarterHooksDialog'
import { HookReviewDialog, HookStateBadge } from '../hooks-panel/HookReviewDialog'
import { Button } from '@/components/ui/button'
import { hookEventLabel, loadedHookMatcherText } from '../hooks-panel/hook-format'
import { navigate, routes } from '@/lib/navigate'
import { HookMigrationReport } from '../hooks-panel/HookMigrationReport'

/** The action types of hooks.json (MSH-13), as the list names them. */
const HOOK_ACTION_TYPE_LABELS = {
  prompt: 'hooks.actionType.prompt',
  verifier: 'hooks.actionType.verifier',
  agent: 'hooks.actionType.agent',
  http: 'hooks.actionType.http',
  mcp_tool: 'hooks.actionType.mcpTool',
} as const

/** A hooks.json hook's row title: its name, else its description, else its id (hooks finding 11). */
function hooksJsonTitle(entry: Pick<HooksJsonListEntry, 'id' | 'name' | 'description'>): string {
  return entry.name || entry.description || entry.id
}

function hooksJsonIcon(type: HooksJsonListEntry['type']): React.ReactNode {
  switch (type) {
    case 'prompt': return <MessageCircleQuestionMark />
    case 'verifier': return <ScanSearch />
    case 'agent': return <Bot />
    case 'http': return <Globe />
    case 'mcp_tool': return <Plug />
    default: return <SquareTerminal />
  }
}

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
  /** Without one the row is not a button (a read-only hooks.json row). */
  onClick?: () => void
  trailing?: React.ReactNode
  rowId: string
  /** Shown on hover (a read-only row's command). */
  tooltip?: string
}

/** One row: the row button (title, subtitle) with the Enabled switch beside it, never inside it. */
function HookRow({ icon, title, subtitle, badge, selected, dimmed, onClick, trailing, rowId, tooltip }: RowProps) {
  const body = (
    <>
      <span className={cn('mt-0.5 shrink-0 text-secondary [&>svg]:size-4', dimmed && 'opacity-50')}>{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* Badges that have no place beside the name go below it: in the narrow list they left one letter of it */}
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('max-w-full truncate', dimmed ? 'text-tertiary' : 'text-foreground')} title={title} data-hook-name="">{title}</span>
          {badge}
        </span>
        {subtitle && <span className="truncate text-label-sm text-secondary">{subtitle}</span>}
      </span>
    </>
  )
  const rowClass = 'flex min-w-0 flex-1 items-start gap-2.5 py-[9px] pl-gutter pr-2 text-left text-label -outline-offset-2'
  return (
    <div
      role="listitem"
      data-hook-row={rowId}
      className={cn(
        'relative flex items-center border-b border-separator',
        selected ? 'bg-fill-selected' : 'hover:bg-fill-hover',
      )}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          aria-current={selected ? 'true' : undefined}
          title={tooltip}
          className={rowClass}
        >
          {body}
        </button>
      ) : (
        <div className={rowClass} title={tooltip}>{body}</div>
      )}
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
  const maySave = useRoleAllows('hooks:save')
  const maySwitch = useRoleAllows('hooks:setEnabled')
  const mayReview = useRoleAllows('hooks:approve')
  const mayRevoke = useRoleAllows('hooks:revoke')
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
    const matcher = loadedHookMatcherText(t, hook)
    return (
      <HookRow
        key={key}
        rowId={key}
        icon={hook.hook.action.type === 'shell' ? <SquareTerminal /> : <Bot />}
        title={hook.hook.name}
        subtitle={[hook.entry?.event ?? hookEventLabel(hook.hook.trigger), matcher].filter(Boolean).join(' · ')}
        badge={hook.untrusted
          ? <Info_Badge color="warning" className="shrink-0">{t('hooks.untrusted')}</Info_Badge>
          : hook.scope === 'project' && hook.approval && hook.approval !== 'approved' ? <HookStateBadge state={hook.approval} /> : undefined}
        selected={isSelected(hook.scope, hook.id)}
        dimmed={!enabled || hook.untrusted || (hook.scope === 'project' && hook.approval !== undefined && hook.approval !== 'approved')}
        onClick={() => onHookClick(hook.scope, hook.id)}
        trailing={
          <Switch
            checked={enabled}
            disabled={!maySwitch}
            aria-label={t('hooks.enabled')}
            onCheckedChange={(checked) => { void toggle(hook, checked) }}
          />
        }
      />
    )
  }

  // hooks.json and Claude Code settings hooks: read-only rows (MSH-16)
  const hooksJsonRow = (entry: HooksJsonListEntry) => {
    const pendingApproval = entry.scope === 'project' && entry.approval !== undefined && entry.approval !== 'approved'
    return (
      <HookRow
        key={`hooks-json/${entry.key}`}
        rowId={`hooks-json/${entry.key}`}
        icon={hooksJsonIcon(entry.type)}
        title={hooksJsonTitle(entry)}
        subtitle={[entry.event, entry.matcherText].filter(Boolean).join(' · ')}
        tooltip={entry.commandText}
        badge={
          <>
            {entry.type && entry.type !== 'command' && (
              <span data-testid="hook-action-type">
                <Info_Badge color="default" className="shrink-0">{t(HOOK_ACTION_TYPE_LABELS[entry.type])}</Info_Badge>
              </span>
            )}
            {entry.format === 'claude' && (
              <span data-testid="hook-claude-badge" title={t('hooks.claudeFormatTooltip', { event: entry.claudeEvent ?? entry.event })}>
                <Info_Badge color="default" className="shrink-0">{t('hooks.claudeFormat')}</Info_Badge>
              </span>
            )}
            {entry.plugin && <Info_Badge color="default" className="shrink-0">{t('hooks.fromPlugin', { plugin: entry.plugin })}</Info_Badge>}
            {entry.untrusted
              ? <Info_Badge color="warning" className="shrink-0">{t('hooks.untrusted')}</Info_Badge>
              : pendingApproval ? <HookStateBadge state={entry.approval!} /> : undefined}
          </>
        }
        selected={false}
        dimmed={!entry.enabled || entry.untrusted || pendingApproval}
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
      subtitle={`${entry.event} → ${entry.trigger ? hookEventLabel(entry.trigger) : t('hooks.noTrigger')}`}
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

  const byName = <T,>(name: (item: T) => string) => (a: T, b: T) => name(a).localeCompare(name(b), shownLocale())
  const hooksJson = data.hooksJson ?? []
  const projectItems = [
    ...data.hooks.filter(h => h.scope === 'project').map(h => ({ name: h.hook.name, node: hookRow(h) })),
    ...data.issues.filter(i => i.scope === 'project').map(i => ({ name: i.name ?? i.id, node: issueRow(i) })),
    ...hooksJson.filter(e => e.scope === 'project').map(e => ({ name: hooksJsonTitle(e), node: hooksJsonRow(e) })),
  ].sort(byName(i => i.name))
  const globalItems = [
    ...data.hooks.filter(h => h.scope === 'global').map(h => ({ name: h.hook.name, node: hookRow(h) })),
    ...data.issues.filter(i => i.scope === 'global').map(i => ({ name: i.name ?? i.id, node: issueRow(i) })),
    ...hooksJson.filter(e => e.scope === 'global').map(e => ({ name: hooksJsonTitle(e), node: hooksJsonRow(e) })),
  ].sort(byName(i => i.name))

  // Review and Revoke cover hook files and hooks.json / Claude Code hooks alike
  const trustedProjectHooks: Array<{ approval?: 'approved' | 'pending' | 'never' }> = [
    ...data.hooks.filter(h => h.scope === 'project' && !h.untrusted),
    ...hooksJson.filter(e => e.scope === 'project' && !e.untrusted),
  ]
  const projectNote = projectItems.length === 0
    ? t('hooks.noWorkspaceHooks')
    : data.settings?.projectHooksAllowed === false ? t('hooks.policyDisabledNote')
    : data.hooks.some(h => h.scope === 'project' && h.untrusted) || hooksJson.some(e => e.scope === 'project' && e.untrusted) ? t('hooks.untrustedNote')
      : trustedProjectHooks.some(h => h.approval === 'never') ? t('hooks.review.neverNote')
        : trustedProjectHooks.some(h => h.approval === 'pending') ? t('hooks.review.pendingNote') : undefined

  const openHookSettings = () => navigate(routes.view.settings('hooks'))
  // Settings → Hooks → Enable hooks off: say so above everything (MSH-17)
  const offBanner = data.settings?.enabled === false ? (
    <div role="status" data-testid="hooks-off-banner" className="mx-gutter mt-3 flex flex-col gap-2 rounded-md border border-info/40 bg-info/5 p-3 text-label-sm text-secondary">
      <span>{t('hooks.offBanner')}</span>
      <Button variant="secondary" size="sm" className="self-start" onClick={openHookSettings}>{t('hooks.openSettings')}</Button>
    </div>
  ) : null

  const migration = <HookMigrationReport workspaceId={workspaceId} workingDirectory={workingDirectory} migration={data.migration} onChanged={() => void reload()} />
  const migrationShown = !!data.migration && (data.migration.reports.length > 0 || data.migration.pending.length > 0)

  if (projectItems.length === 0 && globalItems.length === 0 && data.automations.length === 0 && !migrationShown) {
    return (
      <EntityListEmptyScreen
        className={cn('flex-1', className)}
        icon={<Workflow />}
        title={t('hooks.emptyTitle')}
        description={t('hooks.emptyDescription')}
      >
        {offBanner}
        {maySave && (
          <Button variant="secondary" onClick={() => setGalleryOpen(true)}>
            {t('hooks.gallery.browse')}
          </Button>
        )}
        {!offBanner && (
          <Button variant="ghost" onClick={openHookSettings}>
            {t('hooks.openSettings')}
          </Button>
        )}
        <StarterHooksDialog open={galleryOpen} onOpenChange={setGalleryOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} />
      </EntityListEmptyScreen>
    )
  }

  return (
    <ScrollArea className={cn('flex-1', className)}>
      <div data-list-role="hooks" className="pb-4">
        {offBanner}
        {migration}
        <Group label={t('hooks.groupWorkspace')} note={projectNote}>
          {projectItems.map(i => i.node)}
        </Group>
        {trustedProjectHooks.length > 0 && (mayReview || mayRevoke) && (
          <div className="flex flex-wrap gap-2 px-gutter pb-2">
            {mayReview && <Button variant="secondary" size="sm" onClick={() => setReviewOpen(true)}>{t('hooks.review.reviewWorkspaceHooks')}</Button>}
            {mayRevoke && trustedProjectHooks.some(h => h.approval !== 'pending') && (
              <Button variant="ghost" size="sm" onClick={() => void revoke()}>{t('hooks.review.revoke')}</Button>
            )}
          </div>
        )}
        {!offBanner && (
          <div className="flex flex-wrap gap-2 px-gutter pb-2">
            <Button variant="ghost" size="sm" onClick={openHookSettings}>{t('hooks.openSettings')}</Button>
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
