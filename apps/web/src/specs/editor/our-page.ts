import type { ClipboardLike } from './pasted-code'

/** The type in which a copied part of a document stands on the clipboard as the editor wrote it, beside the page for other programs (`copy-out.ts`). */
export const OUR_PAGE = 'application/x-nexgile-document'

/** The clipboard as the editor and the fields of this app read it: a part of a document of ours is what it was there. */
export const clipboardOf = (data: DataTransfer): ClipboardLike => ({
  types: Array.from(data.types ?? []),
  getData: (type) => (type === 'text/html' && data.getData(OUR_PAGE)) || data.getData(type),
})
