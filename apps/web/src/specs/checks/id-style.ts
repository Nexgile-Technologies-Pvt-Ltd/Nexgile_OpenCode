/**
 * GRN-9: the requirement ID style of a project's writing standard, known before Insert requirement is pressed, so the
 * insert needs no wait and what the person types right after the press goes into the new requirement's title.
 *
 * - `warmIdStyle` reads it once per project and page load (the toolbar calls it when Insert requirement shows); a
 *   failed read counts as numbered, as before the standard existed, and is not tried again until the next use.
 * - `knownIdStyle` answers without waiting (undefined until the first read ends); `loadIdStyle` waits for a read.
 * - Each use reads it again for the next one, and a save of the standard in this tab sets it at once
 *   (`rememberIdStyle`).
 */
import type { RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { platform } from '../../shell/platform'

const known = new Map<string, RequirementIdStyle>()
const reading = new Map<string, Promise<RequirementIdStyle>>()

export function rememberIdStyle(projectId: string, style: RequirementIdStyle): void {
  known.set(projectId, style)
}

export function knownIdStyle(projectId: string): RequirementIdStyle | undefined {
  return known.get(projectId)
}

export function loadIdStyle(orgId: string, projectId: string): Promise<RequirementIdStyle> {
  const running = reading.get(projectId)
  if (running) return running
  const read = platform
    .call('specs.writingStandard.get', { params: { orgId, projectId } })
    .then(
      (standard) => standard.requirementIds,
      () => known.get(projectId) ?? ('numbered' as const),
    )
    .then((style) => {
      known.set(projectId, style)
      return style
    })
    .finally(() => reading.delete(projectId))
  reading.set(projectId, read)
  return read
}

export function warmIdStyle(orgId: string, projectId: string): void {
  if (!known.has(projectId) && !reading.has(projectId)) void loadIdStyle(orgId, projectId)
}

/** Tests: forget every project's style. */
export function forgetIdStyles(): void {
  known.clear()
  reading.clear()
}
