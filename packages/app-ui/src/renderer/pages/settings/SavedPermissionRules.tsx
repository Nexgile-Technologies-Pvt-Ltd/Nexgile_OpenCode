/**
 * Saved permission rules (issue #13; Windows QA run, item 11).
 *
 * Rules saved with "Always Deny" on a permission prompt, and rules written into
 * the workspace permissions.json, are listed here with a Remove button, so a
 * user never has to open the file to see or undo one. Connector rules saved
 * per tool live under Connector Tools instead.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import type { PermissionRule } from '@nexgile/shared/agent/modes'
import { Button } from '@/components/ui/button'
import { SettingsCard, SettingsCardDivider, SettingsRow, SettingsSection, useSettingOff } from '@/components/settings'

interface SavedPermissionRulesProps {
  workspaceId: string
  rules: PermissionRule[]
  /** Called after a rule was removed, to reload the workspace permissions. */
  onChanged: () => void | Promise<void>
}

function effectKey(effect: PermissionRule['effect']): string {
  return effect === 'deny' ? 'settings.permissions.ruleEffectDeny' : effect === 'ask' ? 'settings.permissions.ruleEffectAsk' : 'settings.permissions.ruleEffectAllow'
}

function capabilityKey(capability: PermissionRule['capability']): string {
  switch (capability) {
    case 'shell': return 'settings.permissions.ruleCapabilityShell'
    case 'file_write': return 'settings.permissions.ruleCapabilityFileWrite'
    case 'mcp': return 'settings.permissions.ruleCapabilityMcp'
    case 'api': return 'settings.permissions.ruleCapabilityApi'
    default: return 'settings.permissions.ruleCapabilityTool'
  }
}

export function SavedPermissionRules({ workspaceId, rules, onChanged }: SavedPermissionRulesProps) {
  const { t } = useTranslation()
  const isOff = useSettingOff()

  const handleRemove = async (rule: PermissionRule) => {
    const result = await window.electronAPI.removePermissionRule(workspaceId, rule)
    if (!result.success) {
      toast.error(t('settings.permissions.savedRulesRemoveFailed'), { description: result.error })
    }
    await onChanged()
  }

  return (
    <SettingsSection title={t('settings.permissions.savedRules')} description={t('settings.permissions.savedRulesDesc')}>
      <div data-testid="saved-permission-rules">
        <SettingsCard className="p-0">
          {rules.length === 0 ? (
            <p className="px-4 py-3 text-label-sm text-tertiary">{t('settings.permissions.savedRulesNone')}</p>
          ) : (
            rules.map((rule, index) => {
              const match = rule.source ? `${rule.source}: ${rule.match}` : rule.match
              return (
                <React.Fragment key={`${rule.effect}:${rule.capability}:${rule.source ?? ''}:${rule.match}:${index}`}>
                  {index > 0 && <SettingsCardDivider />}
                  <div data-testid="saved-permission-rule" data-effect={rule.effect}>
                    <SettingsRow
                      inCard
                      label={<span className="font-mono text-mono-ui break-all">{match}</span>}
                      description={[t(effectKey(rule.effect)), t(capabilityKey(rule.capability)), rule.comment].filter(Boolean).join(' · ')}
                    >
                      {!isOff && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleRemove(rule)}
                          aria-label={t('settings.permissions.savedRulesRemove', { rule: match })}
                        >
                          <X className="size-3.5" />
                        </Button>
                      )}
                    </SettingsRow>
                  </div>
                </React.Fragment>
              )
            })
          )}
        </SettingsCard>
      </div>
    </SettingsSection>
  )
}
