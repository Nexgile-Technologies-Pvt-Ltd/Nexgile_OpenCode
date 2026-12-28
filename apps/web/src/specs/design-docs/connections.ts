/**
 * **Connections** in the bar of a document (PGE-2): what it is connected with. Until there is a window of its own for that
 * (LNK-2), it opens what the panel has today: the links in the text, or what links to it.
 */
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { holdsLinks } from './links-model'

/** A guest sees no other document, so there is nothing to show. */
export const hasConnections = (ctx: Pick<SpecDocumentContext, 'shared' | 'guest'>): boolean => !ctx.shared && !ctx.guest

export const openConnections = (ctx: SpecDocumentContext): void => showSpecSidePanel(holdsLinks(ctx) ? 'design-docs.links' : 'design-docs.backlinks')
