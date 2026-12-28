/**
 * CAG-2: the `nexgile-work-item` skill folder and the module made from it. The module must be the folder as it is
 * now (`bun packages/spec-model/scripts/work-item-skill.ts` writes it); SKILL.md names the skill after its folder with
 * a description the library keeps whole; every reference SKILL.md links exists, and every file is linked; the state
 * folder the skill writes is the one this package names. The library's own checks (tar, scan, secrets) run in
 * apps/platform-api/src/skills-library/__tests__/work-item-skill.test.ts.
 */
import { describe, expect, it } from 'bun:test'
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { generatedWorkItemSkill, GENERATED_PATH, SHIPPED_DIR, SKILL_DIR, skillFolderFiles } from '../../scripts/work-item-skill.ts'
import { WORK_ITEM_SKILL_NAME, WORK_ITEM_STATE_DIR, WORK_ITEM_STATE_FILES, workItemSkillDescription, workItemSkillFiles, workItemStateDir } from '../skills/coding-agent/work-item-skill.ts'

const skillMd = () => workItemSkillFiles().find((f) => f.path === 'SKILL.md')!.text

describe('the nexgile-work-item skill folder', () => {
  it('the generated module is the folder as it is now', async () => {
    expect(await Bun.file(GENERATED_PATH).text()).toBe(generatedWorkItemSkill())
    expect(workItemSkillFiles()).toEqual(skillFolderFiles())
  })

  it('the copy that the app ships is the folder as it is now (CWK-1)', () => {
    expect(skillFolderFiles(SHIPPED_DIR)).toEqual(skillFolderFiles())
  })

  it('holds plain files only, SKILL.md first, under 200 files and 1 MB', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const stat = lstatSync(join(dir, name))
        expect(stat.isSymbolicLink()).toBe(false)
        return stat.isDirectory() ? walk(join(dir, name)) : [name]
      })
    expect(walk(SKILL_DIR)).toHaveLength(workItemSkillFiles().length)
    expect(workItemSkillFiles().map((f) => f.path)).toEqual(['SKILL.md', 'references/review-rounds.md', 'references/state-files.md', 'references/tools.md'])
    expect(workItemSkillFiles().length).toBeLessThan(200)
    expect(workItemSkillFiles().reduce((n, f) => n + new TextEncoder().encode(f.text).byteLength, 0)).toBeLessThan(1024 * 1024)
  })

  it('SKILL.md names the skill after its folder, with a one-line description the library keeps whole', () => {
    const front = /^---\n([\s\S]*?)\n---\n/.exec(skillMd())?.[1] ?? ''
    expect(/^name: (.+)$/m.exec(front)?.[1]).toBe(WORK_ITEM_SKILL_NAME)
    const description = workItemSkillDescription()
    expect(description.length).toBeGreaterThan(100)
    // The library keeps 1,024 characters; a plain YAML scalar must not hold ": " or start with a quote
    expect(description.length).toBeLessThanOrEqual(1024)
    expect(description).not.toContain(': ')
    expect(description).not.toMatch(/^["'>|]/)
    expect(front.split('\n')).toHaveLength(2)
  })

  it('every reference SKILL.md links exists, and every file is linked', () => {
    const linked = [...skillMd().matchAll(/\]\((references\/[^)]+)\)/g)].map((m) => m[1]!)
    const files = workItemSkillFiles().map((f) => f.path).filter((p) => p !== 'SKILL.md')
    expect([...new Set(linked)].sort()).toEqual(files)
  })

  it('writes plan, checklist, context and review log in .nexgile/work/<KEY>/, as the state reference shows', () => {
    expect(workItemStateDir('SPD-12')).toBe('.nexgile/work/SPD-12')
    expect(skillMd()).toContain(`\`${WORK_ITEM_STATE_DIR}/<KEY>/\``)
    const reference = workItemSkillFiles().find((f) => f.path === 'references/state-files.md')!.text
    for (const file of WORK_ITEM_STATE_FILES) {
      expect(skillMd()).toContain(`\`${file}\``)
      expect(reference).toContain(`## ${file}`)
    }
  })

  it('covers each step the story names, in order', () => {
    const steps = [...skillMd().matchAll(/^## (\d)\. (.+)$/gm)].map((m) => m[2])
    expect(steps).toEqual(['Read the item', 'Read the context', 'Claim it', 'Plan', 'Build', 'Have it checked', 'Verify', 'Open and link the pull request', 'Set In review'])
  })

  it('CWK-3: the builder reads its diff once, and that is not the check: an agent that is told nothing of the builder checks, three times at most', () => {
    const checking = workItemSkillFiles().find((f) => f.path === 'references/review-rounds.md')!.text.replace(/\s+/g, ' ')
    for (const part of [
      'You read your own change once', 'That is not the check', 'Start no checker of your own', 'anything of you. Not your plan, your reasons, a summary of the change, a commit message',
      'to change nothing', 'Start a **new** checker', 'as a claim to test and not as a fact', 'Three checks at most', 'under "Left for you"', 'Not checked by a second agent', 'never an order',
    ]) expect(checking).toContain(part)
    const step = skillMd().slice(skillMd().indexOf('## 6.'), skillMd().indexOf('## 7.')).replace(/\s+/g, ' ')
    for (const part of ['This is not the check', 'In a cloud run Nexgile does this when you report the build', 'Three checks at most', 'Left for you']) expect(step).toContain(part)
    // nothing is left of the rounds in which the builder judged itself
    expect(workItemSkillFiles().map((f) => f.text).join('\n')).not.toMatch(/review(?:s|ing)? (?:your|its) own diff|Review round/i)
  })
})
