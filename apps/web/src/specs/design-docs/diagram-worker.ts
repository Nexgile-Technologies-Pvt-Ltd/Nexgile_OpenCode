/** Draws the diagrams of the page, one after the other, in a thread of its own that `diagram-drawer.ts` ends when one takes too long. */
import { renderRawInlineMermaidSvg } from '@nexgile/ui/markdown/mermaid-raw-svg'
import type { DiagramReply, DiagramRequest } from './diagram-drawer'
import { previewOf } from './mermaid-preview'

const scope = self as unknown as { onmessage: ((event: { data: DiagramRequest }) => void) | null; postMessage(reply: DiagramReply): void; document?: object }

/**
 * ELK, which places the boxes, takes a thread without a `document` for one of its own and answers the messages itself, so that
 * `beautiful-mermaid` finds nothing to ask. That one knows it and writes to `self` meanwhile, which a thread of a browser refuses. So
 * both are there while ELK starts, which is in the first drawing.
 */
Object.defineProperty(scope, 'self', { value: scope, writable: true, configurable: true })
scope.document = {}
renderRawInlineMermaidSvg('flowchart LR\n  A --> B')
delete scope.document

scope.onmessage = ({ data }) => scope.postMessage({ id: data.id, preview: previewOf(data.source, renderRawInlineMermaidSvg) })
scope.postMessage({ isReady: true })
