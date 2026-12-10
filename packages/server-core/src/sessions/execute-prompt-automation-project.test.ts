import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { SessionManager } from './SessionManager.ts'

// Issue #78: a scheduled task made from a project carries `projectId`, and the
// session each run starts belongs to that project. When the project is gone the
// run fails with a reason (recorded in the task's history) instead of quietly
// running in the workspace.

describe('executePromptAutomation with a project', () => {
  let tmpRoot: string
  let sm: SessionManager
  let created: Array<Record<string, unknown>>

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'exec-prompt-automation-project-'))
    sm = new SessionManager()
    created = []
    ;(sm as unknown as { createSession: unknown }).createSession = async (_ws: string, options: Record<string, unknown>) => {
      created.push(options)
      return { id: 'test-sess' }
    }
    ;(sm as unknown as { sendEvent: unknown }).sendEvent = () => {}
    ;(sm as unknown as { sendMessage: unknown }).sendMessage = async () => {}
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('starts the session in the project', async () => {
    const project = createProject(tmpRoot, { name: 'Release' })
    const result = await sm.executePromptAutomation({
      workspaceId: 'ws_test',
      workspaceRootPath: tmpRoot,
      prompt: 'write the digest',
      projectId: project.id,
    })
    expect(result.sessionId).toBe('test-sess')
    expect(created).toHaveLength(1)
    expect(created[0]!.projectId).toBe(project.id)
  })

  it('leaves workspace schedules without a project', async () => {
    await sm.executePromptAutomation({ workspaceId: 'ws_test', workspaceRootPath: tmpRoot, prompt: 'x' })
    expect(created[0]!.projectId).toBeUndefined()
  })

  it('refuses to run while the project is archived (PRJ-04)', async () => {
    const project = createProject(tmpRoot, { name: 'Paused' })
    updateProject(tmpRoot, project.slug, { archivedAt: Date.now() })
    await expect(sm.executePromptAutomation({
      workspaceId: 'ws_test',
      workspaceRootPath: tmpRoot,
      prompt: 'x',
      projectId: project.id,
    })).rejects.toThrow('is archived')
    expect(created).toHaveLength(0)
  })

  it('skips a scheduled run of an archived project and records why (PRJ-04)', async () => {
    const project = createProject(tmpRoot, { name: 'Paused' })
    updateProject(tmpRoot, project.slug, { archivedAt: Date.now() })
    await sm.runReadyPrompts('ws_test', tmpRoot, [
      { sessionId: undefined, matcherId: 'abc123', prompt: 'x', mentions: [], projectId: project.id },
    ])
    expect(created).toHaveLength(0)
    // The history line is written in the background
    const historyPath = join(tmpRoot, 'automations-history.jsonl')
    // (the file can exist before its line is in it)
    let history = ''
    for (let i = 0; i < 50 && !history.includes('project archived'); i++) {
      await new Promise(r => setTimeout(r, 10))
      history = existsSync(historyPath) ? readFileSync(historyPath, 'utf-8') : ''
    }
    expect(history).toContain('project archived')
  })

  it('refuses to run when the project no longer exists', async () => {
    await expect(sm.executePromptAutomation({
      workspaceId: 'ws_test',
      workspaceRootPath: tmpRoot,
      prompt: 'x',
      projectId: 'proj_gone',
    })).rejects.toThrow('no longer exists')
    expect(created).toHaveLength(0)
  })
})
