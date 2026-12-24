/**
 * Mermaid diagrams, loaded on first use. The renderer (beautiful-mermaid with the elkjs layout
 * engine, about 1.5 MB) stays out of the app's startup code; until it arrives the block keeps
 * its space and shows the diagram's source.
 */

import * as React from 'react'
import { lazyPart } from '../ui/lazy-part'
import type { MarkdownMermaidBlockProps } from './MarkdownMermaidBlock'

const MermaidBlock = lazyPart(() => import('./MarkdownMermaidBlock').then(m => ({ default: m.MarkdownMermaidBlock })))

export function MarkdownMermaidBlock(props: MarkdownMermaidBlockProps) {
  return (
    <React.Suspense
      fallback={(
        <pre
          className={`${props.className ?? ''} overflow-auto rounded-md p-3 text-xs text-muted-foreground`}
          style={props.minHeight ? { minHeight: props.minHeight } : undefined}
          data-mermaid-loading=""
        >
          {props.code}
        </pre>
      )}
    >
      <MermaidBlock {...props} />
    </React.Suspense>
  )
}
