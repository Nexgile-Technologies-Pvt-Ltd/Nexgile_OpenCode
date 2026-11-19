/**
 * UI previews (MSH-03): the HTML files UI Designer mode writes under
 * `agent_generated/ui-preview/`. As in the Coding Agent, the app puts a Preview button under
 * the turn for each preview file the turn wrote, which opens it rendered.
 *
 * ART-05 (#238): every other `.html`/`.htm` file a turn wrote or edited gets a Preview button too
 * (`htmlPreviewFiles`), with the text the turn left it with when its steps show it, so the preview
 * can say when the file changed since.
 */
import { normalizePath } from '@nexgile/core/utils'
import { filePathOf, replayEdit, stepKind } from './turn/work-log-summary'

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

/** ART-05: a page file, `.html` or `.htm`, by its path in any form. */
export const HTML_FILE_PATTERN = /\.html?$/i

/** ART-05: at most this many Preview buttons under a turn; the rest are under "+N more". */
export const HTML_PREVIEW_BUTTONS = 5

/** ART-05: one page a turn wrote or edited. */
export interface HtmlPreviewFile {
  /** The path the tool was given (relative to the session's folder, or absolute). */
  path: string
  /** A UI Designer preview (MSH-03), which opens as it always has. */
  uiDesigner: boolean
  /**
   * The text the turn left the file with: its last Write, with later edits replayed on it. Absent
   * when the turn only edited a file it did not write, or an edit did not match exactly.
   */
  content?: string
}

/**
 * ART-05: the `.html`/`.htm` files a turn wrote or edited without an error, first one first, each
 * once (paths compared in any form, so `site\\index.html` and `site/index.html` are one).
 */
export function htmlPreviewFiles(activities: readonly PreviewActivity[]): HtmlPreviewFile[] {
  const files = new Map<string, HtmlPreviewFile & { known: boolean }>()
  for (const activity of activities) {
    if (activity.type !== undefined && activity.type !== 'tool') continue
    if (activity.status === 'error' || activity.error) continue
    const kind = stepKind(activity.toolName)
    if (kind !== 'write' && kind !== 'edit') continue
    if ((activity.toolName ?? '').toLowerCase() === 'notebookedit') continue
    const path = filePathOf(activity)
    if (!path || !HTML_FILE_PATTERN.test(path)) continue
    const key = normalizePath(path).toLowerCase()
    const entry = files.get(key) ?? { path, uiDesigner: UI_PREVIEW_FILE_PATTERN.test(path), known: true }
    const written = typeof activity.toolInput?.content === 'string' ? activity.toolInput.content : undefined
    if (kind === 'write') {
      entry.content = written
      entry.known = written !== undefined
    } else if (entry.known && entry.content !== undefined) {
      const next = replayEdit(entry.content, activity.toolInput)
      if (next === null) {
        entry.known = false
        entry.content = undefined
      } else {
        entry.content = next
      }
    } else {
      // An edit of a file this turn did not write: what it left is not known from the steps.
      entry.known = false
      entry.content = undefined
    }
    files.set(key, entry)
  }
  return [...files.values()].map(({ known: _known, ...file }) => file)
}

