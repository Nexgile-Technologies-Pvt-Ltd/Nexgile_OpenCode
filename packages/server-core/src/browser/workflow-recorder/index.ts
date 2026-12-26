/**
 * Workflow recording in the browser (issue #76, CW-55). The user records a task once in the
 * built-in browser; it is saved as a workspace skill, so mentioning it in chat has the agent repeat
 * the steps with its browser tool (in the built-in browser or, when chosen, the user's Chrome).
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { join, relative, sep } from 'path'
import type { SaveJourneyTestResult, SaveWorkflowRequest, SaveWorkflowResult, RecordedStep } from '@nexgile/shared/browser-workflow/types'
import { buildWorkflowSkill, workflowSlug } from '@nexgile/shared/browser-workflow/steps'
import { buildJourneyTest, journeyFileName, type JourneyAccount } from '@nexgile/shared/browser-workflow/journey-test'
import { journeyFolder } from '@nexgile/shared/journeys'
import { readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { parseSecretRef } from '@nexgile/shared/config/browser-project-file'

export { BROWSER_EMPTY_STATE_PAGE, WorkflowRecorder, isAppPageUrl, isRecordablePageUrl, parseDialogAnswer, parseReportedStep, type RecordableContents } from './recorder'
export { PAGE_DIALOG_ANSWERED_EVENT } from '@nexgile/shared/browser-workflow/types'
export { buildWorkflowSkill, describeStep, mergeStep, workflowSlug } from '@nexgile/shared/browser-workflow/steps'
export { WORKFLOW_RECORDER_WORLD_ID, WORKFLOW_SIGNAL_PREFIX } from './capture-script'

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

/** The test accounts of the folder's `.nexgile/browser.json`, by their plain email or user name. */
function journeyAccounts(folder: string): JourneyAccount[] {
  try {
    const read = readBrowserProjectFile(folder)
    if (!read.exists) return []
    const plain = (raw: string | undefined, field: 'email' | 'username') => {
      if (raw === undefined) return undefined
      const ref = parseSecretRef(raw, field)
      return ref.ok && ref.ref.kind === 'literal' ? ref.ref.value : undefined
    }
    return read.parsed.environments.flatMap(environment => Object.entries(environment.accounts).map(([account, config]) => ({
      account,
      email: plain(config.email, 'email'),
      username: plain(config.username, 'username'),
    })))
  } catch {
    return []
  }
}

/**
 * Record test (BRW-09): writes the steps as a Playwright journey in the folder's e2e folder
 * (`e2e/<name>.spec.ts`), never over an existing file: a name already taken gets `-2`, `-3`, ….
 * Passwords were never recorded; the test reads them from `E2E_` variables.
 */
export function saveJourneyTest(folder: string, request: { name: string; steps: RecordedStep[] }, recordedAt: Date = new Date()): SaveJourneyTestResult {
  const name = request.name.replace(/\s+/g, ' ').trim()
  if (!name) throw new Error('Give the test a name')
  if (request.steps.length === 0) throw new Error('The recording has no steps')
  const dir = journeyFolder(folder)
  mkdirSync(dir, { recursive: true })
  const accounts = journeyAccounts(folder)
  // The number goes behind the file's name, not into the text the name is made of: a name in Chinese leaves nothing of
  // it there, and a long one is cut
  const fileName = journeyFileName(name)
  for (let attempt = 1; attempt <= 100; attempt++) {
    const path = join(dir, attempt === 1 ? fileName : fileName.replace(/\.spec\.ts$/, `-${attempt}$&`))
    if (existsSync(path)) continue
    const title = attempt === 1 ? name : `${name} ${attempt}`
    const test = buildJourneyTest({ name: title, steps: request.steps, accounts, recordedAt })
    writeFileSync(path, test.file, { encoding: 'utf8', flag: 'wx' })
    return { path, relative: relative(folder, path).split(sep).join('/'), variables: test.variables, stepCount: test.stepCount }
  }
  throw new Error(`There are already 100 tests named ${fileName}`)
}
