import { describe, expect, it } from 'bun:test'
import { spawnedSessionOptions, type SpawnParent } from './spawn-options.ts'

const parent: SpawnParent = {
  id: 'parent',
  llmConnection: 'anthropic',
  model: 'claude-opus-5-5',
  enabledSourceSlugs: ['github'],
  thinkingLevel: 'high',
  labels: ['bug'],
  projectId: 'app',
  workingDirectory: '/repos/app-feature',
  codingMode: true,
}

describe('spawnedSessionOptions', () => {
  it('inherits everything the request leaves out, the folder and Coding mode included', () => {
    expect(spawnedSessionOptions({ name: 'child' }, parent)).toEqual({
      name: 'child',
      llmConnection: 'anthropic',
      model: 'claude-opus-5-5',
      enabledSourceSlugs: ['github'],
      thinkingLevel: 'high',
      labels: ['bug'],
      workingDirectory: '/repos/app-feature',
      projectId: 'app',
      codingMode: true,
      parentSessionId: 'parent',
      memoryReadOnly: true,
    })
  })

  // KR-106: a sub-agent reads its parent's memory (it shares the parent's project) but never writes it.
  it("makes the child a read-only reader of its parent's memory, and passes a parent's memory-off switch on", () => {
    expect(spawnedSessionOptions({}, parent)).toMatchObject({ memoryReadOnly: true, projectId: 'app' })
    expect(spawnedSessionOptions({}, parent).memoryEnabled).toBeUndefined()
    expect(spawnedSessionOptions({}, { ...parent, memoryEnabled: false }).memoryEnabled).toBe(false)
  })

  it('lets the request override what it names', () => {
    const options = spawnedSessionOptions({ model: 'claude-haiku-5-5', enabledSourceSlugs: [], workingDirectory: '/repos/app-other' }, parent)
    expect(options).toMatchObject({ model: 'claude-haiku-5-5', enabledSourceSlugs: [], workingDirectory: '/repos/app-other', projectId: 'app' })
  })

  it("leaves the folder to another project's own setting when the child moves there", () => {
    expect(spawnedSessionOptions({ projectId: 'docs' }, parent)).toMatchObject({ projectId: 'docs', workingDirectory: undefined })
    expect(spawnedSessionOptions({ projectId: 'app' }, parent).workingDirectory).toBe('/repos/app-feature')
    expect(spawnedSessionOptions({ projectId: 'docs', workingDirectory: '/repos/docs' }, parent).workingDirectory).toBe('/repos/docs')
  })

  it('keeps a default-mode parent\'s child out of Coding mode even where the workspace default is on', () => {
    // false (not undefined) so createSession doesn't fall back to the workspace default
    expect(spawnedSessionOptions({}, { ...parent, codingMode: undefined }).codingMode).toBe(false)
    expect(spawnedSessionOptions({}, { ...parent, codingMode: false }).codingMode).toBe(false)
  })

  it('passes the delegated mode on (MSH-02)', () => {
    expect(spawnedSessionOptions({ modeSlug: 'tester' }, parent).modeSlug).toBe('tester')
    expect('modeSlug' in spawnedSessionOptions({}, parent)).toBe(false)
  })
})
