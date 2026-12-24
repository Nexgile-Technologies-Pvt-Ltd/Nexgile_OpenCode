import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSourcePath, isSourceUsable, loadSource, markSourceAuthenticated } from '../storage.ts'

const SLUG = 'country-search'

describe('markSourceAuthenticated', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mark-authenticated-'))
    mkdirSync(getSourcePath(root, SLUG), { recursive: true })
    // As the agent writes a source whose host the workspace may not reach yet
    writeFileSync(join(getSourcePath(root, SLUG), 'config.json'), JSON.stringify({
      id: `${SLUG}_1`, name: 'Country register search', slug: SLUG, enabled: false, provider: 'country-register', type: 'mcp',
      mcp: { url: 'https://search.example.com/mcp', authType: 'oauth' },
    }))
  })

  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('turns the source on when a person signed in to it, so a chat can use it', () => {
    expect(markSourceAuthenticated(root, SLUG, { signedIn: true })).toBe(true)
    const source = loadSource(root, SLUG)!
    expect(source.config).toMatchObject({ enabled: true, isAuthenticated: true, connectionStatus: 'connected' })
    expect(isSourceUsable(source)).toBe(true)
  })

  it('leaves the switch as it is when only its token was refreshed', () => {
    expect(markSourceAuthenticated(root, SLUG)).toBe(true)
    expect(loadSource(root, SLUG)!.config).toMatchObject({ enabled: false, isAuthenticated: true })
  })
})
