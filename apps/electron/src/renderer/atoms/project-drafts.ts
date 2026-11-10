/**
 * New project drafts (PRJ-01), one per workspace.
 *
 * Closing the New project form after typing keeps what was typed here, so the Projects
 * page can show it as a Draft to resume or delete. Stored in localStorage, so a draft
 * survives a restart; it is removed when the project is created or the draft deleted.
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { parseProjectDraft, type ProjectDraft } from '@/components/projects/project-draft'

const STORAGE_KEY = 'nexgile-project-drafts'

export const projectDraftsAtom = atomWithStorage<Record<string, ProjectDraft>>(STORAGE_KEY, {})

/** Set by "Resume draft" on the Projects page; AppShell opens the New project form with it. */
export const newProjectRequestAtom = atom<{ resume: boolean; nonce: number } | null>(null)

export function readDraft(drafts: Record<string, ProjectDraft>, workspaceId: string | null | undefined): ProjectDraft | null {
  if (!workspaceId) return null
  return parseProjectDraft(drafts[workspaceId])
}
