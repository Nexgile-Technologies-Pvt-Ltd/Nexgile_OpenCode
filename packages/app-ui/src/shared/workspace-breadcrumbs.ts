/**
 * Steps of the cloud workspace's panels kept for the next crash report (WEB-08 observability): the web host sets
 * the sink (its crash reporter, tag `area: 'workspace'`); without one, as on the desktop, a step goes nowhere.
 * Codes and reasons only, never frames, keystrokes or terminal output.
 */

export type WorkspaceBreadcrumbMessage = 'terminal_reattach' | 'browser_stream_restart' | 'browser_input_refused'

export interface WorkspaceBreadcrumb {
  message: WorkspaceBreadcrumbMessage
  data?: Record<string, string | number | boolean>
}

export type WorkspaceBreadcrumbSink = (crumb: WorkspaceBreadcrumb) => void

let sink: WorkspaceBreadcrumbSink | null = null

/** Sets where steps go; the returned function removes it again (if it is still the one set). */
export function setWorkspaceBreadcrumbSink(next: WorkspaceBreadcrumbSink): () => void {
  sink = next
  return () => {
    if (sink === next) sink = null
  }
}

export function workspaceBreadcrumb(crumb: WorkspaceBreadcrumb): void {
  try {
    sink?.(crumb)
  } catch {
    // A breadcrumb never breaks the panel that notes it
  }
}
