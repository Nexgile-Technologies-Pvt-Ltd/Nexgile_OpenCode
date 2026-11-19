/**
 * Runs a form-state script (ART-39, `@nexgile/shared/artifacts/form-state`) in an artifact frame of
 * a window, found by the frame's `name`. Artifact frames are sandboxed without same origin, so the
 * app's document cannot reach into them; the main process can, through the frame's WebFrameMain,
 * without anything being injected into the page's content.
 *
 * Only frames whose name starts with `ARTIFACT_FRAME_NAME_PREFIX` are reached, and only direct
 * children of the window's own document (an artifact frame, never a frame inside one).
 */
import type { WebFrameMain } from 'electron'

export const ARTIFACT_FRAME_NAME_PREFIX = 'nexgile-artifact-'

/** How long a script may take before the frame is treated as unreachable. */
const SCRIPT_TIMEOUT_MS = 2_000

export async function runInArtifactFrame(webContentsId: number | null | undefined, frameName: string, script: string): Promise<unknown> {
  if (!frameName.startsWith(ARTIFACT_FRAME_NAME_PREFIX) || webContentsId == null) return null
  const { webContents } = await import('electron')
  const contents = webContents.fromId(webContentsId)
  if (!contents || contents.isDestroyed()) return null
  const frame: WebFrameMain | undefined = contents.mainFrame.frames.find(f => f.name === frameName)
  if (!frame || frame.isDestroyed()) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      frame.executeJavaScript(script),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), SCRIPT_TIMEOUT_MS) }),
    ])
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}
