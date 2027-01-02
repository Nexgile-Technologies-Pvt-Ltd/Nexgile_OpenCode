/**
 * HooksSettingsPage — Settings → Hooks (MSH-17), as the Coding Agent's
 * HooksSettings:
 * - Enable hooks (master switch: off stops every hook, in every workspace)
 * - Log full hook output (each run's stdout/stderr in the Output panel's Hooks channel)
 * - Model for prompt hooks: the task's own profile or a chosen one, and its fast or main model
 * - This folder's hook approval with Review / Revoke approval
 * - Global Hooks and Project Hooks (hooks.json, Claude Code settings hooks, hook files)
 *   with Create global hooks / Create folder hooks (a commented starter, never
 *   overwritten), Edit and Refresh, the machine-wide policy notice, and the
 *   hooks plugins bring (read-only, with a note on where they are managed).
 *
 * The Hooks panel (Customize → Hooks) keeps its create form, Run button, run
 * history and starter gallery.
 */

import * as React from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { AlertCircle, CircleSlash, Pencil, RefreshCw, ShieldAlert, ShieldCheck, ShieldX, FilePlus2, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button, IconButton } from '@/components/ui/button'
import { Info_Badge } from '@/components/info/Info_Badge'
import { routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { useAppShellContext } from '@/context/AppShellContext'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { openFileFromSettings } from '@/atoms/workbench'
import { useSharedWorkspace } from '@/host'
import { markJsoncFile } from '@/components/workbench/jsonc-files'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsMenuSelectRow,
  useSettingOff,
} from '@/components/settings'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { HookLoadIssue, HooksJsonListEntry, LoadedHook } from '@nexgile/shared/hooks/types'
import type { HooksSettingsPatch, HooksSettingsState } from '@nexgile/shared/protocol'
import { useHooksList } from '@/components/hooks-panel/useHooksList'
import { useHookTrust } from '@/components/hooks-panel/useHookTrust'
import { HookReviewDialog } from '@/components/hooks-panel/HookReviewDialog'
import { hookEventLabel, hookFileOpens } from '@/components/hooks-panel/hook-format'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'hooks',
}

/** The select's value for "the task's own profile". */
const TASK_PROFILE = '-'

type TrustState = 'trusted' | 'untrusted' | 'stale' | 'folder' | 'blocked' | 'none'

const TRUST_PRESENTATION: Record<TrustState, { icon: typeof ShieldCheck; className: string; labelKey: string; canReview: boolean; canRevoke: boolean; box?: string }> = {
  trusted: { icon: ShieldCheck, className: 'text-success', labelKey: 'settings.hooks.trust.trusted', canReview: true, canRevoke: true },
  untrusted: { icon: ShieldAlert, className: 'text-info', labelKey: 'settings.hooks.trust.untrusted', canReview: true, canRevoke: false, box: 'rounded-md border border-info/40 bg-info/5 p-3' },
  // Approved once, changed since (the reference's "stale"): waits for a new review
  stale: { icon: ShieldAlert, className: 'text-info', labelKey: 'settings.hooks.trust.stale', canReview: true, canRevoke: true, box: 'rounded-md border border-info/40 bg-info/5 p-3' },
  folder: { icon: ShieldAlert, className: 'text-info', labelKey: 'settings.hooks.trust.folderNotTrusted', canReview: true, canRevoke: false, box: 'rounded-md border border-info/40 bg-info/5 p-3' },
  // Set to Never: Review is offered here too (as in the hooks panel), so the choice can be changed in one step
  blocked: { icon: ShieldX, className: 'text-destructive', labelKey: 'settings.hooks.trust.blocked', canReview: true, canRevoke: true, box: 'rounded-md border border-destructive/40 bg-destructive/5 p-3' },
  none: { icon: CircleSlash, className: 'text-tertiary', labelKey: 'settings.hooks.trust.none', canReview: false, canRevoke: false },
}

/** One row of the lists: a hooks.json / Claude Code / plugin hook, or a hook file. */
interface HookItem {
  key: string
  id: string
  event: string
  description?: string
  action: 'command' | 'prompt' | 'agent' | 'verifier' | 'http' | 'mcp_tool'
  commandText?: string
  claudeEvent?: string
  plugin?: string
  active: boolean
}

function errorText(err: unknown): string | undefined {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : undefined
}

export default function HooksSettingsPage() {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const { activeWorkspaceId, activeSessionWorkingDirectory, llmConnections } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  const session = sessionId ? sessionMeta.get(sessionId) : undefined
  const workingDirectory = activeSessionWorkingDirectory ?? session?.workingDirectory
  const workspaceId = activeWorkspaceId ?? undefined
  const { data, reload } = useHooksList(workspaceId, workingDirectory)
  const sharedWorkspace = useSharedWorkspace()
  const { data: trustData, reload: reloadTrust } = useHookTrust(workspaceId, workingDirectory)
  const [pending, setPending] = useState<Partial<HooksSettingsState>>({})
  const [reviewOpen, setReviewOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const settings: HooksSettingsState | undefined = data?.settings ? { ...data.settings, ...pending } : undefined
  const enabled = settings?.enabled !== false

  const update = async (patch: HooksSettingsPatch) => {
    const optimistic: Partial<HooksSettingsState> = { ...patch, ...(patch.hookProfile === null ? { hookProfile: undefined } : {}) } as Partial<HooksSettingsState>
    setPending(prev => ({ ...prev, ...optimistic }))
    try {
      await window.electronAPI.setHooksSettings(patch)
      await reload()
    } catch (err) {
      toast.error(t('settings.hooks.saveFailed'), { description: errorText(err) })
    } finally {
      setPending({})
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([reload(), reloadTrust()])
    } finally {
      setRefreshing(false)
    }
  }

  const openFile = async (scope: 'global' | 'project') => {
    if (!workspaceId) return
    try {
      const { path, created } = await window.electronAPI.openHooksJsonFile(workspaceId, scope, workingDirectory)
      // The global file may live outside a .nexgile folder (a custom config folder): JSONC all the same
      markJsoncFile(path)
      openFileFromSettings(path)
      if (created) toast.success(t(scope === 'global' ? 'settings.hooks.createdGlobal' : 'settings.hooks.createdProject'))
      await reload()
    } catch (err) {
      toast.error(t('settings.hooks.openFailed'), { description: errorText(err) })
    }
  }

  const revoke = async () => {
    if (!workspaceId) return
    try {
      await window.electronAPI.revokeHookApprovals(workspaceId, workingDirectory)
      await refresh()
      toast.success(t('hooks.review.revokedToast'))
    } catch (err) {
      toast.error(t('hooks.review.failed'), { description: errorText(err) })
    }
  }

  // Each hook as a row; "not running" when it is registered but will not run
  const items = useMemo(() => {
    const projectAllowed = settings?.projectHooksAllowed !== false
    const fromJson = (entry: HooksJsonListEntry): HookItem => ({
      key: `json/${entry.key}`,
      id: entry.id,
      event: entry.event,
      // Its name when it has one (as hook files show theirs), else its description
      ...(entry.name || entry.description ? { description: entry.name || entry.description } : {}),
      action: entry.type ?? 'command',
      ...(entry.commandText ? { commandText: entry.commandText } : {}),
      ...(entry.format === 'claude' ? { claudeEvent: entry.claudeEvent ?? entry.event } : {}),
      ...(entry.plugin ? { plugin: entry.plugin } : {}),
      active: enabled && entry.enabled && !entry.untrusted
        && (entry.scope !== 'project' || (projectAllowed && entry.approval === 'approved')),
    })
    const fromFile = (loaded: LoadedHook): HookItem => ({
      key: `file/${loaded.scope}/${loaded.id}`,
      id: loaded.id,
      // The hooks.json event the hook is (MSH-20, NAM-03)
      event: loaded.entry?.event ?? hookEventLabel(loaded.hook.trigger),
      description: loaded.hook.name,
      action: loaded.hook.action.type === 'shell' ? 'command' : 'agent',
      commandText: loaded.hook.action.type === 'shell' ? loaded.hook.action.command : loaded.hook.action.prompt,
      active: enabled && loaded.hook.enabled && !loaded.untrusted
        && (loaded.scope !== 'project' || (projectAllowed && loaded.approval === 'approved')),
    })
    const json = data?.hooksJson ?? []
    const files = data?.hooks ?? []
    return {
      global: [...json.filter(e => e.scope === 'global' && !e.plugin).map(fromJson), ...files.filter(h => h.scope === 'global').map(fromFile)],
      project: [...json.filter(e => e.scope === 'project' && !e.plugin).map(fromJson), ...files.filter(h => h.scope === 'project').map(fromFile)],
      plugins: json.filter(e => e.plugin).map(fromJson),
    }
  }, [data, enabled, settings?.projectHooksAllowed, t])

  const trustState: TrustState = !trustData || trustData.hooks.length === 0
    ? 'none'
    : !trustData.folderTrusted
      ? 'folder'
      : trustData.never || trustData.hooks.every(h => h.state === 'never')
        ? 'blocked'
        : !trustData.hooks.some(h => h.state !== 'approved')
          ? 'trusted'
          // Some approval was given here before: a changed or added hook makes it stale
          : trustData.hooks.some(h => h.changed || h.state === 'approved') ? 'stale' : 'untrusted'
  const trust = TRUST_PRESENTATION[trustState]
  const TrustIcon = trust.icon

  const profileOptions = [
    { value: TASK_PROFILE, label: t('settings.hooks.model.useTaskProfile') },
    ...llmConnections.map(connection => ({ value: connection.slug, label: connection.name || connection.slug })),
  ]

  const renderHook = (item: HookItem) => (
    <li
      key={item.key}
      data-hook-setting-row={item.id}
      className={cn('flex flex-col gap-1 border-l-2 py-1.5 pl-3', item.active ? 'border-success' : 'border-separator')}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 text-label font-medium text-foreground">{item.id}</span>
        <Info_Badge color="default" className="shrink-0">{item.event}</Info_Badge>
        {item.plugin && <Info_Badge color="default" className="shrink-0">{t('settings.hooks.fromPlugin', { plugin: item.plugin })}</Info_Badge>}
        <span title={t(`settings.hooks.actionHint.${item.action}`)} data-testid="hook-setting-action">
          <Info_Badge color="default" className="shrink-0">{t(`settings.hooks.action.${item.action}`)}</Info_Badge>
        </span>
        {item.claudeEvent && (
          <span title={t('hooks.claudeFormatTooltip', { event: item.claudeEvent })}>
            <Info_Badge color="default" className="shrink-0">{t('hooks.claudeFormat')}</Info_Badge>
          </span>
        )}
        {!item.active && (
          <span className="text-label-sm text-tertiary" title={t('settings.hooks.inactiveHint')} data-testid="hook-setting-inactive">
            {t('settings.hooks.inactive')}
          </span>
        )}
      </div>
      {item.description && item.description !== item.id && <div className="text-label-sm text-secondary">{item.description}</div>}
      {item.commandText && (
        item.action === 'command' || item.action === 'http' || item.action === 'mcp_tool'
          ? <code className="break-all text-[0.6875rem] text-tertiary">{item.commandText}</code>
          : <span className="break-words text-label-sm italic text-tertiary">{item.commandText}</span>
      )}
    </li>
  )

  // A hook that does not load (unknown event or type, bad id…): listed with the reason, never silently
  // left out, so a hooks.json edited from here shows what is wrong with it (NAM-03-11)
  const renderIssue = (issue: HookLoadIssue) => (
    <li
      key={`issue/${issue.scope}/${issue.id}`}
      data-hook-setting-issue={issue.id}
      className="flex flex-col gap-1 border-l-2 border-destructive py-1.5 pl-3"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
        <span className="min-w-0 text-label font-medium text-foreground">{issue.name ?? issue.id}</span>
        <Info_Badge color="destructive" className="shrink-0">{t('hooks.invalid')}</Info_Badge>
      </div>
      {issue.messages.map(message => (
        <div key={message} className="break-words text-label-sm text-destructive">{message}</div>
      ))}
      <code className="break-all text-[0.6875rem] text-tertiary">{issue.filePath}</code>
    </li>
  )

  const renderScope = (scope: 'global' | 'project', list: HookItem[], file: { path: string; exists: boolean } | undefined, first: boolean) => {
    const exists = !!file?.exists
    const issues = (data?.issues ?? []).filter(issue => issue.scope === scope)
    return (
      <section aria-label={t(`settings.hooks.scopes.${scope}`)} className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label font-semibold text-foreground">{t(`settings.hooks.scopes.${scope}`)}</span>
          <div className="flex items-center gap-1">
            {first && (
              <IconButton
                aria-label={t('settings.hooks.refresh')}
                title={t('settings.hooks.refresh')}
                icon={<RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />}
                onClick={() => { void refresh() }}
              />
            )}
            {!isOff && (list.length > 0 || issues.length > 0) && hookFileOpens(scope, sharedWorkspace) && (
              <IconButton
                aria-label={t(`settings.hooks.edit.${scope}`)}
                title={t(`settings.hooks.edit.${scope}`)}
                icon={<Pencil className="size-4" />}
                onClick={() => { void openFile(scope) }}
              />
            )}
          </div>
        </div>
        {file && <span className="text-label-sm text-tertiary font-mono break-all">{file.path}</span>}
        {scope === 'project' && settings?.projectHooksAllowed === false && (
          <div className="border-l-2 border-info pl-3 text-label-sm text-secondary" data-testid="hooks-policy-disabled">
            {t('settings.hooks.policyDisabled')}
          </div>
        )}
        {list.length > 0 || issues.length > 0 ? (
          <ul className="flex flex-col gap-2">{list.map(renderHook)}{issues.map(renderIssue)}</ul>
        ) : (
          <div className="flex flex-col items-start gap-2">
            {!isOff && (
              <Button variant="secondary" size="md" onClick={() => { void openFile(scope) }}>
                {exists ? <FileText className="size-4" /> : <FilePlus2 className="size-4" />}
                {t(exists ? `settings.hooks.open.${scope}` : `settings.hooks.create.${scope}`)}
              </Button>
            )}
            <div className="text-label-sm text-tertiary">
              {t(exists ? `settings.hooks.scopes.${scope}EmptyFile` : `settings.hooks.scopes.${scope}Empty`)}
            </div>
          </div>
        )}
      </section>
    )
  }

  const showsGlobal = !sharedWorkspace || items.global.length > 0 || (data?.issues ?? []).some(issue => issue.scope === 'global')

  return (
    <SettingsPage
      title={t('settings.hooks.title')}
      description={t('settings.hooks.description')}
      actions={<HeaderMenu route={routes.view.settings('hooks')} />}
    >
      <SettingsCard>
        <SettingsToggle
          label={t('settings.hooks.enable.label')}
          description={t('settings.hooks.enable.description')}
          checked={enabled}
          onCheckedChange={(checked) => { void update({ enabled: checked }) }}
          disabled={!settings}
        />
        <SettingsToggle
          label={t('settings.hooks.verbose.label')}
          description={t('settings.hooks.verbose.description')}
          checked={settings?.verboseLogging === true}
          onCheckedChange={(checked) => { void update({ verboseLogging: checked }) }}
          disabled={!settings}
        />
        <SettingsMenuSelectRow
          label={t('settings.hooks.model.label')}
          description={t('settings.hooks.model.description')}
          value={settings?.hookProfile ?? TASK_PROFILE}
          onValueChange={(value) => { void update({ hookProfile: value === TASK_PROFILE ? null : value }) }}
          options={profileOptions}
          menuWidth={300}
          disabled={!settings}
        />
        <SettingsMenuSelectRow
          label={t('settings.hooks.modelTier.label')}
          description={t('settings.hooks.modelTier.description')}
          value={settings?.hookModel ?? 'fast'}
          onValueChange={(value) => { void update({ hookModel: value === 'session' ? 'session' : 'fast' }) }}
          options={[
            { value: 'fast', label: t('settings.hooks.modelTier.fast'), description: t('settings.hooks.modelTier.fastDesc') },
            { value: 'session', label: t('settings.hooks.modelTier.main'), description: t('settings.hooks.modelTier.mainDesc') },
          ]}
          menuWidth={300}
          disabled={!settings}
        />
      </SettingsCard>

      {!enabled ? (
        <div className="text-label-sm text-secondary" data-testid="hooks-off-note">{t('settings.hooks.offNote')}</div>
      ) : (
        <SettingsSection title={t('settings.hooks.listTitle')}>
          <div className="flex flex-col gap-5">
            {trustState !== 'none' && (
              <div className={cn('flex flex-col gap-2', trust.box)} data-testid="hooks-trust-banner" data-trust-state={trustState}>
                <div className="flex items-start gap-2">
                  <TrustIcon className={cn('mt-0.5 size-4 shrink-0', trust.className)} />
                  <span className={cn('text-label-sm', trust.className)}>{t(trust.labelKey)}</span>
                </div>
                {!isOff && (trust.canReview || trust.canRevoke) && (
                  <div className="flex items-center gap-2 pl-6">
                    {trust.canReview && (
                      <Button variant="secondary" size="sm" onClick={() => setReviewOpen(true)}>{t('settings.hooks.review')}</Button>
                    )}
                    {trust.canRevoke && (
                      <Button variant="ghost" size="sm" onClick={() => { void revoke() }}>{t('settings.hooks.revoke')}</Button>
                    )}
                  </div>
                )}
              </div>
            )}
            {showsGlobal && renderScope('global', items.global, settings?.globalFile, true)}
            {renderScope('project', items.project, settings?.projectFile, !showsGlobal)}
            {items.plugins.length > 0 && (
              <section aria-label={t('settings.hooks.scopes.plugins')} className="flex flex-col gap-2">
                <span className="text-label font-semibold text-foreground">{t('settings.hooks.scopes.plugins')}</span>
                <div className="text-label-sm text-tertiary">{t('settings.hooks.pluginsNote')}</div>
                <ul className="flex flex-col gap-2">{items.plugins.map(renderHook)}</ul>
              </section>
            )}
          </div>
        </SettingsSection>
      )}
      {workspaceId && (
        <HookReviewDialog
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          workspaceId={workspaceId}
          workingDirectory={workingDirectory}
          onDecided={() => { void refresh() }}
        />
      )}
    </SettingsPage>
  )
}
