/** From a line of a workflow to its step in the picture (STU-6). */
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { nameOfStep, pictureOf, type PictureLane, type PictureStep } from '@nexgile/agent-picture'

const WORKFLOW = /^workflows\/([^/]+)\.yaml$/
/** The workflow in this file, or null for another kind of file. */
export const workflowIn = (path: string): string | null => WORKFLOW.exec(path)?.[1] ?? null

/** The name of the innermost step that the line belongs to, as the address of the picture has it. Null for a line outside of all steps. */
export function stepAtLine(files: PackageFiles, path: string, line: number): string | null {
  const look = lookAt(files, path)
  if (!look) return null
  const picture = pictureOf(path, look.value, [])
  const hasLine = (step: PictureStep) => {
    const lines = look.linesOf(step.path)
    return lines !== undefined && lines.from <= line && line <= lines.to
  }
  let found: PictureStep | null = null
  let lanes: (PictureLane | null)[] = [picture.main, picture.failure]
  while (lanes.length > 0) {
    const step = lanes.flatMap((lane) => lane?.steps ?? []).find(hasLine)
    if (!step) break
    found = step
    lanes = [...step.lanes, step.failure]
  }
  return found && nameOfStep(picture, found)
}
