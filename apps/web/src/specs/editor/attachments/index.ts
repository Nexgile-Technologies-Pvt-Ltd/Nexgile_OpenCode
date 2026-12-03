/**
 * SPC-17 on the document pages: **Insert image** in the document toolbar (`registerSpecDocumentAction`) while the
 * person edits a document of the web page's editor (its upload plugin is there). It opens the browser's file picker
 * for PNG, JPEG, GIF and WebP; each picked file is uploaded where the caret is, with its placeholder
 * (`image-uploads.ts`). Imported once by each document page; in the browser only, and a hot reload removes the
 * registration before the module runs again.
 */
import { registerSpecDocumentAction, type SpecDocumentContext } from '../registries'
import { IMAGE_ACCEPT, imageUploadsOf } from './image-uploads'

export const INSERT_IMAGE_ACTION_ID = 'attachments.insert-image'

export function insertImageVisible(ctx: SpecDocumentContext): boolean {
  return ctx.mode === 'editing' && ctx.editor !== null && !ctx.editor.isDestroyed && imageUploadsOf(ctx.editor.state) !== null
}

/** Opens the file picker; the picked images are uploaded at the caret. */
export function pickImages(ctx: SpecDocumentContext, doc: Document = document): void {
  const editor = ctx.editor
  if (!editor) return
  const input = doc.createElement('input')
  input.type = 'file'
  input.accept = IMAGE_ACCEPT
  input.multiple = true
  input.hidden = true
  input.setAttribute('data-insert-image-input', '')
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
    labelKey: 'specs.editor.attachments.insertImage',
    placement: 'toolbar',
    visible: insertImageVisible,
    run: (ctx) => pickImages(ctx),
  })
  if (import.meta.hot) import.meta.hot.dispose(() => remove())
}
