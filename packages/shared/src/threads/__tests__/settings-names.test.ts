/**
 * #1110: the agent sends people to a page of the project's settings by its name. Each name it is given must be one the
 * dialog shows (ProjectSettingsDialog.tsx): "Project settings > Folders" was neither its title nor one of its pages.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSessionToolDefs } from '@nexgile/session-tools-core'
import en from '../../i18n/locales/en.json'
import { COORDINATOR_PROMPT } from '../../modes/prompts/coordinator-prompt.ts'
import { threadFolderWaitText } from '../folders.ts'

const words = en as Record<string, string>
const TITLE = words['projectWorkspace.settingsTitle']!

/** The labels of the dialog's pages, from the dialog itself. */
const dialog = readFileSync(join(import.meta.dir, '../../../../app-ui/src/renderer/components/projects/workspace/ProjectSettingsDialog.tsx'), 'utf-8')
const PAGES = [...dialog.matchAll(/\{ id: '\w+', labelKey: '([\w.]+)'/g)].map((m) => words[m[1]!]!)

const TEXTS: Array<[string, string]> = [
  ['the coordinator prompt', COORDINATOR_PROMPT],
  ['why a thread waits', threadFolderWaitText('Count', 'no_folder')],
  ...getSessionToolDefs().map((tool): [string, string] => [`the tool ${tool.name}`, tool.description]),
]

describe('the settings of a project in what the agent is told', () => {
  it('reads the pages of the dialog', () => {
    expect(PAGES).toContain('General')
    expect(PAGES).toContain('Environment')
    expect(PAGES.every(Boolean)).toBe(true)
  })

  it('are named by the title the dialog has', () => {
    for (const [where, text] of TEXTS) expect({ where, old: text.includes('Project settings') }).toEqual({ where, old: false })
  })

  it('and the coordinator is told that the person knows a project as a workstream (dev172, #1120)', () => {
    expect(COORDINATOR_PROMPT).toContain('In everything the person reads (your posts, cards, thread titles and tasks) write workstream, never project')
    expect(TITLE).toStartWith('Workstream')
  })

  it('and by a page the dialog has', () => {
    const named = TEXTS.flatMap(([where, text]) => [...text.matchAll(new RegExp(`${TITLE} > ([A-Z][a-z]+)`, 'g'))].map((m) => ({ where, page: m[1]! })))
    expect(named.length).toBeGreaterThanOrEqual(3)
    for (const { where, page } of named) expect({ where, page, there: PAGES.some((p) => p.startsWith(page)) }).toEqual({ where, page, there: true })
  })
})
