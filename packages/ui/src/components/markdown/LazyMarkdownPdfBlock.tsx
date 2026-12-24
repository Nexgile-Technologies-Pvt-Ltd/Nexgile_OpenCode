/**
 * PDF previews in Markdown, loaded on first use. The viewer (react-pdf and pdf.js, about
 * 430 KB) stays out of the app's startup code; until it arrives the block keeps its place.
 */

import * as React from 'react'
import { lazyPart } from '../ui/lazy-part'
import type { MarkdownPdfBlockProps } from './MarkdownPdfBlock'

const PdfBlock = lazyPart(() => import('./MarkdownPdfBlock').then(m => ({ default: m.MarkdownPdfBlock })))

export function MarkdownPdfBlock(props: MarkdownPdfBlockProps) {
  return (
    <React.Suspense fallback={<div className={`${props.className ?? ''} min-h-24 rounded-md bg-foreground/5`} data-pdf-loading="" />}>
      <PdfBlock {...props} />
    </React.Suspense>
  )
}
