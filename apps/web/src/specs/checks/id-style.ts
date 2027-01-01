/**
 * What an insert needs of a project's writing standard (GRN-9: the requirement ID style; LNG-3: the language), known
 * before Insert requirement is pressed, so the insert needs no wait and what the person types right after the press
 * goes into the new requirement's title. The checks of a document that shows no language of its own use it too, and
 * those of a project that wants a source for every requirement (TRC-7, `sources/coverage.ts`).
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
  /** TRC-7: the project asks for a source for every requirement. */
  sourceRequired: boolean
}

const UNREAD: InsertStandard = { requirementIds: 'numbered', language: 'en', sourceRequired: false }

const known = new Map<string, InsertStandard>()
const reading = new Map<string, Promise<InsertStandard>>()

const listeners = new Set<() => void>()

/** `listener` is called when a project's standard is another one than before; the function returned stops it. */
export function subscribeStandards(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function set(projectId: string, standard: InsertStandard): void {
  const before = known.get(projectId)
  if (before && before.requirementIds === standard.requirementIds && before.language === standard.language && before.sourceRequired === standard.sourceRequired) return
  known.set(projectId, standard)
  for (const listener of [...listeners]) listener()
}

/** What was just stored or read. An answer that is still on its way was asked for before it, and changes nothing any more. */
export function rememberStandard(projectId: string, standard: Pick<InsertStandard, 'requirementIds' | 'language'> & { sourceRequired?: boolean | undefined }): void {
  reading.delete(projectId)
  set(projectId, { requirementIds: standard.requirementIds, language: standard.language, sourceRequired: standard.sourceRequired === true })
}

export function knownStandard(projectId: string): InsertStandard | undefined {
  return known.get(projectId)
}

export function loadStandard(orgId: string, projectId: string, client: SpecsClient = platform): Promise<InsertStandard> {
  const running = reading.get(projectId)
  if (running) return running
  const read: Promise<InsertStandard> = client
    .call('specs.writingStandard.get', { params: { orgId, projectId } })
    .then(
      (standard): InsertStandard => ({ requirementIds: standard.requirementIds, language: standard.language ?? UNREAD.language, sourceRequired: standard.sourceRequired === true }),
      () => known.get(projectId) ?? UNREAD,
    )
    .then((standard) => {
      if (reading.get(projectId) !== read) return known.get(projectId) ?? standard
      reading.delete(projectId)
      set(projectId, standard)
      return standard
    })
  reading.set(projectId, read)
  return read
}

/** The project's standard, without a wait where it is known. */
export async function standardOf(orgId: string, projectId: string, client?: SpecsClient): Promise<InsertStandard> {
  return known.get(projectId) ?? loadStandard(orgId, projectId, client)
}

export function warmStandard(orgId: string, projectId: string): void {
  if (!known.has(projectId) && !reading.has(projectId)) void loadStandard(orgId, projectId)
}

/** Tests: forget every project's standard. */
export function forgetStandards(): void {
  known.clear()
  reading.clear()
}
