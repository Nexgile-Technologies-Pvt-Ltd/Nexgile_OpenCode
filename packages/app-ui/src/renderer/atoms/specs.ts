/**
 * Specs atoms (E5)
 *
 * - specsAtom: the focused chat's project's specs (AppShell loads them for the active session's
 *   working directory and keeps them live via `specs:changed`). Read by the composer's `#` context
 *   menu. The Specs navigator has its own folder and list (hooks/useSpecsFolder.ts, useSpecsList). Read by the Specs panel and the composer's
 *   `#` context menu.
 * - specTypeBySessionAtom: Feature or Bug choice of the composer's agent picker, per session. Sent
 *   with the first message of a Spec agent session (the spec request).
 */

import { atom } from 'jotai'
import type { SpecSummary, SpecType } from '@nexgile/shared/specs/types'

export interface SpecsState {
  /** Project root the specs were read from (`<root>/.nexgile/specs/`) */
  projectRoot: string | null
  /** `<projectRoot>/.nexgile/specs` with the platform's separators (null: older server) */
  specsDir?: string | null
  /** No project folder: the specs live in the workspace's own folder */
  isWorkspaceFolder?: boolean
  specs: SpecSummary[]
  loaded: boolean
  /** The folder asked for, when it is no longer there: the specs are those of the server's default folder */
  missingFolder?: string
}

export const specsAtom = atom<SpecsState>({ projectRoot: null, specs: [], loaded: false })

export const specTypeBySessionAtom = atom<Record<string, SpecType>>({})
