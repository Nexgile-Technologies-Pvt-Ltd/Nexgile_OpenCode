/** `~/.nexgile-opencode` on the runner leads to its config folder (`../app-folder.ts`). */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyCloudPath, cloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { linkAppFolder } from '../app-folder'

const roots: string[] = []
function folders() {
  const root = mkdtempSync(join(tmpdir(), 'app-folder-'))
  roots.push(root)
  const home = join(root, 'home')
  const config = join(root, 'config')
  mkdirSync(join(config, 'docs'), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(config, 'docs', 'skills.md'), '# Skills')
  writeFileSync(join(config, 'config.json'), '{}')
  return { root, home, config, link: join(home, '.nexgile-opencode') }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('linkAppFolder', () => {
  test('leads to the config folder, also on the next start and over an empty folder', () => {
    const { home, config, link } = folders()
    mkdirSync(link)
    expect(linkAppFolder(home, config)).toBe('made')
    expect(existsSync(join(link, 'docs', 'skills.md'))).toBe(true)
    expect(linkAppFolder(home, config)).toBe('there')
  })

  test('keeps a folder of that name with files in it', () => {
    const { home, config, link } = folders()
    mkdirSync(join(link, 'skills'), { recursive: true })
    expect(linkAppFolder(home, config)).toBe('folder')
    expect(lstatSync(link).isDirectory()).toBe(true)
  })

  test("the runner's settings and keys stay out of the agent's reach through it, the guides do not", () => {
    const { root, home, config, link } = folders()
    linkAppFolder(home, config)
    const list = cloudDenyList({ dataDir: root, configDir: config, homeDir: home })
    expect(classifyCloudPath(join(link, 'config.json'), list)).toBe('config')
    expect(classifyCloudPath(join(link, 'credentials.enc'), list)).toBe('config')
    expect(classifyCloudPath(join(link, 'browser', 'x'), list)).toBe('config')
    expect(classifyCloudPath(join(link, 'docs', 'skills.md'), list)).toBeNull()
  })
})
