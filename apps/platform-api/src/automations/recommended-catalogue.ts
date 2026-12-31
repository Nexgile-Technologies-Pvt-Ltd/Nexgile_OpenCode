/**
 * AUTO-2: the Recommended catalogue as the API serves it: the entries the app ships
 * (`@nexgile/spec-model/automations/recommended`), which of their skills ship, and what an automation added from an
 * entry shows (its entry, its version and whether a newer one waits). Pure: `recommended.ts` adds and updates.
 */
import { AutomationTrigger, CreateAutomationBody, UpdateAutomationBody, type Automation } from '@nexgile/platform-client'
import { entryAction, entryNeedsKnowledgeFile, entryNeedsRepository, listedEntries, RECOMMENDED_AUTOMATIONS, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import type { z } from 'zod'
import { sameJson } from './rules.ts'
import type { AutomationRow } from './store.ts'

/** The entries the API offers, and whether a built-in skill ships (an entry whose skill does not is not listed). */
export interface RecommendedCatalogue {
  readonly entries: readonly RecommendedAutomationEntry[]
  skillShips(name: string): boolean
}

/**
 * Whether the app ships a skill of that name that every project gets a copy of: a built-in skill of SSK-3
 * (`BUILTIN_SKILLS`: the three writing-rules skills and the files of `packages/spec-model/src/skills/builtin/`). An
 * entry with any other skill is not listed until the story that writes its skill ships it.
 */
export function builtinSkillShips(name: string): boolean {
  return BUILTIN_SKILLS.some((s) => s.name === name)
}

/** What the API serves (AppDeps.recommendedAutomations; tests give a catalogue of their own). */
export const SHIPPED_CATALOGUE: RecommendedCatalogue = { entries: RECOMMENDED_AUTOMATIONS, skillShips: builtinSkillShips }

/** The entries a project's catalogue lists. Pure. */
export const listedOf = (catalogue: RecommendedCatalogue): RecommendedAutomationEntry[] => listedEntries(catalogue.entries, (name) => catalogue.skillShips(name))

/**
 * The create body an entry makes: its name, trigger (a code push on `repositoryId`), action (SYNC-5: naming
 * `knowledgeFileId` for an entry that checks against a knowledge file) and restrictions, turned off. Throws on an entry
 * the API's schemas refuse (the catalogue's unit test parses every entry).
 */
export function entryCreateBody(
  e: RecommendedAutomationEntry,
  repositoryId: string | null = null,
  knowledgeFileId: string | null = null,
  /** LRN-1: the limit of the month it starts with (null: none). */
  maxCostUsdPerMonth: number | null = null,
  /** What it is called where it is made (a line of the page, an offer); the entry's own name by default. */
  name: string = e.name,
): z.output<typeof CreateAutomationBody> {
  const trigger = entryNeedsRepository(e) ? { ...e.trigger, repositoryId } : e.trigger
  const action = entryNeedsKnowledgeFile(e) ? { ...entryAction(e), knowledgeFileId } : entryAction(e)
  return CreateAutomationBody.parse({ name, enabled: false, trigger, action, restrictions: { ...e.restrictions, ...(maxCostUsdPerMonth === null ? {} : { maxCostUsdPerMonth }) } })
}

/**
 * The update an entry makes to an automation added from it: its action (instructions, skill and tools), and its trigger when the
 * automation still has the entry's former one alone (CWK-6). SYNC-5: the knowledge file the automation checks against
 * (`knowledgeFileId`, the person's choice) stays.
 */
export function entryUpdateBody(e: RecommendedAutomationEntry, now: { knowledgeFileId?: string | null; triggers?: readonly AutomationTrigger[] } = {}): z.output<typeof UpdateAutomationBody> {
  return UpdateAutomationBody.parse({ action: now.knowledgeFileId ? { ...entryAction(e), knowledgeFileId: now.knowledgeFileId } : entryAction(e), ...(now.triggers && hasFormerTrigger(e, now.triggers) ? { trigger: e.trigger } : {}) })
}

/** Whether an automation still starts as the entry's former version did, so that its update changes that too. */
export const hasFormerTrigger = (e: RecommendedAutomationEntry, triggers: readonly AutomationTrigger[]): boolean =>
  e.formerTrigger !== undefined && sameJson(triggers, [AutomationTrigger.parse(e.formerTrigger)])

/** What an automation shows of its entry (null: made from scratch). Pure. */
export function recommendedViewOf(row: Pick<AutomationRow, 'recommendedId' | 'recommendedVersion'>, catalogue: RecommendedCatalogue): z.input<typeof Automation>['recommended'] {
  if (!row.recommendedId || row.recommendedVersion === null) return null
  const latest = listedOf(catalogue).find((e) => e.id === row.recommendedId)?.version ?? null
  return { entryId: row.recommendedId, version: row.recommendedVersion, latestVersion: latest, updateAvailable: latest !== null && latest > row.recommendedVersion }
}
