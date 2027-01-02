import type { SdkAutomationCallback, SdkAutomationInput } from '../../automations/index.ts'
import { AFTER_SUMMARY_MAX_CHARS } from '../core/after-summary.ts'

/** The program cuts what one hook says at 10,000 characters and writes the rest to a file. */
export const ONE_HOOK_CHARS = 9_500
/** A part is cut at the end of a line, so it may be half as long. */
const HOOKS = Math.ceil(AFTER_SUMMARY_MAX_CHARS / (ONE_HOOK_CHARS / 2))

/**
 * A text that is longer than one hook may say, said whole by several: each gives the part that is its own, one after the other, so they stand in their order.
 * `textOf` is asked once for each event.
 */
export function saidByHooks(textOf: (input: SdkAutomationInput) => Promise<string | null>): SdkAutomationCallback[] {
  let event: { parts: Promise<string[]>; asked: number } | null = null
  return Array.from({ length: HOOKS }, (_, at): SdkAutomationCallback => async input => {
    const now = event ??= { parts: textOf(input).then(text => partsOf(text ?? ''), () => []), asked: 0 }
    now.asked += 1
    if (now.asked === HOOKS) event = null
    const part = (await now.parts)[at]
    if (!part) return { continue: true }
    // The program puts them one behind the other as they come
    await new Promise(done => setTimeout(done, at * 10))
    return { continue: true, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: part } }
  })
}

/** Cut between two lines where there are any, and never in the middle of a sign. */
export function partsOf(text: string): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > ONE_HOOK_CHARS) {
    const line = rest.lastIndexOf('\n', ONE_HOOK_CHARS - 1) + 1
    const end = line > ONE_HOOK_CHARS / 2 ? line : ONE_HOOK_CHARS - (rest.codePointAt(ONE_HOOK_CHARS - 1)! > 0xffff ? 1 : 0)
    parts.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  return rest ? [...parts, rest] : parts
}
