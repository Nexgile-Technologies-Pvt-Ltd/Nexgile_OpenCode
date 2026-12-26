/** Display helpers for hooks (renderer). */

import type { TFunction } from 'i18next'
import {
  FILE_HOOK_TRIGGERS,
  HOOK_TRIGGER_EVENT_NAMES,
  TASK_HOOK_TRIGGERS,
  TOOL_HOOK_TRIGGERS,
  hookFormMatcherPart,
  type HookAction,
  type HookConfirmOption,
  type HookTrigger,
  type LoadedHook,
} from '@nexgile/shared/hooks/types'
import type { HookScope } from '../../../shared/types'

/**
 * The older trigger's own label ("Prompt Submit", "Manual", …). Only for
 * saying what an older hook file had (the migration report); everything else
 * shows the hook's event (`hookEventLabel`).
 */
export function hookTriggerLabel(t: TFunction, trigger: HookTrigger): string {
  return t(`hooks.trigger.${trigger}`)
}

/**
 * What the hooks UI calls a trigger (NAM-03): its hooks.json event, the
 * reference name (`UserPromptSubmit`, `Stop`, `PostFileSave`, …), or an
 * OpenCode extension's own name (`manual`, `preTaskExecution`, …). Event names
 * are identifiers and are not translated.
 */
export function hookEventLabel(trigger: HookTrigger): string {
  return HOOK_TRIGGER_EVENT_NAMES[trigger]
}

/** The matcher as one line ("src/**\/*.ts, *.md"). */
export function hookMatcherText(matcher: string | string[] | undefined): string {
  if (matcher === undefined) return ''
  return Array.isArray(matcher) ? matcher.join(', ') : matcher
}

/**
 * What the hook's file asks for beside the form's own matcher field: the paths of a tool hook, tools it leaves out,
 * modes. The form has no field for them, so they are named next to it (a hook for `**\/*.proto` alone read "Everything").
 */
export function hookMatcherRest(t: TFunction, hook: Pick<LoadedHook, 'hook' | 'entry'>): string[] {
  const matcher = hook.entry?.matcher
  if (!matcher) return []
  const field = hookFormMatcherPart(hook.hook.trigger)
  const rest = (['tools', 'subjects', 'paths'] as const).filter(part => part !== field && matcher[part]?.length).map(part => matcher[part]!.join(', '))
  if (matcher.excludeTools?.length) rest.push(t('hooks.detail.matchNotTools', { tools: matcher.excludeTools.join(', ') }))
  if (matcher.modes?.length) rest.push(t('hooks.detail.matchModes', { modes: matcher.modes.join(', ') }))
  return rest
}

/** Everything a loaded hook waits for as one line; empty when it runs at every such event. */
export function loadedHookMatcherText(t: TFunction, hook: Pick<LoadedHook, 'hook' | 'entry'>): string {
  return [hookMatcherText(hook.hook.matcher), ...hookMatcherRest(t, hook)].filter(Boolean).join(' · ')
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

/** What a trigger does, for the form's hint (blocking triggers, spec task triggers, whose files count). */
export function hookTriggerHint(t: TFunction, trigger: HookTrigger, canBlock: boolean): string | undefined {
  if (trigger === 'preTaskExecution') return t('hooks.form.preTaskHint')
  if (trigger === 'postTaskExecution') return t('hooks.form.postTaskHint')
  // A person who saved a file in the editor waited for a hook that never came: these events are the agent's edits only
  if (triggerTakesMatcher(trigger) === 'file') return t('hooks.form.fileEventHint')
  return canBlock ? t('hooks.form.blockingHint') : undefined
}

/** The events whose command can hand the agent text, which plain output does not do. */
const CONTEXT_TRIGGERS: readonly HookTrigger[] = ['promptSubmit', 'sessionStart', 'preToolUse', 'postToolUse']

/** How a command hands the agent text on this event, for the form's hint: people expect that what it prints is enough. */
export function hookCommandHint(t: TFunction, trigger: HookTrigger): string | undefined {
  return CONTEXT_TRIGGERS.includes(trigger) ? t('hooks.form.commandOutputHint', { answer: '{"agentContext": "…"}' }) : undefined
}

/**
 * The action's type as hooks.json names it (NAM-03): `command` for a command
 * (the form's older `shell` action), `agent` for asking the agent.
 */
export function hookActionTypeName(type: HookAction['type']): 'command' | 'agent' {
  return type === 'shell' ? 'command' : 'agent'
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

/**
 * Whether the file of a hook opens in the editor. A cloud workspace's runner keeps its own settings files (the global
 * hooks and the automations) to itself: only a file of the folder opens there.
 */
export function hookFileOpens(scope: HookScope, sharedWorkspace: boolean): boolean {
  return !sharedWorkspace || scope === 'project'
}
