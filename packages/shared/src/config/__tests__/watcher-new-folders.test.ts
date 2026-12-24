/**
 * The workspace watcher sees folders created after it started. Bun's recursive fs.watch on Linux
 * reports nothing inside such a folder (oven-sh/bun#15939), so a skill that an agent's shell
 * command writes (`mkdir -p skills/x && cat > skills/x/SKILL.md`) was never picked up on a
 * headless server or cloud runner. The test hook turns the following on whatever the platform.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAllSkills } from '../../skills/storage.ts'
import type { LoadedSkill } from '../../skills/types.ts'
import { ConfigWatcher } from '../watcher.ts'

const skillMd = (name: string, description = 'A test skill') => `---\nname: "${name}"\ndescription: "${description}"\n---\n\nBody.\n`

let watcher: ConfigWatcher | null = null
afterEach(() => { watcher?.stop(); watcher = null })

async function until<T>(read: () => T | undefined | false, what: string, timeoutMs = 3_000): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

function start() {
  const dir = mkdtempSync(join(tmpdir(), 'watch-new-folders-'))
  const skillEvents: Array<{ slug: string; skill: LoadedSkill | null }> = []
  const lists: LoadedSkill[][] = []
  watcher = new ConfigWatcher(dir, {
    onSkillChange: (slug, skill) => skillEvents.push({ slug, skill }),
    onSkillsListChange: skills => lists.push(skills),
  })
  watcher._followNewFoldersForTests()
  watcher.start()
  return { dir, skillEvents, lists, watcher }
}

describe('ConfigWatcher: folders created after the watch started', () => {
  it('sees a skill folder and its SKILL.md written in one go, then edits to it', async () => {
    const { dir, skillEvents, lists } = start()
    await Bun.sleep(50)
    mkdirSync(join(dir, 'skills', 'made-by-shell'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'made-by-shell', 'SKILL.md'), skillMd('Made By Shell'))

    const added = await until(() => skillEvents.find(e => e.slug === 'made-by-shell' && e.skill), 'the new skill')
    expect(added.skill?.metadata.name).toBe('Made By Shell')
    await until(() => lists.some(list => list.some(s => s.slug === 'made-by-shell')), 'a skills list with the new skill')

    // An edit inside the new folder is seen too
    const before = skillEvents.length
    writeFileSync(join(dir, 'skills', 'made-by-shell', 'SKILL.md'), skillMd('Made By Shell', 'Edited'))
    const edited = await until(() => skillEvents.slice(before).find(e => e.skill?.metadata.description === 'Edited'), 'the edit')
    expect(edited.slug).toBe('made-by-shell')
  })

  it('sees a second skill folder added later, and a removed one', async () => {
    const { dir, skillEvents, watcher } = start()
    await Bun.sleep(50)
    mkdirSync(join(dir, 'skills', 'one'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'one', 'SKILL.md'), skillMd('One'))
    await until(() => skillEvents.find(e => e.slug === 'one' && e.skill), 'skill one')

    mkdirSync(join(dir, 'skills', 'two'))
    await Bun.sleep(150)
    writeFileSync(join(dir, 'skills', 'two', 'SKILL.md'), skillMd('Two'))
    await until(() => skillEvents.find(e => e.slug === 'two' && e.skill), 'skill two')

    rmSync(join(dir, 'skills', 'one'), { recursive: true })
    await until(() => skillEvents.find(e => e.slug === 'one' && e.skill === null), 'skill one removed')
    await until(() => !watcher._followedFoldersForTests().includes('skills/one'), 'skills/one no longer followed')
  })

  it('an edited SKILL.md is in the list of skills that is read when the edit is told', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'watch-edited-skill-'))
    mkdirSync(join(dir, 'skills', 'depot-words'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'depot-words', 'SKILL.md'), skillMd('depot-words', 'Before'))
    const description = () => loadAllSkills(dir).find(skill => skill.slug === 'depot-words')?.metadata.description
    // The list is kept in memory from here on
    expect(description()).toBe('Before')

    // What the session manager does: it reads the whole list again and sends it to the screens
    const told: Array<string | undefined> = []
    watcher = new ConfigWatcher(dir, { onSkillChange: () => told.push(description()) })
    watcher.start()
    await Bun.sleep(50)
    writeFileSync(join(dir, 'skills', 'depot-words', 'SKILL.md'), skillMd('depot-words', 'After'))
    await until(() => told.length > 0, 'the edit')
    expect(told.at(-1)).toBe('After')
  })

  it('does not follow session folders, and stops following on stop()', async () => {
    const { dir, watcher } = start()
    await Bun.sleep(50)
    mkdirSync(join(dir, 'sessions', '261129-test'), { recursive: true })
    // Apart: Bun 1.3.10 also drops all but the first of events that arrive together
    await Bun.sleep(150)
    mkdirSync(join(dir, 'skills', 'x'), { recursive: true })
    await until(() => watcher._followedFoldersForTests().includes('skills'), 'skills followed')
    expect(watcher._followedFoldersForTests().some(path => path.startsWith('sessions'))).toBe(false)
    watcher.stop()
    expect(watcher._followedFoldersForTests()).toEqual([])
  })
})
