/**
 * EDT-3 adds **Insert prototype or video** beside it: the picker takes HTML, MP4 and WebM files, each uploaded where the
 * caret is and placed as an embed block once ready.
 *
 * SPC-17 on the document pages: **Insert image** in the document toolbar (`registerSpecDocumentAction`) while the
 * person edits a document of the web page's editor (its upload plugin is there). It opens the browser's file picker
 * for PNG, JPEG, GIF and WebP; each picked file is uploaded where the caret is, with its placeholder
 * (`image-uploads.ts`). Imported once by each document page; in the browser only, and a hot reload removes the
 * registration before the module runs again.
 */
import { Clapperboard, ImagePlus } from 'lucide-react'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../registries'
import { EMBED_ACCEPT } from './embed-files'
import { IMAGE_ACCEPT, imageUploadsOf } from './image-uploads'

export const INSERT_IMAGE_ACTION_ID = 'attachments.insert-image'
export const INSERT_EMBED_ACTION_ID = 'attachments.insert-embed'

export function insertImageVisible(ctx: SpecDocumentContext): boolean {
  return ctx.mode === 'editing' && ctx.editor !== null && !ctx.editor.isDestroyed && imageUploadsOf(ctx.editor.state) !== null
}

/** Opens the file picker; the picked images are uploaded at the caret. */
export function pickImages(ctx: SpecDocumentContext, doc: Document = document): void {
  pickFiles(ctx, IMAGE_ACCEPT, 'data-insert-image-input', doc)
}

/** EDT-3: opens the file picker for prototypes and videos; each is uploaded at the caret and placed as an embed. */
export function pickEmbeds(ctx: SpecDocumentContext, doc: Document = document): void {
  pickFiles(ctx, EMBED_ACCEPT, 'data-insert-embed-input', doc)
}

function pickFiles(ctx: SpecDocumentContext, accept: string, marker: string, doc: Document): void {
  const editor = ctx.editor
  if (!editor) return
  const input = doc.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.multiple = true
  input.hidden = true
  input.setAttribute(marker, '')
  input.addEventListener(
    'change',
    () => {
      const files = Array.from(input.files ?? [])
      input.remove()
      if (files.length === 0 || editor.isDestroyed) return
      editor.commands.focus()
      imageUploadsOf(editor.state)?.start(files)
    },
    { once: true },
  )
  input.addEventListener('cancel', () => input.remove(), { once: true })
  doc.body.append(input)
  input.click()
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: INSERT_IMAGE_ACTION_ID,
    icon: ImagePlus,
    labelKey: 'specs.editor.attachments.insertImage',
    placement: 'toolbar',
    place: 'slash',
    part: true,
    visible: insertImageVisible,
    run: (ctx) => pickImages(ctx),
  })
  const removeEmbeds = registerSpecDocumentAction({
    id: INSERT_EMBED_ACTION_ID,
    icon: Clapperboard,
    labelKey: 'specs.editor.embeds.insert',
    placement: 'toolbar',
    place: 'slash',
    part: true,
    visible: insertImageVisible,
    run: (ctx) => pickEmbeds(ctx),
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      remove()
      removeEmbeds()
    })
}
