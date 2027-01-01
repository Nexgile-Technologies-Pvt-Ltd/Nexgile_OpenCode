/**
 * AgentsSettingsPage — Settings → Agents: the person's own agents (`~/.nexgile-opencode/agents`, for every
 * workspace, and the folder's `.nexgile/agents`), each opened as its file, "New agent", and the
 * agent new chats start with (KR-28).
 *
 * The composer has no agent picker: the built-in Spec, Bug Fix and Quick Spec agents are the
 * modes of the same names (the Modes section of the `/` menu and `/bugfix`, `/quick-spec`), and custom agents are
 * `/agent-name` commands in the `/` menu. This page is where they are made and managed.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { openFileFromSettings } from '@/atoms/workbench'
import { useCustomAgents } from '@/hooks/useCustomAgents'
import { NewCustomAgentDialog } from '@/components/app-shell/input/NewCustomAgentDialog'
import { BUGFIX_AGENT_ID, DEFAULT_AGENT_ID, QUICK_SPEC_AGENT_ID, RESERVED_AGENT_IDS, SPEC_AGENT_ID } from '@nexgile/shared/agents'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { defaultAgentReach } from './default-agent-reach'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsMenuSelectRow,
  useSettingOff,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'agents',
}

/** The built-in agents by their translated names (literal keys keep the i18n coverage check effective) */
const BUILTIN_NAME_KEYS: Record<string, string> = {
  [DEFAULT_AGENT_ID]: 'agents.default.name',
  [SPEC_AGENT_ID]: 'agents.spec.name',
  [BUGFIX_AGENT_ID]: 'agents.bugfix.name',
  [QUICK_SPEC_AGENT_ID]: 'agents.quickSpec.name',
}
const BUILTIN_DESCRIPTION_KEYS: Record<string, string> = {
  [DEFAULT_AGENT_ID]: 'agents.default.description',
  [SPEC_AGENT_ID]: 'agents.spec.description',
  [BUGFIX_AGENT_ID]: 'agents.bugfix.description',
  [QUICK_SPEC_AGENT_ID]: 'agents.quickSpec.description',
}

export default function AgentsSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  const session = sessionId ? sessionMeta.get(sessionId) : undefined
  // The folder of the chat in view: its `.nexgile/agents` are listed and a Workspace agent is made there
  const workingDirectory = activeSessionWorkingDirectory ?? session?.workingDirectory
  const workspaceId = activeWorkspaceId ?? undefined
  const isOff = useSettingOff()
  const { listing, refresh } = useCustomAgents(workspaceId, workingDirectory)
  const [newAgentOpen, setNewAgentOpen] = React.useState(false)

  React.useEffect(() => { void refresh() }, [refresh])

  const custom = listing.agents.filter(agent => agent.scope !== 'builtin')
  const builtin = listing.agents.filter(agent => agent.scope === 'builtin')
  const nameOf = (id: string, fallback?: string) => BUILTIN_NAME_KEYS[id] ? t(BUILTIN_NAME_KEYS[id]!) : fallback ?? id

  const defaultOptions = [
    ...builtin
      .slice()
      .sort((a, b) => (a.id === DEFAULT_AGENT_ID ? -1 : b.id === DEFAULT_AGENT_ID ? 1 : 0))
      .map(agent => ({
        value: agent.id,
        label: nameOf(agent.id, agent.name),
        description: BUILTIN_DESCRIPTION_KEYS[agent.id] ? t(BUILTIN_DESCRIPTION_KEYS[agent.id]!) : agent.description,
      })),
    ...custom.map(agent => ({ value: agent.id, label: `${agent.icon ? `${agent.icon} ` : ''}${agent.name}`, description: agent.description })),
  ]
  const reach = defaultAgentReach(listing.agents, listing.defaultAgentId)
  // Named by its id: the chosen agent's file is in another folder
  if (reach === 'notHere') defaultOptions.push({ value: listing.defaultAgentId, label: listing.defaultAgentId, description: '' })
  const defaultName = defaultOptions.find(option => option.value === listing.defaultAgentId)?.label ?? listing.defaultAgentId

  const setDefault = async (id: string) => {
    if (!workspaceId || id === listing.defaultAgentId) return
    try {
      await window.electronAPI.setDefaultCustomAgent(workspaceId, id, workingDirectory)
      await refresh()
      toast.success(t('agents.picker.defaultSet', { name: defaultOptions.find(option => option.value === id)?.label ?? id }))
    } catch (error) {
      toast.error(t('agents.picker.defaultFailed'), { description: error instanceof Error ? error.message : undefined })
    }
  }

  return (
    <SettingsPage
      title={t('settings.agents.title')}
      description={t('settings.agents.description')}
      actions={<HeaderMenu route={routes.view.settings('agents')} />}
    >
      <SettingsSection
        title={t('settings.agents.yours.title')}
        description={t('settings.agents.yours.description')}
        action={workspaceId && !isOff ? (
          <Button variant="secondary" size="sm" onClick={() => setNewAgentOpen(true)} data-testid="settings-new-agent">
            {t('agents.picker.newAgent')}
          </Button>
        ) : undefined}
      >
        <SettingsCard>
          {custom.length === 0 ? (
            <SettingsRow label={t('settings.agents.empty')} description={t('settings.agents.emptyHint')} />
          ) : custom.map(agent => (
            <SettingsRow
              key={`${agent.scope}:${agent.id}`}
              label={(
                <span data-agent-row={agent.id} data-agent-scope={agent.scope}>
                  {`${agent.icon ? `${agent.icon} ` : ''}${agent.name}`}
                </span>
              )}
              description={[
                agent.description,
                `/${agent.id}`,
                agent.scope === 'user' ? t('agents.picker.user') : t('agents.picker.workspace'),
              ].filter(Boolean).join(' · ')}
              action={agent.filePath ? (
                <Button variant="ghost" size="sm" onClick={() => openFileFromSettings(agent.filePath!)}>
                  {t('agents.new.openFile')}
                </Button>
              ) : undefined}
            />
          ))}
        </SettingsCard>
        {listing.issues.length > 0 && (
          <div className="mt-2 space-y-1 px-1 text-label-sm text-destructive" data-testid="settings-agent-issues">
            <div>{t('settings.agents.issues')}</div>
            {listing.issues.map(issue => (
              <div key={issue.filePath} className="text-tertiary">
                {`${issue.filePath.split(/[\\/]/).pop()}: ${issue.messages.join('; ')}`}
              </div>
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsSection title={t('settings.agents.newChats.title')}>
        <SettingsCard>
          <div data-testid="settings-default-agent" data-agent={listing.defaultAgentId}>
            <SettingsMenuSelectRow
              label={t('agents.picker.defaultHint')}
              description={reach === 'folderOnly'
                ? t('settings.agents.newChats.folderOnly', { name: defaultName })
                : reach === 'notHere'
                  ? t('settings.agents.newChats.notHere', { name: defaultName })
                  : t('settings.agents.newChats.description')}
              value={listing.defaultAgentId}
              onValueChange={(id) => { void setDefault(id) }}
              options={defaultOptions}
              disabled={!workspaceId}
            />
          </div>
        </SettingsCard>
      </SettingsSection>

      {workspaceId && (
        <NewCustomAgentDialog
          open={newAgentOpen}
          onOpenChange={setNewAgentOpen}
          workspaceId={workspaceId}
          workingDirectory={workingDirectory}
          reservedIds={[...RESERVED_AGENT_IDS, ...listing.agents.map(agent => agent.id)]}
          onCreated={() => { void refresh() }}
        />
      )}
    </SettingsPage>
  )
}
