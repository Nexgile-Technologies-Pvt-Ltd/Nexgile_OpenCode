import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { importPlanFor } from './editor-commands'

/**
 * /import into a folder that is not trusted wrote copies the app then never used (a folder's
 * steering, skills and commands apply only once it is trusted), and the card did not say so.
 */
describe('importPlanFor: an untrusted folder is named on the plan', () => {
  const withProject = (run: (root: string) => void) => {
    const root = mkdtempSync(join(tmpdir(), 'import-trust-'))
    try {
      writeFileSync(join(root, 'CLAUDE.md'), '# Rules\nUse tabs.\n')
      mkdirSync(join(root, '.nexgile'))
      run(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  it('marks the plan of an untrusted folder, and not of a trusted one', () => withProject(root => {
    const untrusted = importPlanFor({ projectRoot: root }, ['claude'], { trusted: () => false })
    expect(untrusted.untrusted).toBe(true)
    expect(untrusted.items.map(i => i.name)).toEqual(['claude'])
    expect(importPlanFor({ projectRoot: root }, ['claude'], { trusted: () => true }).untrusted).toBe(false)
  }))

  it('never marks --user: the global setup applies everywhere', () => withProject(root => {
    const home = mkdtempSync(join(tmpdir(), 'import-home-'))
    try {
      expect(importPlanFor({ projectRoot: root, user: true, homeDir: home }, ['claude'], { trusted: () => false }).untrusted).toBeUndefined()
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }))

  // A chat with no folder read the app's workspace folder and said only "Nothing to import … in this folder"
  it('says when the chat has no project folder (the workspace folder was read), instead of a trust warning', () => withProject(root => {
    const plan = importPlanFor({ projectRoot: root }, ['claude'], { trusted: () => false, workspaceRoot: root })
    expect(plan.noProjectFolder).toBe(true)
    expect(plan.untrusted).toBeUndefined()
    expect(importPlanFor({ projectRoot: root }, ['claude'], { trusted: () => true, workspaceRoot: join(root, 'elsewhere') }).noProjectFolder).toBeUndefined()
  }))
})
