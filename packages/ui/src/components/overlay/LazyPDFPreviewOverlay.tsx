/**
 * The PDF preview overlay, loaded when a PDF is first opened. The viewer (react-pdf and
 * pdf.js, about 430 KB) stays out of the app's startup code.
 */

import * as React from 'react'
import { lazyPart } from '../ui/lazy-part'
import type { PDFPreviewOverlayProps } from './PDFPreviewOverlay'

const Overlay = lazyPart(() => import('./PDFPreviewOverlay').then(m => ({ default: m.PDFPreviewOverlay })))

export function PDFPreviewOverlay(props: PDFPreviewOverlayProps) {
  return (
    <React.Suspense fallback={null}>
      <Overlay {...props} />
    </React.Suspense>
  )
}

export type { PDFPreviewOverlayProps }
