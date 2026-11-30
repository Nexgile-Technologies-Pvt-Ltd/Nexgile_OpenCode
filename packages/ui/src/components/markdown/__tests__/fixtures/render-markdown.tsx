/** `Markdown` as the app renders it, to static HTML (react-dom/server), for the corpus and snapshot tests. */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../../Markdown'

export function renderMarkdown(markdown: string, props: Partial<React.ComponentProps<typeof Markdown>> = {}): string {
  return renderToStaticMarkup(<Markdown {...props}>{markdown}</Markdown>)
}
