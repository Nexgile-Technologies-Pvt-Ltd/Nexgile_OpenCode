/** What draws the diagrams of documents, answers and features: the chat's renderer, whose text DOMPurify has cleaned. */
export type RenderDiagram = (code: string) => string

/** One request for all who ask at the same time. Code that did not arrive, such as without a network for a moment, is asked for again by the next one. */
export function loadedOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null
  return () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    }))
}

/** Loaded the first time a diagram shows: it brings `beautiful-mermaid`, which the page's first load does without. */
export const loadDiagramRenderer: () => Promise<RenderDiagram> = loadedOnce(() => import('@nexgile/ui/markdown/mermaid-inline-svg').then((m) => m.renderInlineMermaidSvg))
