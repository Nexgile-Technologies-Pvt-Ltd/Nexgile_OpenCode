import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { skillFolderTargets, stopWatchingSkillFolders, watchSkillFolders } from './skill-file-watcher'

// SKL-10: skills in the global and folder skill folders reach the app without a restart

const until = async (cond: () => boolean) => { for (let i = 0; i < 250 && !cond(); i++) await new Promise(r => setTimeout(r, 20)) }
const roots: string[] = []
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'skl10-')); roots.push(dir); return dir }

afterEach(() => {
  stopWatchingSkillFolders()
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * On macOS a watch goes live a moment after it starts, and a change before that is never reported (DSK-12,
 * Tests run 48963885083): change the folder until the watcher hears it, then wait out its burst.
 */
const live = async (dir: string, heard: () => boolean) => {
  for (let i = 0; i < 25 && !heard(); i++) {
    writeFileSync(join(dir, '.probe'), String(i))
    await new Promise(r => setTimeout(r, 300))
  }
  expect(heard()).toBe(true)
  await new Promise(r => setTimeout(r, 500))
}

const skill = (dir: string, slug: string) => {
  mkdirSync(join(dir, slug), { recursive: true })
  writeFileSync(join(dir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: d\n---\nBody\n`)
}

describe('skill folder watcher (SKL-10)', () => {
  it('tells the app when a skill is added to a .nexgile/skills or .agents/skills folder', async () => {
    const folder = temp()
    const nexgile = join(folder, '.nexgile', 'skills')
    const agents = join(folder, '.agents', 'skills')
    mkdirSync(nexgile, { recursive: true })
    mkdirSync(agents, { recursive: true })
    let calls = 0
    watchSkillFolders('ws', folder, [agents, nexgile], () => { calls++ })
    for (const dir of [nexgile, agents]) {
      await live(dir, () => calls > 0)
      calls = 0
    }
    skill(nexgile, 'release-notes')
    await until(() => calls > 0)
    expect(calls).toBe(1)
    skill(agents, 'old-helper')
    await until(() => calls > 1)
    expect(calls).toBe(2)
  })

  it('waits for a skills folder that does not exist yet in its parent', async () => {
    const folder = temp()
    mkdirSync(join(folder, '.nexgile'))
    const nexgile = join(folder, '.nexgile', 'skills')
    expect(skillFolderTargets([nexgile, join(folder, '.nexgile', 'skills-plan')]).map(t => [t.path, t.recursive]))
      .toEqual([[join(folder, '.nexgile'), false]])
    let calls = 0
    watchSkillFolders('ws', folder, [nexgile], () => { calls++ })
    // On macOS a skill made at once after the watch started was once not reported at all (DSK-12): a moment first
    await new Promise(r => setTimeout(r, 300))
    writeFileSync(join(folder, '.nexgile', 'other.txt'), 'x')
    skill(nexgile, 'first')
    await until(() => calls > 0)
    expect(calls).toBe(1)
    // Listing again watches the new folder itself
    expect(skillFolderTargets([nexgile]).map(t => [t.path, t.recursive])).toEqual([[nexgile, true]])
  })

  it('sees the first skill of a repository that has no .agents folder yet, and one that comes back', async () => {
    const folder = temp()
    const dirs = [join(folder, '.agents', 'skills'), join(folder, '.nexgile', 'skills')]
    expect(skillFolderTargets(dirs).map(t => [t.path, t.recursive, t.matters('.agents'), t.matters('.nexgile'), t.matters('src')]))
      .toEqual([[folder, false, true, true, false]])
    let calls = 0
    const listAgain = () => watchSkillFolders('ws', folder, dirs, () => { calls++; listAgain() })
    listAgain()
    await new Promise(r => setTimeout(r, 300))
    writeFileSync(join(folder, 'pom.xml'), 'x')
    await new Promise(r => setTimeout(r, 400))
    expect(calls).toBe(0)
    skill(dirs[0]!, 'first')
    await until(() => calls > 0)
    expect(calls).toBeGreaterThan(0)
    await new Promise(r => setTimeout(r, 500))
    // Taken away as a whole, as a checkout of another branch does, and there again
    calls = 0
    rmSync(join(folder, '.agents'), { recursive: true })
    await until(() => calls > 0)
    expect(calls).toBeGreaterThan(0)
    await new Promise(r => setTimeout(r, 500))
    calls = 0
    skill(dirs[0]!, 'again')
    await until(() => calls > 0)
    expect(calls).toBeGreaterThan(0)
  })

  it('goes on with a skills folder that was taken away and made anew at once', async () => {
    const folder = temp()
    const dirs = [join(folder, '.agents', 'skills')]
    skill(dirs[0]!, 'first')
    let calls = 0
    const listAgain = () => watchSkillFolders('ws', folder, dirs, () => { calls++; listAgain() })
    listAgain()
    await new Promise(r => setTimeout(r, 300))
    rmSync(join(folder, '.agents'), { recursive: true })
    skill(dirs[0]!, 'second')
    await until(() => calls > 0)
    await new Promise(r => setTimeout(r, 500))
    calls = 0
    skill(dirs[0]!, 'third')
    await until(() => calls > 0)
    expect(calls).toBeGreaterThan(0)
  })
})
