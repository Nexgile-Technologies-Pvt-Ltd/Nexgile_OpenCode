/**
 * A file that a settings page opens is shown: the Settings window covers the editor, so it closes. MCP Servers' "Edit
 * Folder MCP", Agents' "Edit" and Hooks' "Open file" opened the file behind the window, and nothing seemed to happen.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openFileFromSettings, WORKBENCH_UPDATE_EVENT } from '@/atoms/workbench'
import { createInitialWorkbenchState, type WorkbenchState } from '@/components/workbench/workbench-state'

const PAGES = join(import.meta.dir, '..')

describe('a file opened from Settings', () => {
  const before = globalThis.window
  let events: Event[]
  beforeEach(() => {
    events = []
    ;(globalThis as { window: unknown }).window = { dispatchEvent: (event: Event) => { events.push(event); return true } }
  })
  afterEach(() => { (globalThis as { window: unknown }).window = before })

  it('opens in the editor, and the window closes', () => {
    openFileFromSettings('/repo/.nexgile/mcp.json')
    expect(events.map(event => event.type)).toEqual([WORKBENCH_UPDATE_EVENT, 'craft:close-settings'])
    const update = (events[0] as CustomEvent<(state: WorkbenchState) => WorkbenchState>).detail
    expect(JSON.stringify(update(createInitialWorkbenchState()))).toContain('/repo/.nexgile/mcp.json')
  })

  it('no settings page opens the editor behind the window', () => {
    const behind = readdirSync(PAGES).filter(file => file.endsWith('.tsx') && /\bopenFileInWorkbench\b/.test(readFileSync(join(PAGES, file), 'utf8')))
    expect(behind).toEqual([])
  })
})
