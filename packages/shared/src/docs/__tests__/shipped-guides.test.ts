/**
 * The guides that ship with the app (Help > Documentation, and what the agent reads before it answers a question about
 * the app). #1112: `index.md` left out nine of them, and the permission levels kept the names from before 2026-11-23.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERMISSION_MODE_CONFIG, PERMISSION_MODE_PICKER_ORDER } from '../../agent/mode-types.ts'
import { DOC_REFS } from '../index.ts'
import { getDocInfo } from '../doc-links.ts'

const RESOURCES = join(import.meta.dir, '../../../../agent-resources/resources')
const DOCS = join(RESOURCES, 'docs')
const guides = readdirSync(DOCS).filter(name => name.endsWith('.md'))
const read = (name: string) => readFileSync(join(DOCS, name), 'utf8')

/** Not in the list on purpose: the list itself, and the command line of the upstream project, which the app does not ship. */
const NOT_LISTED = ['index.md', 'craft-cli.md']

/** A permission level under its old name. "Explore" alone is also a plain verb and a sub-agent's name. */
const OLD_LEVEL = /\bAsk to Edit\b|\bGuarded\b|\bAsk mode\b|\bExecute mode\b|\b(?:in|for|of|leaves?|is) \**Explore\b(?! sub)|\bExplore(?:\/Safe)?[ -]mode\b/

describe('the shipped guides', () => {
  it('index.md lists every guide', () => {
    const index = read('index.md')
    expect(guides.filter(name => !NOT_LISTED.includes(name) && !index.includes(`(./${name})`))).toEqual([])
  })

  it('call the permission levels what the app calls them', () => {
    const offenders = guides.flatMap(name => read(name).split('\n')
      // The one sentence that says what the levels were called before
      .filter(line => OLD_LEVEL.test(line) && !line.includes('Earlier versions of the app called the levels'))
      .map(line => `${name}: ${line.slice(0, 160)}`))
    expect(offenders).toEqual([])
  })

  it('explain every level, by its name and by the value that files hold', () => {
    const permissions = read('permissions.md')
    for (const level of PERMISSION_MODE_PICKER_ORDER) {
      const row = permissions.split('\n').find(line => line.startsWith(`| **${PERMISSION_MODE_CONFIG[level].displayName}**`))
      expect(row, level).toContain(`| \`${level}\` |`)
      expect(read('slash-commands.md')).toContain(PERMISSION_MODE_CONFIG[level].displayName)
    }
  })

  it('the hints for a blocked command and the "Learn more" text use the same names', () => {
    expect(readFileSync(join(RESOURCES, 'permissions/default.json'), 'utf8')).not.toMatch(OLD_LEVEL)
    expect(getDocInfo('permissions').summary).not.toMatch(OLD_LEVEL)
  })

  it('every guide that the agent is pointed to exists', () => {
    const named = Object.values(DOC_REFS).filter(path => path.endsWith('.md')).map(path => path.slice(path.indexOf('/docs/') + '/docs/'.length))
    expect(named).toContain('project-rules.md')
    expect(named.filter(name => !existsSync(join(DOCS, name)))).toEqual([])
  })
})
