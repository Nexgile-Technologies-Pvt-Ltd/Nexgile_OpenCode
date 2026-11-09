/** Display helpers for hooks (renderer). */

import type { TFunction } from 'i18next'
import {
  FILE_HOOK_TRIGGERS,
  TOOL_HOOK_TRIGGERS,
  type HookAction,
  type HookTrigger,
} from '@nexgile/shared/hooks/types'

/** Translated trigger label ("Prompt Submit", "Manual", …). */
export function hookTriggerLabel(t: TFunction, trigger: HookTrigger): string {
  return t(`hooks.trigger.${trigger}`)
}

/** The matcher as one line ("src/**\/*.ts, *.md"). */
export function hookMatcherText(matcher: string | string[] | undefined): string {
  if (matcher === undefined) return ''
  return Array.isArray(matcher) ? matcher.join(', ') : matcher
}

/** A comma-separated matcher field as the file's `matcher` (string for one entry, list for several). */
export function parseMatcherField(text: string): string | string[] | undefined {
  const entries = text.split(',').map(s => s.trim()).filter(Boolean)
  if (entries.length === 0) return undefined
  return entries.length === 1 ? entries[0] : entries
}

export function triggerTakesMatcher(trigger: HookTrigger): 'file' | 'tool' | null {
  if (FILE_HOOK_TRIGGERS.includes(trigger)) return 'file'
  if (TOOL_HOOK_TRIGGERS.includes(trigger)) return 'tool'
  return null
}

/** Short action summary for list rows. */
export function hookActionSummary(t: TFunction, action: HookAction): string {
  return action.type === 'shell' ? action.command : `${t('hooks.actionAgentShort')}: ${action.prompt}`
}
