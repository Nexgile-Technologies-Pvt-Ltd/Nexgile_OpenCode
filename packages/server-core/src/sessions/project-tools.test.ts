import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { setProjectToolSwitch, setProjectToolsOnlySwitchedOn } from '@nexgile/shared/projects/tools'
import type { LoadedSource } from '@nexgile/shared/sources'
import { invalidateSkillsCache, setSkillOverride } from '@nexgile/shared/skills'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import {
  isSkillOnForSession,
  isSourceOnForSession,
  skillCheckForSession,
  skillRefusalForSession,
  sourceSlugsOnForSession,
  sourcesOnForSession,
} from './session-manager/project-tools.ts'

const source = (slug: string) => ({ config: { slug, name: slug } }) as unknown as LoadedSource

it('a skill that the rules leave out is refused with the reason, and administrators hear of the try, not of the list (CTL-6, LST-3)', () => {
  const told: RefusedWork[] = []
  onRefusedWork(one => { told.push(one) })
  setRulesOfSessions(id => (id === 's1' ? { rules: { skills: ['review'] }, saidBy: { skills: ['Strict'] } } : null))
  try {
    const session = { id: 's1', workspace: { rootPath: tmpdir() } }
    expect([skillCheckForSession(session)('deploy'), told]).toEqual([false, []])
    expect(skillRefusalForSession(session)('deploy')).toContain('do not allow the skill "deploy" (set of rules: Strict)')
    expect(told).toEqual([{ by: 'rules', what: 'skills', sessionId: 's1' }])
    skillRefusalForSession(session)('review')
    skillRefusalForSession({ ...session, id: 's2' })('deploy')
    expect(told).toHaveLength(1)
  } finally {
    setRulesOfSessions(null)
    onRefusedWork(null)
  }
})

describe('project tools on the server (PRJ-08)', () => {
  let root: string
  let projectId: string
  let projectSlug: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'prj08-'))
    const project = createProject(root, { name: 'Release' })
    projectId = project.id
    projectSlug = project.slug
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const inProject = () => ({ workspace: { rootPath: root }, projectId })
  const outside = () => ({ workspace: { rootPath: root } })

  it('offers every source and skill while the project narrows nothing', () => {
    expect(sourceSlugsOnForSession(inProject(), ['alpha', 'beta'])).toEqual(['alpha', 'beta'])
    expect(isSkillOnForSession(inProject(), 'commit')).toBe(true)
  })

  it('a source switched off for the project is not offered in its sessions, and still is outside it', () => {
    updateProject(root, projectSlug, { tools: setProjectToolSwitch(undefined, 'sources', 'beta', false) })
    expect(isSourceOnForSession(inProject(), 'beta')).toBe(false)
    expect(sourceSlugsOnForSession(inProject(), ['alpha', 'beta'])).toEqual(['alpha'])
    expect(sourcesOnForSession(inProject(), [source('alpha'), source('beta')]).map(s => s.config.slug)).toEqual(['alpha'])
    // Outside the project
    expect(isSourceOnForSession(outside(), 'beta')).toBe(true)
    expect(sourceSlugsOnForSession(outside(), ['alpha', 'beta'])).toEqual(['alpha', 'beta'])
  })

  it('with "Only the ones I switched on", a newly added skill is off for the project; the check reads the project live', () => {
    const check = skillCheckForSession(inProject())
    expect(check('weekly-report')).toBe(true)
    updateProject(root, projectSlug, { tools: setProjectToolsOnlySwitchedOn(undefined, 'skills', true, ['commit']) })
    expect(check('commit')).toBe(true)
    expect(check('weekly-report')).toBe(false)
    expect(isSkillOnForSession(outside(), 'weekly-report')).toBe(true)
  })

  it('setSessionSources keeps a source switched off for the project off', async () => {
    updateProject(root, projectSlug, { tools: setProjectToolSwitch(undefined, 'sources', 'beta', false) })
    const sm = new SessionManager()
    const internals = sm as unknown as {
      sessions: Map<string, unknown>
      persistSession: (m: unknown) => void
      sendEvent: (e: unknown, ws: string) => void
    }
    internals.persistSession = () => {}
    const events: unknown[] = []
    internals.sendEvent = (e) => { events.push(e) }
    const workspace = { id: 'ws_test', name: 'Test', rootPath: root, createdAt: Date.now() }
    const inside = createManagedSession({ id: 's-in', name: 'in', projectId }, workspace as never, { messagesLoaded: true })
    const plain = createManagedSession({ id: 's-out', name: 'out' }, workspace as never, { messagesLoaded: true })
    internals.sessions.set('s-in', inside)
    internals.sessions.set('s-out', plain)

    await sm.setSessionSources('s-in', ['alpha', 'beta'])
    await sm.setSessionSources('s-out', ['alpha', 'beta'])
    expect(inside.enabledSourceSlugs).toEqual(['alpha'])
    expect(plain.enabledSourceSlugs).toEqual(['alpha', 'beta'])
    expect(events[0]).toMatchObject({ type: 'sources_changed', sessionId: 's-in', enabledSourceSlugs: ['alpha'] })
  })

  it('a skill Off in Settings → Skills is not run in any session; Slash only and Name only still run (SKL-05)', () => {
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: 'ws', name: 'ws', slug: 'ws' }))
    setSkillOverride('workspace', 'deploy', 'off', root)
    setSkillOverride('workspace', 'review', 'slash-only', root)
    setSkillOverride('workspace', 'notes', 'name-only', root)
    expect(isSkillOnForSession(outside(), 'deploy')).toBe(false)
    expect(isSkillOnForSession(inProject(), 'deploy')).toBe(false)
    expect(isSkillOnForSession(outside(), 'review')).toBe(true)
    expect(isSkillOnForSession(outside(), 'notes')).toBe(true)
  })

  it('a skill limited to Debug is not offered in Code, and is in Debug; the check reads the mode live (SKL-09)', () => {
    const dir = join(root, 'skills', 'trace-bug')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: Trace bug\ndescription: Find a bug\nmodeSlugs:\n  - debug\n---\nBody\n')
    invalidateSkillsCache()
    const session = { workspace: { rootPath: root }, modeSlug: 'code' as string | undefined }
    const check = skillCheckForSession(session)
    const refusal = skillRefusalForSession(session)
    expect(check('trace-bug')).toBe(false)
    expect(refusal('trace-bug')).toContain('not available in the code mode: it is limited to debug')
    // A session saved before modes is in Code
    session.modeSlug = undefined
    expect(check('trace-bug')).toBe(false)
    session.modeSlug = 'debug'
    expect(check('trace-bug')).toBe(true)
    expect(refusal('trace-bug')).toBeUndefined()
    // A skill for any mode, and one that does not load, are not the mode's business
    expect(check('weekly-report')).toBe(true)
    expect(refusal('weekly-report')).toBeUndefined()
    invalidateSkillsCache()
  })
})
