/**
 * Save as artifact (ART-31, #264), the app's side: what a save would write, and the cards a saved
 * answer shows under it. Pure, so it is unit tested.
 */

import type { ArtifactConfig, ArtifactSavedFrom, ArtifactType } from '@nexgile/core/types'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { TurnArtifactCard } from '@nexgile/ui'
import {
  artifactTypeForBlock,
  blockTitle,
  blockToArtifactContent,
  deriveSavedArtifactName,
  findSavedArtifact,
  type SavableBlockKind,
  type TableBlockData,
} from '@nexgile/shared/artifacts/save-from-chat'
import { isPersonNameFit } from '@nexgile/shared/artifacts/name-words'

/** One save the person is about to make: what it saves, as what, and under which name. */
export interface SaveDraft {
  savedFrom: ArtifactSavedFrom
  type: ArtifactType
  /** A block's content (the answer's is read from the chat by the server) */
  content?: string
  /** The name the dialog starts with */
  name: string
  /** The artifact a save again updates */
  existing?: ArtifactConfig
}

/** The `<title>` of an html page, when it has one. */
function htmlTitle(html: string): string | undefined {
  const match = /<title[^>]*>([^<]*)<\/title>/i.exec(html)
  return match?.[1]?.trim() || undefined
}

/** A save of the whole answer as a doc. */
export function answerDraft(
  target: { sessionId: string; messageId: string; text: string },
  artifacts: readonly ArtifactConfig[],
): SaveDraft {
  const savedFrom: ArtifactSavedFrom = { sessionId: target.sessionId, messageId: target.messageId }
  const existing = findSavedArtifact(artifacts, savedFrom)
  return {
    savedFrom,
    type: 'doc',
    name: existing?.name ?? deriveSavedArtifactName(target.text, 'doc'),
    ...(existing ? { existing } : {}),
  }
}

/** A save of one block; null when the block has nothing to save. */
export function blockDraft(
  target: { sessionId: string; messageId: string },
  block: { kind: SavableBlockKind; code: string; path: string; resolved?: { table?: TableBlockData; html?: string } },
  artifacts: readonly ArtifactConfig[],
): SaveDraft | null {
  const made = blockToArtifactContent(block.kind, block.code, block.resolved)
  if (!made) return null
  const savedFrom: ArtifactSavedFrom = { sessionId: target.sessionId, messageId: target.messageId, block: block.path }
  const existing = findSavedArtifact(artifacts, savedFrom)
  const title = blockTitle(block.kind, block.code) ?? block.resolved?.table?.title ?? (block.resolved?.html ? htmlTitle(block.resolved.html) : undefined)
  const type = artifactTypeForBlock(block.kind)
  return {
    savedFrom,
    type: made.type,
    content: made.content,
    name: existing?.name ?? deriveSavedArtifactName('', type, title),
    ...(existing ? { existing } : {}),
  }
}

/** Whether a person may name a creation so: anything on one line, up to 80 characters (what the store accepts). */
export function isValidArtifactName(name: string): boolean {
  return isPersonNameFit(name)
}

/** The cards of artifacts saved from one answer (the answer itself first, then its blocks). */
export function savedArtifactCards(artifacts: readonly ArtifactConfig[], sessionId: string, messageId: string): TurnArtifactCard[] {
  return artifacts
    .filter(a => a.savedFrom?.sessionId === sessionId && a.savedFrom.messageId === messageId)
    .sort((a, b) => (a.savedFrom!.block ? 1 : 0) - (b.savedFrom!.block ? 1 : 0) || a.createdAt.localeCompare(b.createdAt, shownLocale()))
    .map(a => ({
      kind: 'ref' as const,
      key: `saved:${a.id}`,
      id: a.id,
      version: a.currentVersion,
      action: a.currentVersion > 1 ? ('updated' as const) : ('created' as const),
      type: a.type,
      name: a.name,
    }))
}

/** A turn's cards, then the saved ones it does not already show. */
export function withSavedCards(cards: TurnArtifactCard[], saved: TurnArtifactCard[]): TurnArtifactCard[] {
  if (saved.length === 0) return cards
  const shown = new Set(cards.flatMap(card => (card.kind === 'ref' ? [card.id] : [])))
  return [...cards, ...saved.filter(card => card.kind !== 'ref' || !shown.has(card.id))]
}
