import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { skillFolderTargets, stopWatchingSkillFolders, watchSkillFolders } from './skill-file-watcher'

// SKL-10: skills in the global and folder skill folders reach the app without a restart

/**
 * fs.watch in Bun before 1.4.0 drops events that arrive close together, so the skill written just
 * after the folder is made is never seen there (docs/ci.md). The app watches in Electron's Node.
 */
const BUN_DROPS_WATCH_EVENTS = Bun.semver.order(Bun.version, '1.4.0') < 0
if (BUN_DROPS_WATCH_EVENTS) {
  console.warn(`skill-file-watcher.test.ts: skipping "waits for a skills folder that does not exist yet": fs.watch in Bun ${Bun.version} drops events that arrive close together (fixed in 1.4.0)`)
}
const until = async (cond: () => boolean) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise(r => setTimeout(r, 20)) }
const roots: string[] = []
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'skl10-')); roots.push(dir); return dir }

afterEach(() => {
  stopWatchingSkillFolders()
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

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
    skill(nexgile, 'release-notes')
    await until(() => calls > 0)
    expect(calls).toBe(1)
    skill(agents, 'old-helper')
    await until(() => calls > 1)
    expect(calls).toBe(2)
  })

  it.skipIf(BUN_DROPS_WATCH_EVENTS)('waits for a skills folder that does not exist yet in its parent', async () => {
    const folder = temp()
    mkdirSync(join(folder, '.nexgile'))
    const nexgile = join(folder, '.nexgile', 'skills')
    expect(skillFolderTargets([nexgile, join(folder, '.agents', 'skills')]).map(t => [t.path, t.recursive]))
      .toEqual([[join(folder, '.nexgile'), false]])
    let calls = 0
    watchSkillFolders('ws', folder, [nexgile], () => { calls++ })
    writeFileSync(join(folder, '.nexgile', 'other.txt'), 'x')
    skill(nexgile, 'first')
    await until(() => calls > 0)
    expect(calls).toBe(1)
    // Listing again watches the new folder itself
    expect(skillFolderTargets([nexgile]).map(t => [t.path, t.recursive])).toEqual([[nexgile, true]])
  })
})
