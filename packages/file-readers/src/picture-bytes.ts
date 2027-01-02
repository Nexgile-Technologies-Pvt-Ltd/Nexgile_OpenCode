/** One picture of a file by its key (DRD-8), for the person who describes it and for the agent that may look at it. */
import { isMessageType } from './file-types.ts'
import { readPart } from './office-package.ts'
import { pictureBytes, pictureKey } from './pictures.ts'
import { ZipParts } from './zip-parts.ts'

/** What a PDF's picture may take: no more than a model is shown (`SPECS_MCP_LIMITS.imageModelBytes`). */
export const PDF_PICTURE_MAX_BYTES = 3_700_000
const PDF = 'application/pdf'
const DRAWIO = 'application/vnd.jgraph.mxfile'

/**
 * The picture's bytes, or null when the file has none with this key. An Office file is not converted for it: its
 * pictures are parts of its zip.
 */
export async function pictureIn(bytes: Uint8Array, contentType: string, key: string): Promise<Uint8Array | null> {
  if (contentType === PDF) return (await import('./pdf.ts')).pdfPicture(bytes, key, PDF_PICTURE_MAX_BYTES)
  if (contentType === DRAWIO) return (await import('./drawio.ts')).drawioPicture((await import('./encoding.ts')).decodeText(bytes, { isPage: false }).text, key)
  if (isMessageType(contentType)) return (await import('./message-pictures.ts')).messagePicture(await (await import('./message-parts.ts')).readMessage(bytes, contentType), key)
  for (const name of new ZipParts(bytes).names) {
    if (/\.(xml|rels)$/i.test(name)) continue
    const part = pictureBytes((max) => readPart(bytes, name, max))()
    if (part && pictureKey(part) === key) return part
  }
  return null
}
