/** TRC-9: the mark of a document that rests on restricted sources, above every document; not for a guest. In the browser only. */
import { createElement } from 'react'
import { registerSpecDocumentBar } from '../editor/registries'
import { DocumentMark } from './DocumentMark'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentBar({
    id: 'restricted.mark',
    component: ({ ctx }) => createElement(DocumentMark, { ctx }),
    part: true,
    shared: true,
    visible: (ctx) => ctx.guest !== true,
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
