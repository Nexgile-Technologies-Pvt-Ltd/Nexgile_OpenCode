/**
 * The artifact side panel beside a chat (ART-22, #255): which artifact each chat shows there, and
 * whether the person removed the "Looking at" chip that sends it with the next message.
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

export interface ArtifactPanelState {
  /** The artifact shown (kept while the panel is closed, so the toggle reopens it) */
  id: string
  /** A version the person chose (an older card); absent follows the latest */
  version?: number
  open: boolean
  /** What the panel shows now, set by the panel once the artifact loaded (for the chip) */
  shown?: { name: string; version: number }
  /** The person removed the chip: the open artifact is not sent with their messages */
  chipRemoved?: boolean
}

/** The panel state of each chat, by session id. */
export const artifactPanelBySessionAtom = atom<Record<string, ArtifactPanelState>>({})

/**
 * ART-35's "Open new artifacts in the side panel" (default on): a new artifact from the current turn
 * opens beside the chat by itself.
 */
export const openNewArtifactsInPanelAtom = atomWithStorage<boolean>('nexgile.artifacts.openNewInPanel', true, undefined, { getOnInit: true })

/** ART-35's "Default theme for artifacts": the paper follows the app, or is always light or dark. */
export type ArtifactDefaultTheme = 'system' | 'light' | 'dark'
export const artifactDefaultThemeAtom = atomWithStorage<ArtifactDefaultTheme>('nexgile.artifacts.defaultTheme', 'system', undefined, { getOnInit: true })

/** The paper's theme for a default and the app's look. */
export function artifactPaperTheme(choice: ArtifactDefaultTheme, appIsDark: boolean): 'light' | 'dark' {
  return choice === 'system' ? (appIsDark ? 'dark' : 'light') : choice
}

/** The open artifact the next message of a chat carries (`SendMessageOptions.openArtifact`), or null. */
export function lookingAtArtifact(state: ArtifactPanelState | undefined): { id: string; version: number; name: string } | null {
  if (!state?.open || state.chipRemoved || !state.shown) return null
  return { id: state.id, version: state.shown.version, name: state.shown.name }
}

/** The state after opening `target` in the panel: another artifact replaces the one shown. */
export function openInPanel(
  previous: ArtifactPanelState | undefined,
  target: { id: string; version?: number },
): ArtifactPanelState {
  const same = previous?.id === target.id
  return {
    id: target.id,
    ...(target.version !== undefined ? { version: target.version } : {}),
    open: true,
    ...(same && previous?.shown ? { shown: previous.shown } : {}),
    // A new artifact brings the chip back; reopening the same one keeps the person's choice
    ...(same && previous?.chipRemoved ? { chipRemoved: true } : {}),
  }
}

/**
 * Where a chat should scroll once it shows; the chat clears it when it has scrolled there.
 * `messageId`: the answer an artifact was saved from (ART-31). `turnId`: the user message of the
 * turn that made an artifact's version, scrolled to that version's card (Open in chat, ART-30).
 */
export interface ChatScrollTarget {
  sessionId: string
  messageId?: string
  turnId?: string
  artifactId?: string
  version?: number
  /** A step of the chat (WIS-6): its message, and the call of its tool, which this page knows also while its messages have names of their own. */
  step?: { id: string; call?: string }
}

export const chatScrollTargetAtom = atom<ChatScrollTarget | null>(null)
