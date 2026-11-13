/**
 * Mode switches and sub-tasks (the Coding Agent's "Mode" and "Subtasks" auto-approve settings,
 * `alwaysAllowModeSwitch` and `alwaysAllowSubtasks`, both off by default): unless switched on
 * here, `switch_mode` and `new_task` / `new_parallel_tasks` ask in Explore, Ask and Guarded.
 * Execute never asks. App-wide; a change applies to running chats at once.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { SettingsCard, SettingsCardDivider, SettingsSection, SettingsToggle } from '@/components/settings'

type Approvals = { modeSwitch: boolean; subtasks: boolean }

export function DelegationApprovalSettings() {
  const { t } = useTranslation()
  const [approvals, setApprovals] = useState<Approvals | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getDelegationAutoApprovals().then(value => { if (!cancelled) setApprovals(value) })
    return () => { cancelled = true }
  }, [])

  const change = async (update: Partial<Approvals>) => {
    const previous = approvals
    if (previous) setApprovals({ ...previous, ...update })
    try {
      await window.electronAPI.setDelegationAutoApprovals(update)
    } catch (error) {
      setApprovals(previous)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <SettingsSection title={t('settings.permissions.delegation')} description={t('settings.permissions.delegationDesc')}>
      <SettingsCard>
        <div data-testid="always-allow-mode-switch" data-state={approvals?.modeSwitch ? 'on' : 'off'}>
          <SettingsToggle
            inCard
            label={t('settings.permissions.alwaysAllowModeSwitch')}
            description={t('settings.permissions.alwaysAllowModeSwitchDesc')}
            checked={approvals?.modeSwitch ?? false}
            disabled={!approvals}
            onCheckedChange={value => void change({ modeSwitch: value })}
          />
        </div>
        <SettingsCardDivider />
        <div data-testid="always-allow-subtasks" data-state={approvals?.subtasks ? 'on' : 'off'}>
          <SettingsToggle
            inCard
            label={t('settings.permissions.alwaysAllowSubtasks')}
            description={t('settings.permissions.alwaysAllowSubtasksDesc')}
            checked={approvals?.subtasks ?? false}
            disabled={!approvals}
            onCheckedChange={value => void change({ subtasks: value })}
          />
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}
