/**
 * Specs atoms (E5)
 *
 * - specsAtom: the active project's specs (AppShell loads them for the active session's working
 *   directory and keeps them live via `specs:changed`). Read by the Specs panel and the composer's
 *   `#` context menu.
 * - specTypeBySessionAtom: Feature or Bug choice of the composer's agent picker, per session. Sent
 *   with the first message of a Spec agent session (the spec request).
 */

import { atom } from 'jotai'
import type { SpecSummary, SpecType } from '@nexgile/shared/specs/types'

export interface SpecsState {
  /** Project root the specs were read from (`<root>/.nexgile/specs/`) */
  projectRoot: string | null
  specs: SpecSummary[]
  loaded: boolean
}

export const specsAtom = atom<SpecsState>({ projectRoot: null, specs: [], loaded: false })

export const specTypeBySessionAtom = atom<Record<string, SpecType>>({})
