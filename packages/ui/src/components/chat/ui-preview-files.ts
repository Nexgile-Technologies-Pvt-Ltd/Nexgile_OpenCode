/**
 * UI previews (MSH-03): the HTML files UI Designer mode writes under
 * `agent_generated/ui-preview/`. As in the Coding Agent, the app puts a Preview button under
 * the turn for each preview file the turn wrote, which opens it rendered.
 */

/** A preview file's path: `agent_generated/ui-preview/<name>.html`, relative or absolute. */
export const UI_PREVIEW_FILE_PATTERN = /(^|[\\/])agent_generated[\\/]ui-preview[\\/][^\\/]+\.html$/i

const FILE_TOOLS = new Set(['write', 'edit', 'multiedit'])

interface PreviewActivity {
  type?: string
  status?: string
  error?: string
  toolName?: string
  toolInput?: Record<string, unknown>
}

function toolPath(input: Record<string, unknown> | undefined): string | undefined {
  const path = input?.file_path ?? input?.path
  return typeof path === 'string' && path.trim() ? path.trim() : undefined
}

/** The preview files a turn wrote or edited without an error, first write first, each once. */
export function uiPreviewFiles(activities: readonly PreviewActivity[]): string[] {
  const files: string[] = []
  for (const activity of activities) {
    if (activity.type !== undefined && activity.type !== 'tool') continue
    if (activity.status === 'error' || activity.error) continue
    if (!FILE_TOOLS.has((activity.toolName ?? '').toLowerCase())) continue
    const path = toolPath(activity.toolInput)
    if (path && UI_PREVIEW_FILE_PATTERN.test(path) && !files.includes(path)) files.push(path)
  }
  return files
}

/** The file name a Preview button shows (`login-screen.html`). */
export function uiPreviewName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
