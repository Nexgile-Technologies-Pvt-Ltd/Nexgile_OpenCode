/**
 * Feeds the diagnostics Monaco's language services report for open files (TypeScript and
 * JavaScript syntax, JSON, CSS, HTML) into the status bar's problems list (lib/editor-status.ts).
 * Markers from language servers are left out: language-client.ts reports those itself.
 */

import { setFileProblems, type Problem, type ProblemSeverity } from '@/lib/editor-status'
import { monaco } from './monaco'
import { fileModels } from './file-models'
import { LSP_OWNER_PREFIX } from './language-client'

function severityOf(severity: monaco.MarkerSeverity): ProblemSeverity | null {
  if (severity === monaco.MarkerSeverity.Error) return 'error'
  if (severity === monaco.MarkerSeverity.Warning) return 'warning'
  if (severity === monaco.MarkerSeverity.Info) return 'info'
  return null // hints are not problems
}

/** Problems for one file from its Monaco markers. Exported for tests. */
export function problemsFromMarkers(path: string, markers: readonly monaco.editor.IMarker[]): Problem[] {
  const problems: Problem[] = []
  for (const marker of markers) {
    // Language servers report their own problems, for open and closed files (language-client.ts)
    if (marker.owner.startsWith(LSP_OWNER_PREFIX)) continue
    const severity = severityOf(marker.severity)
    if (!severity) continue
    problems.push({
      path,
      line: marker.startLineNumber,
      column: marker.startColumn,
      severity,
      message: marker.message,
      ...(marker.owner ? { source: marker.owner } : {}),
      ...(marker.code ? { code: typeof marker.code === 'string' ? marker.code : marker.code.value } : {}),
    })
  }
  return problems
}

let started = false

/** Starts listening (once); called when the first editor is created. */
export function trackEditorProblems(): void {
  if (started) return
  started = true
  monaco.editor.onDidChangeMarkers((uris) => {
    for (const uri of uris) {
      // Only the workbench's files: diff views and other in-memory models are not files
      if (uri.scheme !== 'file') continue
      const path = fileModels.pathForUri(uri.toString())
      if (!path) continue
      setFileProblems(path, problemsFromMarkers(path, monaco.editor.getModelMarkers({ resource: uri })))
    }
  })
}
