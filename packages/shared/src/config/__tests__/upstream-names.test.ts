/**
 * Installs set up by an earlier version keep the upstream names in their copies of the bundled
 * presets and tool icons; the next start renames them (QA 2026-11-10 item 16: the theme list showed
 * "Craft" and Tool Icons "Craft Agent").
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { renameUpstreamPreset } from '../storage/themes.ts'
import { removeUpstreamCliToolIcon } from '../storage/config-file.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const dir = mkdtempSync(join(tmpdir(), 'upstream-names-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const BUNDLED = resolve(AGENT_RESOURCES_ROOT, 'resources')

describe('bundled resources', () => {
  it('carry no upstream names', () => {
    const craft = JSON.parse(readFileSync(join(BUNDLED, 'themes', 'craft.json'), 'utf-8'))
    expect(craft.name).toBe('Classic Blue')
    for (const file of ['craft.json', 'default.json', 'haze.json', 'paper.json']) {
      expect(readFileSync(join(BUNDLED, 'themes', file), 'utf-8')).not.toContain('Craft Agent')
    }
    expect(readFileSync(join(BUNDLED, 'tool-icons', 'tool-icons.json'), 'utf-8')).not.toMatch(/craft/i)
  })
})

describe('renameUpstreamPreset', () => {
  it('takes the bundled name, description and author and keeps the installed colors', () => {
    const installed = join(dir, 'installed-craft.json')
    writeFileSync(installed, JSON.stringify({ name: 'Craft', description: 'The Craft Docs palette with Craft blue', author: 'Craft Agent', accent: '#123456' }))
    renameUpstreamPreset(installed, join(BUNDLED, 'themes', 'craft.json'))
    expect(JSON.parse(readFileSync(installed, 'utf-8'))).toMatchObject({ name: 'Classic Blue', author: 'Nexgile Code', accent: '#123456' })
  })

  it("leaves a user's own theme alone", () => {
    const installed = join(dir, 'mine.json')
    const mine = JSON.stringify({ name: 'Mine', author: 'Me', accent: '#abcdef' })
    writeFileSync(installed, mine)
    renameUpstreamPreset(installed, join(BUNDLED, 'themes', 'craft.json'))
    expect(readFileSync(installed, 'utf-8')).toBe(mine)
  })
})

describe('removeUpstreamCliToolIcon', () => {
  it('drops the installed Craft Agent entry and keeps the others', () => {
    const config = join(dir, 'tool-icons.json')
    writeFileSync(config, JSON.stringify({
      version: 1,
      tools: [
        { id: 'craft-agent', displayName: 'Craft Agent', icon: 'craft-agent.svg', commands: ['craft-agent'] },
        { id: 'git', displayName: 'Git', icon: 'git.ico', commands: ['git'] },
      ],
    }))
    removeUpstreamCliToolIcon(config)
    expect(JSON.parse(readFileSync(config, 'utf-8')).tools.map((t: { id: string }) => t.id)).toEqual(['git'])
  })
})
