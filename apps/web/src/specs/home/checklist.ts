/**
 * ACC-4: the project home's getting-started checklist without React: each step's words and where it leads, and how
 * the person left the block, kept in this browser.
 *
 * - The steps come from the home's answer (`checklist`, ACC-4 step 1): the server says which are done from the
 *   project's state; the list is empty for people who may not create specs, and the home then shows nothing.
 * - Each open step leads to the page that completes it: **Knowledge**, the project's **Repositories** settings (only
 *   for people who may connect one; for others the step says who does), a new spec (the home opens **New spec**; GRN-1's
 *   **Get started** takes its place once it exists), **Work items**, and **Connect a coding agent**.
 * - How the person left the block (open, collapsed, or hidden with **Hide checklist** until **Show checklist**) is kept
 *   per person, organisation and project (`nexgile.specs.checklist.<userId>.<orgId>.<projectId>`) in `localStorage`:
 *   nothing is stored on the server, and another person, or the same person in another project, sees it open. A
 *   browser that refuses storage keeps the choice until the page is left.
 */
import type { ProjectChecklistItem, ProjectChecklistStep } from '@nexgile/platform-client'
import { connectAgentPath, knowledgePath, projectSettingsPath, workItemsPath } from '../paths'
import type { HomePlace } from './home-model'

/** How the person left the block: open, collapsed to its heading, or hidden (only **Show checklist** stays). */
export type ChecklistState = 'open' | 'collapsed' | 'hidden'

export interface ChecklistScope {
  userId: string
  orgId: string
  projectId: string
}

/** A step's i18n keys (literal, so the coverage lint sees them). */
export interface StepWords {
  title: string
  detail: string
  /** The link's (or button's) words. */
  action: string
}

export const STEP_WORDS: Readonly<Record<ProjectChecklistStep, StepWords>> = {
  knowledge: { title: 'specs.project.checklist.knowledge', detail: 'specs.project.checklist.knowledgeDetail', action: 'specs.project.checklist.knowledgeAction' },
  repository: { title: 'specs.project.checklist.repository', detail: 'specs.project.checklist.repositoryDetail', action: 'specs.project.checklist.repositoryAction' },
  first_feature: { title: 'specs.project.checklist.firstFeature', detail: 'specs.project.checklist.firstFeatureDetail', action: 'specs.project.checklist.firstFeatureAction' },
  work_items: { title: 'specs.project.checklist.workItems', detail: 'specs.project.checklist.workItemsDetail', action: 'specs.project.checklist.workItemsAction' },
  coding_agent: { title: 'specs.project.checklist.codingAgent', detail: 'specs.project.checklist.codingAgentDetail', action: 'specs.project.checklist.codingAgentAction' },
}

/** What the person may do about the steps that need a right of their own. */
export interface StepRights {
  /** `repositories.manage`: the Repositories settings connect one. */
  repositories: boolean
}

/**
 * Where an open step leads: a page of the app, `new_spec` (the home opens **New spec**), or null when the person cannot
 * take it (a repository without the right to connect one).
 */
export function stepTarget(step: ProjectChecklistStep, place: HomePlace, rights: StepRights): string | 'new_spec' | null {
  switch (step) {
    case 'knowledge':
      return knowledgePath(place.orgSlug, place.projectKey)
    case 'repository':
      return rights.repositories ? projectSettingsPath(place.orgSlug, place.projectKey, 'repositories') : null
    case 'first_feature':
      return 'new_spec'
    case 'work_items':
      return workItemsPath(place.orgSlug, place.projectKey)
    case 'coding_agent':
      return connectAgentPath(place.orgSlug)
  }
}

export function doneCount(items: readonly ProjectChecklistItem[]): number {
  return items.filter(i => i.done).length
}

/** Whether the home shows the checklist at all: the person got steps, and one of them is open. */
export function checklistApplies(items: readonly ProjectChecklistItem[] | null): boolean {
  return !!items && items.length > 0 && items.some(i => !i.done)
}

const PREFIX = 'nexgile.specs.checklist.'

export function checklistKey(scope: ChecklistScope): string {
  return `${PREFIX}${scope.userId}.${scope.orgId}.${scope.projectId}`
}

type ChecklistStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function checklistStorage(): ChecklistStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); ACC-4 keeps the person's dismissal in the browser on purpose
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The kept state; `open` when there is none, it cannot be read, or it is not one this module wrote. */
export function readChecklistState(scope: ChecklistScope, storage: Pick<Storage, 'getItem'> | null = checklistStorage()): ChecklistState {
  try {
    const v = storage?.getItem(checklistKey(scope))
    return v === 'collapsed' || v === 'hidden' ? v : 'open'
  } catch {
    return 'open'
  }
}

/** Keeps the state (`open` removes the key); false when the browser refused it. */
export function writeChecklistState(scope: ChecklistScope, state: ChecklistState, storage: ChecklistStorage | null = checklistStorage()): boolean {
  if (!storage) return false
  try {
    if (state === 'open') storage.removeItem(checklistKey(scope))
    else storage.setItem(checklistKey(scope), state)
    return true
  } catch {
    return false
  }
}
