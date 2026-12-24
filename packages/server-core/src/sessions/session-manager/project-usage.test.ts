/**
 * PRJ-10 (issue #212): the project's spend is the sum of its sessions' cost, each finished turn
 * goes into the project's ledger, and a reached cost limit refuses new turns and scheduled runs.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createProject, getProjectPath, readProjectUsageRecords, updateProject } from '@nexgile/shared/projects'
import { costLimitRefusal, getProjectUsageSummary, projectUsageSessions, recordProjectTurnUsage } from './project-usage'
import type { ManagedSession } from './managed-session'

let tempDir: string
let workspace: { id: string; rootPath: string }

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-usage-server-'))
  workspace = { id: 'ws1', rootPath: join(tempDir, 'workspace') }
})

afterEach(() => {
  if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true })
})

function session(partial: Partial<ManagedSession> & { id: string }): ManagedSession {
  return {
    workspace: { id: workspace.id, rootPath: workspace.rootPath },
    messages: [],
    ...partial,
  } as unknown as ManagedSession
}

describe('project spend', () => {
  it('is the sum of the cost of the project\'s sessions in this workspace, archived ones included', async () => {
    const project = createProject(workspace.rootPath, { name: 'Launch' })
    const other = createProject(workspace.rootPath, { name: 'Other' })
    const sessions = [
      session({ id: 'a', name: 'Draft', projectId: project.id, tokenUsage: { costUsd: 1.5, outputTokens: 10 } as never }),
      session({ id: 'b', name: 'Old', projectId: project.id, isArchived: true, tokenUsage: { costUsd: 0.25, outputTokens: 5 } as never }),
      session({ id: 'c', projectId: other.id, tokenUsage: { costUsd: 9, outputTokens: 1 } as never }),
      session({ id: 'd', projectId: project.id }),
      { ...session({ id: 'e', projectId: project.id, tokenUsage: { costUsd: 7, outputTokens: 1 } as never }), workspace: { id: 'ws2', rootPath: '/x' } } as ManagedSession,
    ]
    expect(projectUsageSessions(sessions, workspace.id, project.id).map(s => s.id)).toEqual(['a', 'b', 'd'])
    const summary = await getProjectUsageSummary(sessions, workspace, project.slug)
    expect(summary!.spentUsd).toBeCloseTo(1.75, 10)
    expect(summary!.bySession.map(r => r.key)).toEqual(['a', 'b'])
    expect(await getProjectUsageSummary(sessions, workspace, 'nope')).toBeNull()
  })
})

describe('cost limit', () => {
  it('refuses once the spend reaches the limit, with the reason, and lets work go on once it is raised or removed', async () => {
    const project = createProject(workspace.rootPath, { name: 'Launch' })
    const sessions = [session({ id: 'a', projectId: project.id, tokenUsage: { costUsd: 2.5, outputTokens: 10 } as never })]

    // No limit: never refused. Sessions outside a project: never refused.
    expect(await costLimitRefusal(sessions, workspace, project.id)).toBeNull()
    expect(await costLimitRefusal(sessions, workspace, undefined)).toBeNull()

    updateProject(workspace.rootPath, project.slug, { costLimitUsd: 2 })
    const refusal = await costLimitRefusal(sessions, workspace, project.id)
    expect(refusal).toContain('$2.00 cost limit ($2.50 spent)')
    expect(refusal).toContain('Raise or remove the limit')

    updateProject(workspace.rootPath, project.slug, { costLimitUsd: 5 })
    expect(await costLimitRefusal(sessions, workspace, project.id)).toBeNull()
    updateProject(workspace.rootPath, project.slug, { costLimitUsd: 2.5 })
    expect(await costLimitRefusal(sessions, workspace, project.id)).not.toBeNull()
    updateProject(workspace.rootPath, project.slug, { costLimitUsd: null })
    expect(await costLimitRefusal(sessions, workspace, project.id)).toBeNull()
  })
})

describe('a chat that is deleted or moved out of the workstream (#1268)', () => {
  it('leaves what it spent in the total, and the cost limit goes on refusing', async () => {
    const project = createProject(workspace.rootPath, { name: 'Launch' })
    const usage = (costUsd: number) => ({ costUsd, outputTokens: 10 }) as never
    const kept = session({ id: 'kept', name: 'Kept', projectId: project.id, tokenUsage: usage(0.05) })
    const deleted = session({ id: 'deleted', name: 'Deleted', projectId: project.id, tokenUsage: usage(0.02) })
    const moved = session({ id: 'moved', name: 'Moved', projectId: project.id, tokenUsage: usage(0.02) })
    for (const s of [kept, deleted, moved]) await recordProjectTurnUsage(s, { costUsd: 0, outputTokens: 0 }, { inputTokens: 100, outputTokens: 10 })
    updateProject(workspace.rootPath, project.slug, { costLimitUsd: 0.08 })
    expect(await costLimitRefusal([kept, deleted, moved], workspace, project.id)).toContain('$0.08 cost limit ($0.09 spent)')

    // One chat is deleted, one thread moves back to the person's folder (it is no session of the workstream any more).
    const now = [kept, { ...moved, projectId: undefined } as ManagedSession]
    const summary = await getProjectUsageSummary(now, workspace, project.slug)
    expect(summary!.spentUsd).toBeCloseTo(0.09, 10)
    expect(summary!.goneUsd).toBeCloseTo(0.04, 10)
    expect(summary!.reached).toBe(true)
    expect(await costLimitRefusal(now, workspace, project.id)).toContain('$0.08 cost limit ($0.09 spent)')
  })
})

describe('the ledger', () => {
  it('records what each finished turn added, with the model the turn went to', async () => {
    const project = createProject(workspace.rootPath, { name: 'Launch' })
    const managed = session({
      id: 'a',
      name: 'Draft',
      projectId: project.id,
      model: 'nexgile-auto',
      messages: [{ id: 'u1', role: 'user', content: 'hi', timestamp: 1, modelRoute: { model: 'claude-haiku-5-5', tier: 'fast', source: 'heuristic' } }] as never,
      // After the turn: running totals were already folded in by addTurnUsage.
      tokenUsage: { costUsd: 0.75, outputTokens: 120 } as never,
    })
    await recordProjectTurnUsage(managed, { costUsd: 0.5, outputTokens: 100 }, { inputTokens: 900, outputTokens: 999, costUsd: 99 })
    const records = readProjectUsageRecords(getProjectPath(workspace.rootPath, project.slug))
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ sessionId: 'a', sessionName: 'Draft', model: 'claude-haiku-5-5', inputTokens: 900, outputTokens: 20 })
    expect(records[0]!.costUsd).toBeCloseTo(0.25, 10)

    // A session outside a project writes nothing.
    await recordProjectTurnUsage(session({ id: 'z', tokenUsage: { costUsd: 1, outputTokens: 1 } as never }), { costUsd: 0, outputTokens: 0 }, { inputTokens: 1, outputTokens: 1 })
    expect(readProjectUsageRecords(getProjectPath(workspace.rootPath, project.slug))).toHaveLength(1)
  })
})
