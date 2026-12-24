/**
 * A file one of the browser's steps made (a screenshot, a trace, a GIF), opened from the step rail or a recording's
 * toast. The desktop's `openStepArtifact` opens it in its app and answers nothing; the cloud runner answers where the
 * file is in the workspace's folder (`{ path }`, forward slashes, copied there first when it was kept elsewhere), and
 * the web app opens that with the app's file handler (`onOpenFile`): a picture or a GIF in the app's preview, read from
 * the runner, and anything it cannot show as WEB-09's download.
 */

import type { BrowserStep } from '@nexgile/shared/protocol'

/** The runner file to open for `openStepArtifact`'s answer, or null when there is nothing more to do (the desktop). */
export function stepArtifactFile(answer: unknown, workspaceRoot: string | null | undefined): string | null {
  if (!answer || typeof answer !== 'object') return null
  const path = (answer as { path?: unknown }).path
  if (typeof path !== 'string' || path.length === 0 || !workspaceRoot) return null
  const parts = path.split('/')
  // Only a place inside the workspace's folder
  if (path.startsWith('/') || parts.some(part => part === '..' || part === '')) return null
  return `${workspaceRoot.replace(/\/+$/, '')}/${path}`
}

/** A file that a page gave the person who drives it: its name, where it is, and which kind it is. */
export interface SavedFile {
  stepId: string
  name: string
  path: string
  kind: 'download' | 'pdf'
}

/** The files among a browser's steps that a page gave to the person: its downloads and the pages saved as a PDF. */
export function savedFiles(steps: readonly BrowserStep[]): SavedFile[] {
  const files: SavedFile[] = []
  for (const step of steps) {
    const artifact = step.artifact
    if (!artifact || (artifact.kind !== 'download' && artifact.kind !== 'pdf')) continue
    files.push({ stepId: step.id, name: artifact.path.split(/[\\/]/).pop() || artifact.path, path: artifact.path, kind: artifact.kind })
  }
  return files
}
