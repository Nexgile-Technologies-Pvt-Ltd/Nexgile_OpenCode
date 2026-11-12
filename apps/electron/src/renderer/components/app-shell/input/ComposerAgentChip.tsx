/**
 * Agent picker chip in the composer toolbar (KR-27, KR-66, KR-28): which agent the session runs
 * as. Built-in agents first, then User (~/.nexgile/agents) and Workspace (.nexgile/agents) custom
 * agents. Choosing an agent updates the session's `agentId`; it applies from the next turn. Each
 * agent can be made the workspace's default for new sessions, and "New agent" creates a file.
 *
 * With the Spec agent on an empty session, the popover also asks Feature or Bug: the first
 * message is then the spec request (the server creates the spec folder of that type).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Bug, Check, ClipboardList, Plus, Star, UserCog, Zap } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { BUGFIX_AGENT_ID, BUILTIN_AGENTS, DEFAULT_AGENT_ID, QUICK_SPEC_AGENT_ID, SPEC_AGENT_ID, type AgentDefinition } from '@nexgile/shared/agents'
import type { SpecType } from '@nexgile/shared/specs/types'
import { SpecTypeToggle } from '@/components/specs/SpecTypeToggle'
import { COMPOSER_CHIP } from './composer-styles'

export interface ComposerAgentChipProps {
  /** The session's agent (undefined = default) */
  agentId?: string
  onAgentChange: (agentId: string | null) => void
  /** Extra agents listed after the built-in ones (custom agents), grouped by `group` */
  extraAgents?: AgentDefinition[]
  /** Feature or Bug for the Spec agent's spec request */
  specType: SpecType
  onSpecTypeChange: (type: SpecType) => void
  /** The session has no messages yet: the next message is the spec request */
  canChooseSpecType: boolean
  compact?: boolean
  disabled?: boolean
  /** The workspace's default agent for new sessions (KR-28) */
  defaultAgentId?: string
  /** Make an agent the workspace's default (shown as a star on each row) */
  onSetDefault?: (agentId: string) => void
  /** Start creating a custom agent */
  onNewAgent?: () => void
  /** Agent files that could not be loaded, and why (shown under the list) */
  issues?: string[]
  /** Called when the picker opens (re-read the agent folders) */
  onOpen?: () => void
}

function AgentIcon({ agent, className }: { agent: AgentDefinition | undefined; className?: string }) {
  if (agent?.emoji) {
    return <span className={cn('inline-flex size-4 shrink-0 items-center justify-center text-[13px] leading-none', className)} aria-hidden>{agent.emoji}</span>
  }
  const Icon = agent?.id === SPEC_AGENT_ID ? ClipboardList : agent?.id === BUGFIX_AGENT_ID ? Bug : agent?.id === QUICK_SPEC_AGENT_ID ? Zap : agent?.id === DEFAULT_AGENT_ID || !agent ? Bot : UserCog
  return <Icon className={cn('size-4 shrink-0', className)} aria-hidden />
}

export function ComposerAgentChip({
  agentId,
  onAgentChange,
  extraAgents = [],
  specType,
  onSpecTypeChange,
  canChooseSpecType,
  compact = false,
  disabled,
  defaultAgentId = DEFAULT_AGENT_ID,
  onSetDefault,
  onNewAgent,
  issues = [],
  onOpen,
}: ComposerAgentChipProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  // Optimistic local state - updates immediately, syncs with prop (confirmation from backend)
  const [optimistic, setOptimistic] = React.useState(agentId || DEFAULT_AGENT_ID)
  React.useEffect(() => {
    setOptimistic(agentId || DEFAULT_AGENT_ID)
  }, [agentId])

  const agents = React.useMemo(() => [...BUILTIN_AGENTS, ...extraAgents], [extraAgents])
  const groups = React.useMemo(() => {
    const groupOf = (a: AgentDefinition) => a.group ?? (a.builtin ? 'builtin' : 'custom')
    return [
      { id: 'builtin', label: t('agents.picker.builtin'), agents: agents.filter(a => groupOf(a) === 'builtin') },
      { id: 'user', label: t('agents.picker.user'), agents: agents.filter(a => groupOf(a) === 'user') },
      { id: 'workspace', label: t('agents.picker.workspace'), agents: agents.filter(a => groupOf(a) === 'workspace') },
      { id: 'custom', label: t('agents.picker.custom'), agents: agents.filter(a => groupOf(a) === 'custom') },
    ].filter(group => group.agents.length > 0)
  }, [agents, t])

  const current = agents.find(a => a.id === optimistic)
  const nameOf = (agent: AgentDefinition | undefined, id: string): string => {
    if (agent?.id === DEFAULT_AGENT_ID) return t('agents.default.name')
    if (agent?.id === SPEC_AGENT_ID) return t('agents.spec.name')
    if (agent?.id === BUGFIX_AGENT_ID) return t('agents.bugfix.name')
    if (agent?.id === QUICK_SPEC_AGENT_ID) return t('agents.quickSpec.name')
    return agent?.name ?? id
  }
  const descriptionOf = (agent: AgentDefinition): string => {
    if (agent.id === DEFAULT_AGENT_ID) return t('agents.default.description')
    if (agent.id === SPEC_AGENT_ID) return t('agents.spec.description')
    if (agent.id === BUGFIX_AGENT_ID) return t('agents.bugfix.description')
    if (agent.id === QUICK_SPEC_AGENT_ID) return t('agents.quickSpec.description')
    return agent.description
  }

  const currentName = nameOf(current, optimistic)
  const isSpec = optimistic === SPEC_AGENT_ID
  const isDefault = optimistic === DEFAULT_AGENT_ID

  const select = (id: string) => {
    if (id !== optimistic) {
      setOptimistic(id)
      onAgentChange(id === DEFAULT_AGENT_ID ? null : id)
    }
    // Spec on an empty session: keep the popover open for the Feature / Bug choice
    if (!(id === SPEC_AGENT_ID && canChooseSpecType)) setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) onOpen?.() }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          // Named with the agent it shows ("Agent: Default"), so its visible text is part of its name
          aria-label={`${t('agents.picker.label')}: ${currentName}`}
          aria-haspopup="dialog"
          data-agent={optimistic}
          disabled={disabled}
          title={`${t('agents.picker.label')}: ${currentName}`}
          className={cn(
            COMPOSER_CHIP,
            'shrink-0',
            !isDefault && 'bg-accent-tint text-accent hover:bg-accent-tint hover:text-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent [&_svg]:text-accent',
          )}
        >
          <AgentIcon agent={current} />
          {!compact && (
            <span className="@max-[32rem]/panel:hidden">
              {isSpec && canChooseSpecType
                ? `${currentName} · ${specType === 'bugfix' ? t('specs.type.bugfix') : t('specs.type.feature')}`
                : currentName}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-72 p-1.5">
        <div role="listbox" aria-label={t('agents.picker.label')} className="space-y-1">
          {groups.map(group => (
            <div key={group.id} role="group" aria-label={group.label}>
              {groups.length > 1 && (
                <div className="px-2 pb-0.5 pt-1 text-caption font-medium text-tertiary">{group.label}</div>
              )}
              {group.agents.map(agent => {
                const selected = agent.id === optimistic
                const isDefaultForNew = agent.id === defaultAgentId
                return (
                  <div key={agent.id} className="group/agent relative">
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-agent-option={agent.id}
                      onClick={() => select(agent.id)}
                      className={cn(
                        'motion-press flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fill-hover',
                        selected && 'bg-fill-selected',
                        onSetDefault && 'pr-8',
                      )}
                    >
                      <AgentIcon agent={agent} className="mt-0.5 text-secondary" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-label font-medium text-foreground">{nameOf(agent, agent.id)}</span>
                        <span className="block text-label-sm text-tertiary">{descriptionOf(agent)}</span>
                      </span>
                      {selected && <Check className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden />}
                    </button>
                    {onSetDefault && (
                      <button
                        type="button"
                        aria-label={isDefaultForNew
                          ? t('agents.picker.isDefault', { name: nameOf(agent, agent.id) })
                          : t('agents.picker.setDefault', { name: nameOf(agent, agent.id) })}
                        aria-pressed={isDefaultForNew}
                        title={isDefaultForNew ? t('agents.picker.defaultHint') : t('agents.picker.setDefaultHint')}
                        onClick={() => { if (!isDefaultForNew) onSetDefault(agent.id) }}
                        className={cn(
                          'absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-sm text-tertiary hover:bg-fill-hover hover:text-secondary',
                          isDefaultForNew ? 'text-accent' : 'opacity-0 focus-visible:opacity-100 group-hover/agent:opacity-100',
                        )}
                      >
                        <Star className={cn('size-3.5', isDefaultForNew && 'fill-current')} aria-hidden />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {issues.length > 0 && (
          <div className="mt-1 space-y-0.5 border-t border-subtle px-2 pb-1 pt-1.5 text-label-sm text-tertiary" data-agent-issues>
            {issues.slice(0, 3).map(issue => <p key={issue} className="[overflow-wrap:anywhere]">{issue}</p>)}
          </div>
        )}
        {onNewAgent && (
          <div className="mt-1 border-t border-subtle pt-1">
            <button
              type="button"
              onClick={() => { setOpen(false); onNewAgent() }}
              className="motion-press flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-label text-secondary hover:bg-fill-hover hover:text-foreground"
            >
              <Plus className="size-4 shrink-0" aria-hidden />
              {t('agents.picker.newAgent')}
            </button>
          </div>
        )}
        {isSpec && canChooseSpecType && (
          <div className="mt-1.5 space-y-1.5 border-t border-subtle px-1 pb-1 pt-2">
            <div className="px-1 text-label-sm text-secondary">{t('agents.spec.requestHint')}</div>
            <SpecTypeToggle value={specType} onChange={onSpecTypeChange} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
