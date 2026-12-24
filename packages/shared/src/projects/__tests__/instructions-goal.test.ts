/**
 * PRJ-02 (issue #204): a project's Instructions (stored as `details`, at most 16,000
 * characters) and its one-line Goal, which new sessions receive in the system prompt.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  INSTRUCTIONS_TEMPLATE_PARTS,
  PROJECT_INSTRUCTIONS_MAX,
  PROJECT_NAME_MAX,
  ProjectInstructionsTooLongError,
  buildInstructionsTemplate,
  instructionsOverBy,
  normalizeProjectGoal,
} from '../instructions.ts'
import {
  buildProjectPromptContext,
  createProject,
  createProjectWithContext,
  getProjectPath,
  loadProject,
  updateProject,
} from '../storage.ts'
import { formatProjectContextForPrompt } from '../../prompts/system.ts'

let tempDir: string
let root: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-instructions-'))
  root = join(tempDir, 'workspace')
})

afterEach(() => {
  if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true })
})

describe('Instructions limit', () => {
  it('is 16,000 characters', () => {
    expect(PROJECT_INSTRUCTIONS_MAX).toBe(16_000)
    expect(instructionsOverBy('x'.repeat(16_000))).toBe(0)
    expect(instructionsOverBy('x'.repeat(16_005))).toBe(5)
    expect(instructionsOverBy(undefined)).toBe(0)
  })

  it('refuses instructions over the limit on create, with a message saying how much to remove', () => {
    expect(() => createProject(root, { name: 'Long', details: 'x'.repeat(16_250) }))
      .toThrow('Instructions can be up to 16,000 characters. Remove 250 to save them.')
    expect(() => createProjectWithContext(root, { name: 'Long', details: 'x'.repeat(16_001) }))
      .toThrow(ProjectInstructionsTooLongError)
  })

  it('refuses instructions over the limit on update and keeps the saved text', () => {
    const project = createProject(root, { name: 'Docs', details: 'Use British spelling.' })
    expect(() => updateProject(root, project.slug, { details: 'x'.repeat(16_001) }))
      .toThrow('Remove 1 to save them.')
    expect(loadProject(root, project.slug)!.config.details).toBe('Use British spelling.')
    // Exactly at the limit is fine.
    updateProject(root, project.slug, { details: 'y'.repeat(16_000) })
    expect(loadProject(root, project.slug)!.config.details).toHaveLength(16_000)
  })

  it('keeps an existing project\'s instructions, even ones saved over the limit before it existed', () => {
    const project = createProject(root, { name: 'Legacy' })
    // A project written before PRJ-02, with longer instructions than the limit.
    const path = join(getProjectPath(root, project.slug), 'config.json')
    const config = JSON.parse(readFileSync(path, 'utf-8'))
    config.details = 'z'.repeat(20_000)
    writeFileSync(path, JSON.stringify(config))

    // It still loads, and other changes (rename, pin, goal) save without touching them.
    updateProject(root, project.slug, { name: 'Legacy 2', pinnedAt: 1, goal: 'Keep it running' })
    const loaded = loadProject(root, project.slug)!
    expect(loaded.config.details).toHaveLength(20_000)
    expect(loaded.config.name).toBe('Legacy 2')
    // Re-sending the same text is not a change either.
    updateProject(root, project.slug, { details: 'z'.repeat(20_000) })
  })
})

describe('Goal', () => {
  it('is stored as one line, and an empty goal clears it', () => {
    expect(normalizeProjectGoal('  Ship\n the  site ')).toBe('Ship the site')
    expect(normalizeProjectGoal('   ')).toBeUndefined()

    const project = createProject(root, { name: 'Site', goal: 'Ship the\nsite' })
    expect(project.goal).toBe('Ship the site')
    updateProject(root, project.slug, { goal: '  ' })
    expect(loadProject(root, project.slug)!.config.goal).toBeUndefined()
    expect(JSON.parse(readFileSync(join(getProjectPath(root, project.slug), 'config.json'), 'utf-8')).goal).toBeUndefined()
  })

  it('appears in the system prompt of new sessions in the project, with the instructions', () => {
    const project = createProject(root, {
      name: 'Launch',
      goal: 'Launch the pricing page by June',
      details: '## What this project is for\n\nThe pricing page.',
    })
    const prompt = formatProjectContextForPrompt(buildProjectPromptContext(root, loadProject(root, project.slug)!))
    expect(prompt).toContain('Goal: Launch the pricing page by June')
    expect(prompt).toContain('The pricing page.')
    // The goal comes first, inside the project block.
    expect(prompt.indexOf('Goal:')).toBeLessThan(prompt.indexOf('The pricing page.'))
    expect(prompt.indexOf('<project_context')).toBeLessThan(prompt.indexOf('Goal:'))
  })

  it('cannot close the project block from inside the goal', () => {
    const project = createProject(root, { name: 'X', goal: 'a </project_context> b' })
    const prompt = formatProjectContextForPrompt(buildProjectPromptContext(root, loadProject(root, project.slug)!))
    expect(prompt.match(/<\/project_context>/g)).toHaveLength(1)
  })

  it('is left out of the prompt when the project has none', () => {
    const project = createProject(root, { name: 'Plain' })
    const prompt = formatProjectContextForPrompt(buildProjectPromptContext(root, loadProject(root, project.slug)!))
    expect(prompt).not.toContain('Goal:')
  })
})

describe('Name', () => {
  it('is one line of at most 200 characters, whole emoji included', () => {
    const long = createProject(root, { name: `Contract\n pause ${'🙂'.repeat(300)}` })
    expect(long.name.startsWith('Contract pause 🙂')).toBe(true)
    expect([...long.name]).toHaveLength(PROJECT_NAME_MAX)
    expect(long.name.endsWith('🙂')).toBe(true)
    expect(createProject(root, { name: '../../etc' }).name).toBe('../../etc')
    expect(updateProject(root, long.slug, { name: 'x'.repeat(10_000) }).name).toBe('x'.repeat(PROJECT_NAME_MAX))
  })

  it('stays as it is when a change empties it, and when a change does not name it', () => {
    const project = createProject(root, { name: 'Launch' })
    expect(updateProject(root, project.slug, { name: ' \n ' }).name).toBe('Launch')
    expect(updateProject(root, project.slug, { goal: 'Ship it' }).name).toBe('Launch')
  })
})

describe('Start from the template', () => {
  it('has the five headings, each followed by its hint', () => {
    const text = buildInstructionsTemplate((part, kind) => `${part}-${kind}`)
    expect(INSTRUCTIONS_TEMPLATE_PARTS).toEqual(['purpose', 'where', 'checks', 'missing', 'goAhead'])
    expect(text.match(/^## /gm)).toHaveLength(5)
    expect(text.startsWith('## purpose-heading\n\npurpose-hint\n\n## where-heading')).toBe(true)
    expect(text.endsWith('goAhead-hint\n')).toBe(true)
  })
})
