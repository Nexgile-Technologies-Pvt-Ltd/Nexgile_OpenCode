import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createSpec } from '@nexgile/shared/specs'
import { formatSpecRequestContext, prepareSpecRequest, specNameFromRequest } from './session-manager/spec-request.ts'

const dirs: string[] = []
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-spec-request-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Pushed = { channel: string; args: unknown[] }

function setup(agentId: string | undefined, userMessages: number) {
  const workspaceRoot = tmp()
  const pushed: Pushed[] = []
  const manager = { eventSink: (channel: string, _target: unknown, ...args: unknown[]) => pushed.push({ channel, args }) }
  const managed = {
    id: 's1',
    agentId,
    workspace: { id: 'ws1', rootPath: workspaceRoot },
    workingDirectory: undefined as string | undefined,
    messages: Array.from({ length: userMessages }, () => ({ role: 'user' })),
  } as Record<string, unknown>
  const run = (message: string, options?: Record<string, unknown>) =>
    prepareSpecRequest.call(manager as never, managed as never, message, options as never)
  return { workspaceRoot, pushed, managed, run }
}

describe('specNameFromRequest', () => {
  it('uses the first words without mentions or markup', () => {
    expect(specNameFromRequest('Add a **dark mode** toggle to the settings page please')).toBe('Add a dark mode toggle to')
    expect(specNameFromRequest('[file:a.ts] fix <b>login</b>')).toBe('fix login')
  })
})

describe('prepareSpecRequest (KR-66: "Spec" in chat)', () => {
  it('creates a feature spec from the first message of a Spec agent session', () => {
    const { workspaceRoot, pushed, managed, run } = setup('spec', 1)
    const context = run('Dark mode toggle for the editor')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'dark-mode-toggle-for-the-editor')
    expect(existsSync(join(dir, 'requirements.md'))).toBe(true)
    expect(readFileSync(join(dir, 'requirements.md'), 'utf-8')).toContain('Dark mode toggle for the editor')
    expect(context).toContain('<spec_request type="feature" name="dark-mode-toggle-for-the-editor"')
    expect(context).toContain(dir)
    expect(pushed).toEqual([{ channel: 'specs:changed', args: ['ws1', workspaceRoot] }])
    // A retry of the same turn reuses the spec
    expect(run('Dark mode toggle for the editor')).toBe(context)
    expect(managed.specRequestName).toBe('dark-mode-toggle-for-the-editor')
  })

  it('creates a bugfix spec when the request is a bug', () => {
    const { workspaceRoot, run } = setup('spec', 1)
    const context = run('Login crashes on empty password', { specType: 'bugfix' })
    expect(existsSync(join(workspaceRoot, '.nexgile', 'specs', 'login-crashes-on-empty-password', 'bugfix.md'))).toBe(true)
    expect(context).toContain('type="bugfix"')
    expect(context).toContain('bugfix.md')
  })

  it('does nothing for other agents, later messages, hidden messages and spec mentions', () => {
    expect(setup(undefined, 1).run('Build a thing')).toBeNull()
    expect(setup('my-custom-agent', 1).run('Build a thing')).toBeNull()
    expect(setup('spec', 2).run('Build a thing')).toBeNull()
    expect(setup('spec', 1).run('Build a thing', { hidden: true })).toBeNull()
    const { workspaceRoot, run } = setup('spec', 1)
    createSpec(workspaceRoot, 'existing', 'feature')
    expect(run('Write the documents of [spec:existing]')).toBeNull()
  })

  it('formats the context for the agent', () => {
    const text = formatSpecRequestContext('a"b', 'feature', '/p/.nexgile/specs/ab')
    expect(text).toContain('name="a&quot;b"')
    expect(text).toContain('requirements.md')
  })
})

describe('prepareSpecRequest with the Bug Fix agent (E5-5, KR-71)', () => {
  it('always starts a bugfix spec with bugfix.md, the fix design and the fix tasks', () => {
    const { workspaceRoot, run } = setup('bugfix', 1)
    const context = run('Export crashes on empty notes')
    expect(context).toContain('<spec_request type="bugfix" name="export-crashes-on-empty-notes"')
    const dir = join(workspaceRoot, '.nexgile', 'specs', 'export-crashes-on-empty-notes')
    const bugfix = readFileSync(join(dir, 'bugfix.md'), 'utf-8')
    for (const heading of ['## Summary', '## Current Behaviour', '### Steps to Reproduce', '## Expected Behaviour', '## Unchanged Behaviour', '## Root Cause']) {
      expect(bugfix).toContain(heading)
    }
    expect(bugfix).toContain('Export crashes on empty notes')
    expect(existsSync(join(dir, 'requirements.md'))).toBe(false)
    expect(readFileSync(join(dir, 'design.md'), 'utf-8')).toContain('## Regression Risk')
    expect(readFileSync(join(dir, 'tasks.md'), 'utf-8')).toContain('- [ ] 1. Write a failing test that reproduces the bug')
  })
})
