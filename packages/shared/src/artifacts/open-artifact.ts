/**
 * The artifact open in the side panel beside a chat (ART-22, #255), sent with the person's next
 * message so "make this shorter" applies to what they are looking at. The app sends
 * `SendMessageOptions.openArtifact`; the server adds `openArtifactTurnNote` to the turn's context
 * (model-facing, not stored or shown). ART-14 (#247) owns how the prompt uses it.
 */

export interface OpenArtifactRef {
  id: string
  version: number
  name: string
}

/** Text safe inside the note's attributes: no quotes, angle brackets or line breaks. */
function attribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

/** A well-formed reference (the app sends it; anything else is dropped, not trusted). */
export function parseOpenArtifact(value: unknown): OpenArtifactRef | null {
  if (!value || typeof value !== 'object') return null
  const { id, version, name } = value as Record<string, unknown>
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null
  return { id, version, name: typeof name === 'string' ? name.slice(0, 200) : '' }
}

/** The turn's note naming the open artifact, or null when there is none. */
export function openArtifactTurnNote(value: unknown): string | null {
  const open = parseOpenArtifact(value)
  if (!open) return null
  return [
    '<system-reminder>',
    `<open_artifact id="${attribute(open.id)}" version="${open.version}" name="${attribute(open.name)}" />`,
    'The person has this artifact open in the side panel beside the chat while they write this message.',
    'When they say "this", "it" or refer to the document without naming one, they mean this artifact at this version:',
    'read it with read_artifact and change it with update_artifact (base: the version above) rather than creating a new one.',
    '</system-reminder>',
  ].join('\n')
}
