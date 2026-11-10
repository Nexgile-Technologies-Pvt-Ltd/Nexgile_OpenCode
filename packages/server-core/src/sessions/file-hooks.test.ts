import { afterEach, afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { FileHookWatchers, createFileHookIgnoreFilter } from './session-manager/file-hooks'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { approveAllProjectHooks } from '@nexgile/shared/hooks'

// Project hook files load only from trusted folders (#15): trust the temp folders.
beforeAll(() => { addTrustedFolder(tmpdir()) })
afterAll(() => { removeTrustedFolder(tmpdir()) })

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

describe('FileHookWatchers (E7-3)', () => {
  it('moves a root\'s older hook files into hooks.json, and never watches the disk for them (MSH-20)', () => {
    const workspace = temp('nexgile-fh-ws-')
    const project = temp('nexgile-fh-project-')
    const watchers = new FileHookWatchers({ startAgent: async () => ({ sessionId: 's' }), isSessionBusy: () => false })
    cleanups.push(() => watchers.dispose())

    mkdirSync(join(project, '.nexgile', 'hooks'), { recursive: true })
    writeFileSync(join(project, '.nexgile', 'hooks', 'fmt.json'), JSON.stringify({ name: 'Format', trigger: 'fileSave', matcher: '*.ts', action: { type: 'shell', command: 'true' } }))
    const root = watchers.watchProjectRoot('ws', workspace, project)
    expect(root).toBe(project)
    // Migrated at start: the hook is now a PostFileSave hook of hooks.json, the original kept in hooks.migrated/
    expect(JSON.parse(readFileSync(join(project, '.nexgile', 'hooks.json'), 'utf-8')).hooks.map((h: { id: string; event: string }) => [h.id, h.event])).toEqual([['fmt', 'PostFileSave']])
    expect(existsSync(join(project, '.nexgile', 'hooks', 'fmt.json'))).toBe(false)
    expect(existsSync(join(project, '.nexgile', 'hooks.migrated', 'fmt.json'))).toBe(true)

    // File hooks fire on the agent's edits through the hooks.json engine, so no disk watcher starts
    approveAllProjectHooks(project)
    watchers.refresh()
    expect(watchers.getDispatcher(project)).toBeNull()
  })

  it('never fires on app data in a workspace folder', () => {
    const workspace = temp('nexgile-fh-ws-')
    const filter = createFileHookIgnoreFilter(workspace, workspace)
    expect(filter('sessions/abc/session.jsonl')).toBe(true)
    expect(filter('hooks-history.jsonl')).toBe(true)
    expect(filter('notes/todo.md')).toBe(false)
    const project = temp('nexgile-fh-project-')
    expect(createFileHookIgnoreFilter(project, workspace)('sessions/x.ts')).toBe(false)
  })
})
