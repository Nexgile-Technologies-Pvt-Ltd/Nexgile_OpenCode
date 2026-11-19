/**
 * UI previews (MSH-03): the HTML files UI Designer mode writes. As in the Coding Agent, the app
 * puts a Preview button under the turn for each preview file the turn wrote, which opens it
 * rendered.
 *
 * ART-04: previews live in the session's own folder in the app's workspace data,
 * `sessions/<id>/ui-preview/<name>.html`, never in the person's folder; Save to folder copies one
 * there. Chats from before wrote `agent_generated/ui-preview/<name>.html` in the person's folder,
 * and those still open.
 */

/** A preview in the session's own folder: `…/sessions/<id>/ui-preview/<name>.html`, absolute. */
export const SESSION_UI_PREVIEW_FILE_PATTERN = /[\\/]sessions[\\/][^\\/]+[\\/]ui-preview[\\/][^\\/]+\.html$/i

/** An older preview in the person's folder: `agent_generated/ui-preview/<name>.html`, relative or absolute. */
export const PROJECT_UI_PREVIEW_FILE_PATTERN = /(^|[\\/])agent_generated[\\/]ui-preview[\\/][^\\/]+\.html$/i

/** True for a preview file's path, in the session's folder or (older chats) the person's folder. */
export function isUiPreviewFile(path: string): boolean {
  return SESSION_UI_PREVIEW_FILE_PATTERN.test(path) || PROJECT_UI_PREVIEW_FILE_PATTERN.test(path)
}

/** True for a preview in the session's own folder: the ones Save to folder copies. */
export function isSessionUiPreview(path: string): boolean {
  return SESSION_UI_PREVIEW_FILE_PATTERN.test(path) && !PROJECT_UI_PREVIEW_FILE_PATTERN.test(path)
}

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
    if (path && isUiPreviewFile(path) && !files.includes(path)) files.push(path)
  }
  return files
}

/** The file name a Preview button shows (`login-screen.html`). */
export function uiPreviewName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
