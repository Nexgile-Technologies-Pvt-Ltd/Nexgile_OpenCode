/**
 * What an insert needs of a project's writing standard (GRN-9: the requirement ID style; LNG-3: the language), known
 * before Insert requirement is pressed, so the insert needs no wait and what the person types right after the press
 * goes into the new requirement's title. The checks of a document that shows no language of its own use it too.
 *
 * - `warmStandard` reads it once per project and page load (the toolbar calls it when Insert requirement shows); a
 *   failed read counts as numbered and English, as before the standard existed, and is not tried again until the next
 *   use.
 * - `knownStandard` answers without waiting (undefined until the first read ends); `loadStandard` waits for a read.
 * - Each use reads it again for the next one, and a save of the standard in this tab sets it at once
 *   (`rememberStandard`).
 */
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import type { RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { platform } from '../../shell/platform'

export interface InsertStandard {
  requirementIds: RequirementIdStyle
  language: SpecLanguage
}

const UNREAD: InsertStandard = { requirementIds: 'numbered', language: 'en' }

const known = new Map<string, InsertStandard>()
const reading = new Map<string, Promise<InsertStandard>>()

export function rememberStandard(projectId: string, standard: InsertStandard): void {
  known.set(projectId, { requirementIds: standard.requirementIds, language: standard.language })
}

export function knownStandard(projectId: string): InsertStandard | undefined {
  return known.get(projectId)
}

export function loadStandard(orgId: string, projectId: string, client: SpecsClient = platform): Promise<InsertStandard> {
  const running = reading.get(projectId)
  if (running) return running
  const read = client
    .call('specs.writingStandard.get', { params: { orgId, projectId } })
    .then(
      (standard): InsertStandard => ({ requirementIds: standard.requirementIds, language: standard.language ?? UNREAD.language }),
      () => known.get(projectId) ?? UNREAD,
    )
    .then((standard) => {
      known.set(projectId, standard)
      return standard
    })
    .finally(() => reading.delete(projectId))
  reading.set(projectId, read)
  return read
}

export function warmStandard(orgId: string, projectId: string): void {
  if (!known.has(projectId) && !reading.has(projectId)) void loadStandard(orgId, projectId)
}

/** Tests: forget every project's standard. */
export function forgetStandards(): void {
  known.clear()
  reading.clear()
}
