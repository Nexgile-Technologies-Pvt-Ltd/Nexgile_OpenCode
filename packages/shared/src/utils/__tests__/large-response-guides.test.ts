import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GUIDE_TOKEN_LIMIT, guardLargeResult, isGuideRead, isSpecsKnowledgeRead, isSpecsSkillRead, resultTokenLimit, tokenLimitFor, TOKEN_LIMIT } from '../large-response.ts'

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
  it('what the helpers of a Specs answer found gets the guide cap: a summary would lose where it comes from (LIV-3)', () => {
    expect(resultTokenLimit(1_000_000, 'mcp__session__ask_helpers', { tasks: [] })).toBe(GUIDE_TOKEN_LIMIT)
    expect(resultTokenLimit(128_000, 'mcp__session__ask_helpers')).toBe(32_000)
    for (const other of ['mcp__other__ask_helpers', 'ask_helpers', 'mcp__session__call_llm']) expect(resultTokenLimit(1_000_000, other)).toBe(TOKEN_LIMIT)
    expect(isSpecsKnowledgeRead('mcp__specs-help-9f8e7d6c5b4a__read_knowledge_file')).toBe(true)
  })
  it('the ~13k-token artifacts guide is under the cap on a 200k window', () => {
    expect(resultTokenLimit(200_000, 'read', { path: '/h/.nexgile/docs/artifacts.md' })).toBeGreaterThan(13_000)
  })
})

/**
 * KB-1.2: a page of a Specs knowledge file (HND-01 pages them at 50,000 characters, about 12,500 tokens) is read whole
 * through a chat's or a job's Specs source; the MCP pool guards before the agent, with no window, so the page must get
 * through there too.
 */
describe('a page of a Specs knowledge file (KB-1.2)', () => {
  const JOB = 'mcp__specs-job-0a1b2c3d4e5f__read_knowledge_file'
  const CHAT = 'mcp__specs-chat-9f8e7d6c5b4a__read_knowledge_file'
  // the handbook's first page: 50,000 characters of words, then the cursor line
  const page = `${'Sessions end after a period of inactivity; the details are in the later sections. '.repeat(610).slice(0, 50_000)}\n\n_(49146 more characters: call again with cursor 50000.)_`
  let sessionPath = ''
  beforeEach(() => { sessionPath = mkdtempSync(join(tmpdir(), 'kb12-large-')) })
  afterEach(() => rmSync(sessionPath, { recursive: true, force: true }))

  it('is a knowledge read only through a Specs source of a chat or a job', () => {
    expect(isSpecsKnowledgeRead(JOB)).toBe(true)
    expect(isSpecsKnowledgeRead(CHAT)).toBe(true)
    // another server's tool of the same name, another Specs tool, a slug of another shape, no name
    for (const name of ['mcp__acme-docs__read_knowledge_file', 'read_knowledge_file', 'mcp__specs-job-0a1b2c3d4e5f__read_spec_document', 'mcp__specs-job-0a1b2c3d4e5f__search_knowledge', 'mcp__specs-job-abc__read_knowledge_file', 'mcp__specs-job-0a1b2c3d4e5f__read_knowledge_file_v2', 'mcp__xspecs-job-0a1b2c3d4e5f__read_knowledge_file', undefined]) {
      expect(isSpecsKnowledgeRead(name), String(name)).toBe(false)
    }
  })

  it('TRC-8: the outline of a file gets the same cap, so that no section id is lost', () => {
    const outline = 'mcp__specs-chat-9f8e7d6c5b4a__read_knowledge_outline'
    expect(isSpecsKnowledgeRead(outline)).toBe(true)
    expect(resultTokenLimit(128_000, outline)).toBe(32_000)
    expect(isSpecsKnowledgeRead('mcp__acme-docs__read_knowledge_outline')).toBe(false)
  })

  it('gets the guide cap, bounded by the window, and the usual cap otherwise', () => {
    expect(resultTokenLimit(undefined, JOB)).toBe(GUIDE_TOKEN_LIMIT)
    expect(resultTokenLimit(64_000, JOB)).toBe(16_000)
    expect(resultTokenLimit(128_000, CHAT)).toBe(32_000)
    expect(resultTokenLimit(64_000, 'mcp__acme-docs__read_knowledge_file')).toBe(tokenLimitFor(64_000))
  })

  it('a 50,000-character page passes the guard whole, with its cursor; the same text from another tool is summarized', async () => {
    expect(page.length).toBeGreaterThan(50_000)
    const summarize = async () => 'ok'
    // the MCP pool's call: no window
    expect(await guardLargeResult(page, { sessionPath, toolName: JOB, input: { fileId: 'f' }, summarize })).toBeNull()
    // the agent's call on a 64k-token model (DeepSeek's window)
    expect(await guardLargeResult(page, { sessionPath, toolName: CHAT, input: { fileId: 'f' }, summarize, contextWindow: 64_000 })).toBeNull()
    const other = await guardLargeResult(page, { sessionPath, toolName: 'mcp__acme-docs__read_knowledge_file', input: { fileId: 'f' }, summarize })
    expect(other).toContain('summarized')
    expect(other).not.toContain('call again with cursor 50000')
  })

  it('a page too big for a small window is still saved and summarized', async () => {
    // 32k window: a quarter is 8,000 tokens, under the page's ~12,500
    const small = await guardLargeResult(page, { sessionPath, toolName: JOB, input: { fileId: 'f' }, summarize: async () => 'ok', contextWindow: 32_000 })
    expect(small).toContain('Full data saved to')
  })
})

/**
 * A skill of a Specs project says which steps the agent takes. The built-in Reverse engineering skill has 65,000
 * characters: over the usual cap, so a chat that read it again went on from a summary of it.
 */
describe('a skill of a Specs project', () => {
  const CHAT = 'mcp__specs-chat-9f8e7d6c5b4a__read_skill'
  const JOB = 'mcp__specs-job-0a1b2c3d4e5f__read_skill'
  const skill = `${'Step 4: show the person the area and the features, and wait for an answer before you write. '.repeat(720).slice(0, 65_000)}\n\nNever accept a suggestion for the person.`
  let sessionPath = ''
  beforeEach(() => { sessionPath = mkdtempSync(join(tmpdir(), 'skill-large-')) })
  afterEach(() => rmSync(sessionPath, { recursive: true, force: true }))

  it('is a skill read only through a Specs source of a chat or a job', () => {
    for (const name of [CHAT, JOB]) expect(isSpecsSkillRead(name)).toBe(true)
    for (const name of ['read_skill', 'mcp__acme-docs__read_skill', 'mcp__specs-chat-9f8e7d6c5b4a__list_skills', 'mcp__specs-chat-9f8e7d6c5b4a__read_skill_v2', undefined]) {
      expect(isSpecsSkillRead(name), String(name)).toBe(false)
    }
  })

  it('is read whole, by the pool that knows no window and on a model with 131,072 tokens; elsewhere it is summarized', async () => {
    const summarize = async () => 'ok'
    const input = { project: 'NEX', skill: 'reverse-engineering' }
    expect(await guardLargeResult(skill, { sessionPath, toolName: CHAT, input, summarize })).toBeNull()
    expect(await guardLargeResult(skill, { sessionPath, toolName: CHAT, input, summarize, contextWindow: 131_072 })).toBeNull()
    expect(await guardLargeResult(skill, { sessionPath, toolName: 'mcp__acme-docs__read_skill', input, summarize })).toContain('summarized')
  })
})
