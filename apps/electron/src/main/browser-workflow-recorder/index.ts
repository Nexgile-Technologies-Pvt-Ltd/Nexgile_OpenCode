/**
 * Workflow recording in the browser (issue #76, CW-55). The user records a task once in the
 * built-in browser; it is saved as a workspace skill, so mentioning it in chat has the agent repeat
 * the steps with its browser tool (in the built-in browser or, when chosen, the user's Chrome).
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SaveWorkflowRequest, SaveWorkflowResult } from '../../shared/browser-workflow-types'
import { buildWorkflowSkill, workflowSlug } from '../../shared/browser-workflow-steps'

export { WorkflowRecorder, isAppPageUrl, isRecordablePageUrl, parseReportedStep, type RecordableContents } from './recorder'
export { buildWorkflowSkill, describeStep, mergeStep, workflowSlug } from '../../shared/browser-workflow-steps'
export { WORKFLOW_SIGNAL_PREFIX } from './capture-script'

/** Writes the workflow as `<skillsDir>/<slug>/SKILL.md`, never over an existing skill. */
export function saveWorkflowSkill(skillsDir: string, request: SaveWorkflowRequest, recordedAt: Date = new Date()): SaveWorkflowResult {
  const name = request.name.replace(/\s+/g, ' ').trim()
  if (!name) throw new Error('Give the workflow a name')
  if (request.steps.length === 0) throw new Error('The recording has no steps')
  mkdirSync(skillsDir, { recursive: true })
  const taken = new Set(existsSync(skillsDir) ? readdirSync(skillsDir) : [])
  const slug = workflowSlug(name, taken)
  const dir = join(skillsDir, slug)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'SKILL.md')
  writeFileSync(path, buildWorkflowSkill({ ...request, name }, recordedAt), { encoding: 'utf8', flag: 'wx' })
  return { slug, name, path }
}
