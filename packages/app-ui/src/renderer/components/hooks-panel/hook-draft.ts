/**
 * The form of a hook as one value: what it begins from, what Save sends, and what both changes are in one when somebody
 * else saved the hook while it was open (`lib/meanwhile.ts`).
 */
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  canHookTriggerConfirm,
  type HookActionType,
  type HookConfirm,
  type HookDefinition,
  type HookDefinitionInput,
  type HookTrigger,
} from '@nexgile/shared/hooks/types'
import { sameSaved } from '@nexgile/shared/utils/same-saved'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import { bothFields } from '@/lib/meanwhile'
import { confirmOptionsText, hookMatcherText, parseConfirmOptionsField, parseMatcherField, triggerTakesMatcher } from './hook-format'

export interface HookDraft {
  name: string
  description: string
  trigger: HookTrigger
  matcher: string
  actionType: HookActionType
  command: string
  cwd: string
  prompt: string
  /** As typed, in seconds */
  timeout: string
  enabled: boolean
  askFirst: boolean
  confirmMessage: string
  confirmOptions: string
  /** The hook as its file has it: what a save says that it began from */
  stored?: HookDefinition
}

export function hookDraftOf(def?: HookDefinition): HookDraft {
  const confirm = def?.confirm
  return {
    name: def?.name ?? '',
    description: def?.description ?? '',
    trigger: def?.trigger ?? 'manual',
    matcher: hookMatcherText(def?.matcher),
    actionType: def?.action.type ?? 'shell',
    command: def?.action.type === 'shell' ? def.action.command : '',
    cwd: def?.action.type === 'shell' ? def.action.cwd ?? '' : '',
    prompt: def?.action.type === 'agent' ? def.action.prompt : '',
    timeout: String(def?.timeout ?? DEFAULT_HOOK_TIMEOUT_SECONDS),
    enabled: def?.enabled ?? true,
    askFirst: confirm !== undefined && confirm !== false,
    confirmMessage: typeof confirm === 'object' ? confirm.message ?? '' : '',
    confirmOptions: typeof confirm === 'object' ? confirmOptionsText(confirm.options) : '',
    ...(def ? { stored: def } : {}),
  }
}

/** The confirm block to save: edited for Agent Stop hooks, as the file has it for other triggers. */
function confirmOf(draft: HookDraft): HookConfirm | undefined {
  if (!canHookTriggerConfirm(draft.trigger)) return draft.stored?.confirm
  if (!draft.askFirst) return undefined
  const options = parseConfirmOptionsField(draft.confirmOptions)
  const message = draft.confirmMessage.trim()
  if (!message && options.length === 0) return true
  return { ...(message ? { message } : {}), ...(options.length > 0 ? { options } : {}) }
}

/** What Save sends. */
export function hookInputOf(draft: HookDraft): HookDefinitionInput {
  const timeout = readTypedNumber(draft.timeout)
  const matcher = triggerTakesMatcher(draft.trigger) ? parseMatcherField(draft.matcher) : undefined
  const confirm = confirmOf(draft)
  return {
    name: draft.name.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    enabled: draft.enabled,
    trigger: draft.trigger,
    ...(matcher !== undefined ? { matcher } : {}),
    action: draft.actionType === 'shell'
      ? { type: 'shell', command: draft.command.trim(), ...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}) }
      : { type: 'agent', prompt: draft.prompt.trim() },
    ...(timeout.is === 'number' ? { timeout: timeout.value } : {}),
    ...(confirm !== undefined ? { confirm } : {}),
  }
}

export const sameHook = (a: HookDraft, b: HookDraft): boolean => sameSaved(hookInputOf(a), hookInputOf(b))

/** Both changes in one: the prompt line by line, each other field from whoever changed it. */
export function bothHooks({ stored: _begun, ...begun }: HookDraft, { stored: _mine, ...mine }: HookDraft, { stored, ...theirs }: HookDraft): HookDraft | null {
  const both = bothFields<Omit<HookDraft, 'stored'>>(begun, mine, theirs, ['prompt'])
  return both && { ...both, stored }
}

/** The hook as its file would have it, for "Show the difference". */
export const hookText = (draft: HookDraft): string => `${JSON.stringify(hookInputOf(draft), null, 2)}\n`
