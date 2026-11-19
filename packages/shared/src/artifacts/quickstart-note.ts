/**
 * "Make something new" (ART-29, #262): a tile's Start opens a chat whose first message carries the
 * type the person picked (`SendMessageOptions.artifactType`). The server adds this note to that
 * turn's context (model-facing, not stored or shown): the agent reads the type's guide with
 * `create_artifact { type }` (the quickstart: nothing is made) and then makes the artifact.
 */

import { isArtifactType, type ArtifactType } from '@nexgile/core/types'

/** The type a message was started with, when it is a real type (anything else is dropped). */
export function parseQuickstartType(value: unknown): ArtifactType | null {
  return isArtifactType(value) ? value : null
}

/** The turn's note for a tile's Start, or null without a valid type. */
export function artifactQuickstartTurnNote(value: unknown): string | null {
  const type = parseQuickstartType(value)
  if (!type) return null
  return [
    '<system-reminder>',
    `<artifact_quickstart type="${type}" />`,
    `The person started this chat from the "${type}" tile of Make something new: they want one ${type} artifact about what they wrote.`,
    `First call create_artifact with only type "${type}" (nothing is made; the type's guide comes back), then make the artifact with create_artifact, type "${type}".`,
    '</system-reminder>',
  ].join('\n')
}
