/**
 * SPC-08 on the document page: registers the Front matter tab of the side panel (SPC-03's `registerSpecSidePanel`)
 * for product and steering documents, before the other tabs. On the new screens (PGE-5) the front matter of any document stands beside
 * its text, as it is written, and no longer above it. Imported once by the document page; in the browser only,
 * and a hot reload removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { flagsStore } from '../../shell/flags'
import { registerSpecSidePanel } from '../editor/registries'
import { isProjectDocKind } from '../editor/status'
import { NEW_SCREENS_FLAG } from '../hooks/useNewScreens'
import { FrontMatterPanel } from './FrontMatterPanel'
import { frontMatterIn, FrontMatterText } from './FrontMatterText'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'front-matter',
    titleKey: 'specs.productDocs.frontMatter.title',
    order: 10,
    component: ({ ctx }) => createElement(FrontMatterPanel, { ctx }),
    visible: ctx => isProjectDocKind(ctx.kind),
  })
  const removeText = registerSpecSidePanel({
    id: 'front-matter-text',
    titleKey: 'specs.frame.frontMatterText',
    order: 160,
    component: ({ ctx }) => createElement(FrontMatterText, { ctx }),
    part: true,
    visible: ctx => flagsStore.isOn(ctx.orgId, NEW_SCREENS_FLAG) && frontMatterIn(ctx.editor) !== null,
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removePanel()
      removeText()
    })
}
