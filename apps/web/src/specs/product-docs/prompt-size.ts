/**
 * How much of a product or steering document reaches a chat (SPC-08 step 4). The desktop adds an `always` or
 * `fileMatch` steering file to a turn and cuts its body at 16,000 characters (`STEERING_FILE_MAX_CHARS`); `manual` and
 * `auto` documents are read only when asked for, so they are never cut that way. Pure, so it is tested without a
 * browser.
 */
import { bodyOfMarkdown, frontMatterOfMarkdown, readFrontMatter } from '@nexgile/spec-editor'
import { reachesChatsUnnamed, STEERING_FILE_MAX_CHARS, steeringPromptChars } from '@nexgile/spec-model/project-docs'
import type { SteeringInclusion } from '@nexgile/spec-model/steering/types'

export interface PromptSize {
  inclusion: SteeringInclusion
  /** Characters of the body as the desktop counts them. */
  chars: number
  /** True when a chat gets only the first 16,000 characters. */
  cut: boolean
}

export function promptSizeOf(markdown: string): PromptSize {
  const { fields } = readFrontMatter(frontMatterOfMarkdown(markdown))
  const chars = steeringPromptChars(bodyOfMarkdown(markdown))
  return { inclusion: fields.inclusion, chars, cut: reachesChatsUnnamed(fields.inclusion) && chars > STEERING_FILE_MAX_CHARS }
}
