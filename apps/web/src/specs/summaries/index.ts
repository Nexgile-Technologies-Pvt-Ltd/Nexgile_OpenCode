/**
 * PGE-7 on the document pages, on the new screens: the bar of a one-page summary, and **One-page summary** in the menu of the product
 * overview and of a spec. In the browser only, and a hot reload removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { registerSpecDocumentBar, type SpecDocumentContext } from '../editor/registries'
import { OnePageOfDocument } from './OnePage'

/** Of a spec and of a product page, for who sees the whole project: a summary is of all of it. */
export const mayHaveSummary = (ctx: Pick<SpecDocumentContext, 'specId' | 'kind' | 'shared' | 'guest' | 'part'>): boolean => (ctx.specId !== null || ctx.kind === 'product') && !ctx.shared && !ctx.guest && !ctx.part

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentBar({ id: 'summaries.one-page', component: ({ ctx }: { ctx: SpecDocumentContext }) => createElement(OnePageOfDocument, { ctx }), visible: mayHaveSummary })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
