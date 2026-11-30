/**
 * Pure helpers for page thumbnail capture — NO electron imports, so this is
 * unit-testable under bun. The capture itself is the host's (`ThumbnailCapture`):
 * the desktop's hidden window (apps/electron `main/thumbnail-capture.ts`) or the
 * runner's sealed page (`@nexgile/browser-host` `captureHtmlToJpeg`, RUN-15).
 *
 * The capture renders the page exactly as PageFrame does: the page HTML is the
 * srcDoc of an opaque sandboxed iframe (never `allow-same-origin`), and the
 * trusted host posts the `craft-pages/v1` init message so data-driven pages
 * paint with their snapshot. No action bridge — a poster never executes source
 * actions.
 */

import type { PageDataSnapshot, PageKind } from '@nexgile/shared/pages/types'

/** Logical render viewport (16:10) the offscreen window uses. */
export const THUMB_LOGICAL_WIDTH = 1000
export const THUMB_LOGICAL_HEIGHT = 625
/** Stored poster width (height derived 16:10); keeps some retina crispness. */
export const THUMB_OUTPUT_WIDTH = 800
export const THUMB_OUTPUT_HEIGHT = 500
/** JPEG quality for the stored poster. */
export const THUMB_JPEG_QUALITY = 82

export interface ThumbnailCaptureOptions {
  /** The dark colour scheme (`prefers-color-scheme: dark`). */
  dark?: boolean
  /** How long the document has to load, paint and run its scripts (the host's default when unset). */
  settleMs?: number
  /** Nothing loads from the network or the disk: artifact posters. */
  offline?: boolean
  /** What is drawn (an artifact's type, or `page`), for the host's log only. */
  type?: string
}

/**
 * The host's capture: renders `html` at the logical size and returns the poster JPEG
 * (`THUMB_OUTPUT_WIDTH` by `THUMB_OUTPUT_HEIGHT`), or null when nothing was painted.
 */
export type ThumbnailCapture = (html: string, options: ThumbnailCaptureOptions) => Promise<Uint8Array | null>

/**
 * What became of one poster after its capture, for a host that logs without names (the runner: an
 * artifact's id holds its name, a page's slug too). `skipped` leaves the placeholder: `empty` nothing
 * was painted, `deleted` the artifact or page went during the capture (nothing written), `disk_full`
 * or `write_failed` the files could not be written (nothing half-written is left).
 */
export interface ThumbnailOutcome {
  kind: 'artifact' | 'page'
  /** The artifact's type, or `page`. */
  type: string
  result: 'written' | 'skipped'
  reason?: 'empty' | 'deleted' | 'disk_full' | 'write_failed'
}

/** `disk_full` for a full disk or quota, else `write_failed`. */
export function writeFailureReason(error: unknown): 'disk_full' | 'write_failed' {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOSPC' || code === 'EDQUOT' ? 'disk_full' : 'write_failed'
}

/** Same sandbox rule as PageFrame: static = inert, interactive/live = scripts+forms, never same-origin. */
export function sandboxForKind(kind: PageKind): string {
  return kind === 'static' ? '' : 'allow-scripts allow-forms'
}

/** Escape a string for safe embedding inside a double-quoted HTML attribute (srcdoc). */
export function escapeSrcdocAttribute(html: string): string {
  return html
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Build the trusted host document loaded into the offscreen window. It embeds
 * the page content in a sandboxed iframe and delivers the data snapshot once
 * via the same bridge PageFrame uses. Returns a full HTML string; the caller
 * loads it with `loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))`.
 */
export function buildThumbnailHostHtml(input: {
  content: string
  slug: string
  kind: PageKind
  snapshot: PageDataSnapshot | null
}): string {
  const sandbox = sandboxForKind(input.kind)
  const srcdoc = escapeSrcdocAttribute(input.content)
  // JSON embedded in a script; </script> in data is the only real hazard.
  const snapshotJson = JSON.stringify(input.snapshot).replace(/<\/script>/gi, '<\\/script>')
  const page = JSON.stringify({ slug: input.slug, kind: input.kind })

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: ${THUMB_LOGICAL_WIDTH}px; height: ${THUMB_LOGICAL_HEIGHT}px; overflow: hidden; background: #ffffff; }
  iframe { border: 0; width: 100%; height: 100%; display: block; background: #ffffff; }
</style>
</head>
<body>
<iframe id="frame" sandbox="${sandbox}" referrerpolicy="no-referrer" srcdoc="${srcdoc}"></iframe>
<script>
  var PAGE = ${page};
  var SNAPSHOT = ${snapshotJson};
  var frame = document.getElementById('frame');
  function deliver() {
    try {
      frame.contentWindow.postMessage(
        { protocol: 'craft-pages/v1', type: 'init', payload: { page: PAGE, nonce: 'preview', snapshot: SNAPSHOT } },
        '*'
      );
    } catch (e) { /* opaque-origin race — the ready handler retries */ }
  }
  frame.addEventListener('load', deliver);
  window.addEventListener('message', function (event) {
    var m = event.data;
    if (m && m.protocol === 'craft-pages/v1' && m.type === 'ready') deliver();
  });
</script>
</body>
</html>`
}
