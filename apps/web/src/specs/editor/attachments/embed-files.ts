/**
 * EDT-3 in the editor: which files become embeds of a document, and where an embed goes once its file is ready.
 *
 * - An HTML file (`.html`, `.htm`) is a prototype; an MP4 or WebM file a video (`attachmentContentType` reads the
 *   browser's type, else the name's extension). Images stay images (`image-uploads.ts`); anything else is not taken.
 * - An embed is a block of the top level of the document (its Markdown is read there only): it goes after the
 *   top-level block the placeholder stood in, or before it when the placeholder was at its very start, and in place of
 *   an empty paragraph the placeholder stood alone in.
 */
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { ATTACHMENT_EMBED_TYPES, attachmentContentType, isAttachmentEmbedType, isAttachmentImageType, type AttachmentSummary } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { UploadFile } from '../../../host/files/signed-request'

/** The file picker's `accept` for **Insert prototype or video** and **Replace**. */
export const EMBED_ACCEPT = [...ATTACHMENT_EMBED_TYPES, '.html', '.htm', '.mp4', '.m4v', '.webm'].join(',')

/** The files a document takes, by kind: images, embeds (prototypes and videos), and how many others there were. */
export function documentFilesOf(files: ArrayLike<UploadFile> | null | undefined): { images: UploadFile[]; embeds: UploadFile[]; others: number } {
  const images: UploadFile[] = []
  const embeds: UploadFile[] = []
  let others = 0
  for (const file of Array.from(files ?? [])) {
    const type = attachmentContentType(file.name, file.type ?? '')
    if (isAttachmentImageType(type)) images.push(file)
    else if (isAttachmentEmbedType(type)) embeds.push(file)
    else others += 1
  }
  return { images, embeds, others }
}

/** Whether a file becomes an embed of the document. */
export function isEmbedFile(file: UploadFile): boolean {
  return isAttachmentEmbedType(attachmentContentType(file.name, file.type ?? ''))
}

/** The label of a new embed: the file's name. */
export function embedLabelOf(attachment: Pick<AttachmentSummary, 'name'>): string {
  return attachment.name.replace(/[\r\n]+/g, ' ').trim()
}

/**
 * The transaction putting the ready embed where its placeholder is now (`pos`), at the top level (above). Null when
 * the schema has no embed.
 */
export function insertEmbedAt(state: EditorState, pos: number, attachment: Pick<AttachmentSummary, 'url' | 'name'>, tr: Transaction = state.tr): Transaction | null {
  const type = state.schema.nodes[N.specEmbed]
  if (!type) return null
  const embed = type.create({ href: attachment.url, label: embedLabelOf(attachment) })
  const at = Math.max(0, Math.min(pos, tr.doc.content.size))
  const $at = tr.doc.resolve(at)
  if ($at.depth === 0) return tr.insert(at, embed)
  const block = $at.node(1)
  // an empty paragraph of its own (a new line the person made for it) is replaced
  if ($at.depth === 1 && block.type.name === N.paragraph && block.content.size === 0 && !block.attrs.suggestion) {
    return tr.replaceWith($at.before(1), $at.after(1), embed)
  }
  const atStart = $at.depth === 1 && $at.parentOffset === 0 && block.isTextblock
  // front matter stays first
  const where = atStart && !(block.type.name === N.frontMatter) ? $at.before(1) : $at.after(1)
  return tr.insert(where, embed)
}
