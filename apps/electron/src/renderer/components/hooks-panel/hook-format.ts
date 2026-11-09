/** Display helpers for hooks (renderer). */

import type { TFunction } from 'i18next'
import {
  FILE_HOOK_TRIGGERS,
  TASK_HOOK_TRIGGERS,
  TOOL_HOOK_TRIGGERS,
  type HookAction,
  type HookConfirmOption,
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

export function triggerTakesMatcher(trigger: HookTrigger): 'file' | 'tool' | 'spec' | null {
  if (FILE_HOOK_TRIGGERS.includes(trigger)) return 'file'
  if (TOOL_HOOK_TRIGGERS.includes(trigger)) return 'tool'
  if (TASK_HOOK_TRIGGERS.includes(trigger)) return 'spec'
  return null
}

/** What a trigger does, for the form's hint (blocking triggers, spec task triggers). */
export function hookTriggerHint(t: TFunction, trigger: HookTrigger, canBlock: boolean): string | undefined {
  if (trigger === 'preTaskExecution') return t('hooks.form.preTaskHint')
  if (trigger === 'postTaskExecution') return t('hooks.form.postTaskHint')
  return canBlock ? t('hooks.form.blockingHint') : undefined
}

/** Short action summary for list rows. */
export function hookActionSummary(t: TFunction, action: HookAction): string {
  return action.type === 'shell' ? action.command : `${t('hooks.actionAgentShort')}: ${action.prompt}`
}

/** A confirm option's default value: its label, lower-cased, with runs of other characters as `-`. */
export function confirmOptionValue(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || label.trim()
}

/** The options field ("Unit tests=unit, All tests") as confirm options; `Label=value` sets the value. */
export function parseConfirmOptionsField(text: string): HookConfirmOption[] {
  const seen = new Set<string>()
  const options: HookConfirmOption[] = []
  for (const entry of text.split(',')) {
    const [rawLabel = '', ...rest] = entry.split('=')
    const label = rawLabel.trim()
    if (!label) continue
    const value = rest.join('=').trim() || confirmOptionValue(label)
    if (seen.has(value)) continue
    seen.add(value)
    options.push({ label, value })
  }
  return options
}

/** Confirm options as the form's one-line field (the value is left out when it is the default). */
export function confirmOptionsText(options: HookConfirmOption[] | undefined): string {
  return (options ?? []).map(o => (o.value === confirmOptionValue(o.label) ? o.label : `${o.label}=${o.value}`)).join(', ')
}
