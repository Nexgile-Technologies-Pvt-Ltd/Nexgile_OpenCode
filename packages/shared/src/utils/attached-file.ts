/**
 * What an agent is told of a file that came with a message: what it is called, and where it lies. A model only sees the pictures (and some models a PDF); every other
 * file the agent opens itself. It needs the place of a picture too, to put a logo into the project that it has just been shown.
 */

/** Of a file of a message: what stands in the chat, and in the message to the agent. */
export interface AttachedFile {
  name: string
  mimeType?: string
  base64?: string
  /** What a model is shown; of a file that no model is shown, the file as it was given */
  storedPath?: string
  /** The file as somebody gave it, where a model is shown something else: a smaller copy, or a picture of it */
  originalPath?: string
  /** What is in it beside what `storedPath` shows: pictures of the further pages of a scan, the files attached to an email */
  inside?: readonly string[]
  /** Its text, which was read here */
  markdownPath?: string
}

const isPicture = (file: AttachedFile): boolean => file.mimeType?.startsWith('image/') === true

/** Null for one that lies nowhere. */
export function aboutAttached(file: AttachedFile, { isShown = Boolean(file.base64) }: { isShown?: boolean } = {}): string | null {
  const { name, storedPath, originalPath, inside = [], markdownPath } = file
  if (!storedPath) return null
  const kind = isPicture(file) ? 'image' : 'file'
  return [
    `[Attached ${kind}: ${name}]`,
    `[Stored at: ${originalPath ?? storedPath}]`,
    ...(originalPath ? [`[${isShown ? 'You are shown this copy of it' : 'A copy as a plain picture'}: ${storedPath}]`] : []),
    ...(inside.length > 0 ? [!isPicture(file) ? `[Files attached to it: ${inside.join(', ')}]` : `[It has more pages. ${isShown ? 'You are shown the first, and the' : 'The'} next ${inside.length === 1 ? 'one is a picture' : `${inside.length} are pictures`} at: ${inside.join(', ')}]`] : []),
    ...(markdownPath ? [`[Markdown version: ${markdownPath}]`] : []),
    ...(isPicture(file) && !isShown ? ['[You are not shown this image: the model in use takes no images, or it could not be read]'] : []),
  ].join('\n')
}
