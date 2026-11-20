import { afterEach, describe, expect, it } from 'bun:test'
import { GUIDE_TOKEN_LIMIT, isGuideRead, resultTokenLimit, tokenLimitFor, TOKEN_LIMIT } from '../large-response.ts'

/** The app's guides are read whole: a summary of the design guide drops the rules it was read for. */
describe('isGuideRead', () => {
  const saved = process.env.NEXGILE_CONFIG_DIR
  afterEach(() => { if (saved === undefined) delete process.env.NEXGILE_CONFIG_DIR; else process.env.NEXGILE_CONFIG_DIR = saved })

  it('create_artifact with only a type is a guide; with content or src it is not', () => {
    expect(isGuideRead('mcp__session__create_artifact', { type: 'html' })).toBe(true)
    expect(isGuideRead('create_artifact', { type: 'doc', _intent: 'read the guide' })).toBe(true)
    expect(isGuideRead('mcp__session__create_artifact', { type: 'html', content: '<!doctype html>' })).toBe(false)
    expect(isGuideRead('mcp__session__create_artifact', { type: 'html', src: 'a.html' })).toBe(false)
    expect(isGuideRead('mcp__session__create_artifact', {})).toBe(false)
  })

  it('a read inside ~/.nexgile/docs or the config folder\'s docs is a guide', () => {
    expect(isGuideRead('read', { path: '/home/a/.nexgile/docs/artifacts.md' })).toBe(true)
    expect(isGuideRead('Read', { file_path: 'C:\\Users\\a\\.nexgile\\docs\\artifact-types\\html.md' })).toBe(true)
    expect(isGuideRead('read', { path: '~/.nexgile/docs/artifact-templates/report.html' })).toBe(true)
    process.env.NEXGILE_CONFIG_DIR = '/tmp/profile/config'
    expect(isGuideRead('read', { path: '/tmp/profile/config/docs/artifacts.md' })).toBe(true)
    expect(isGuideRead('read', { path: '/tmp/profile/config/sessions/x/long.txt' })).toBe(false)
  })

  it('any other read or tool is not', () => {
    expect(isGuideRead('read', { path: '/home/a/project/docs/artifacts.md' })).toBe(false)
    expect(isGuideRead('read', { path: '/home/a/.nexgile/docsy/x.md' })).toBe(false)
    expect(isGuideRead('bash', { command: 'cat ~/.nexgile/docs/artifacts.md' })).toBe(false)
    expect(isGuideRead(undefined, { path: '/home/a/.nexgile/docs/a.md' })).toBe(false)
  })
})

describe('resultTokenLimit', () => {
  const guide = { type: 'html' }
  it('a guide gets the guide cap on a large window, the usual cap otherwise', () => {
    expect(resultTokenLimit(1_000_000, 'mcp__session__create_artifact', guide)).toBe(GUIDE_TOKEN_LIMIT)
    expect(resultTokenLimit(undefined, 'mcp__session__create_artifact', guide)).toBe(GUIDE_TOKEN_LIMIT)
    expect(resultTokenLimit(1_000_000, 'read', { path: '/x/project/a.md' })).toBe(TOKEN_LIMIT)
  })
  it('a guide never takes more than a quarter of a small window, and never less than the usual cap', () => {
    expect(resultTokenLimit(128_000, 'mcp__session__create_artifact', guide)).toBe(32_000)
    expect(resultTokenLimit(20_000, 'mcp__session__create_artifact', guide)).toBe(Math.max(tokenLimitFor(20_000), 5_000))
  })
  it('the ~13k-token artifacts guide is under the cap on a 200k window', () => {
    expect(resultTokenLimit(200_000, 'read', { path: '/h/.nexgile/docs/artifacts.md' })).toBeGreaterThan(13_000)
  })
})
