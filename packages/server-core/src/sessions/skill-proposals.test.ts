/**
 * SKL-08 (#185): a skill suggested from the session's work, in the session.
 *
 * - After a turn of 4 tool calls or more, the session's model is asked once; a suggestion is
 *   a card (an `info` message with `skillProposal`), saved with the session and sent to the app.
 *   Nothing is written to a skill folder.
 * - A short turn, an automation's session or a subtask's asks nothing.
 * - The card's buttons: Review returns the draft; Save writes it and the card says where;
 *   Dismiss and Don't suggest skills answer the card; Don't suggest skills turns the setting off.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Message } from '@nexgile/core/types'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { getSkillSuggestionsEnabled, loadStoredConfig, saveConfig, setSkillSuggestionsEnabled } from '@nexgile/shared/config/storage'
import { invalidateSkillsCache } from '@nexgile/shared/skills'
import { proposeSkillAfterTurn, resetSkillProposalsForTests, respondSkillProposal } from './session-manager/skill-proposals.ts'

const ANSWER = JSON.stringify({
  proposal: 'new',
  name: 'add-node-test',
  description: 'Adds a node:test test for a function and runs npm test. Use when the user asks to add a test.',
  body: '# Add a node test\n\n1. Read the function.\n2. Write test/<name>.test.js.\n3. Run `npm test`.\n',
  reason: 'repeated routine',
})

let root: string
let folder: string
let hadConfig: boolean

beforeEach(() => {
  root = mkdtempSync(join(resolveConfigDir(), 'skl08-session-'))
  folder = join(root, 'repo')
  mkdirSync(folder, { recursive: true })
  rmSync(join(resolveConfigDir(), 'skill-proposals'), { recursive: true, force: true })
  resetSkillProposalsForTests()
  hadConfig = !!loadStoredConfig()
  if (!hadConfig) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  setSkillSuggestionsEnabled(true)
  invalidateSkillsCache()
})

afterEach(() => {
  setSkillSuggestionsEnabled(true)
  if (!hadConfig) rmSync(join(resolveConfigDir(), 'config.json'), { force: true })
  rmSync(root, { recursive: true, force: true })
  rmSync(join(resolveConfigDir(), 'skill-proposals'), { recursive: true, force: true })
})

let seq = 0
const msg = (role: Message['role'], content: string, extra: Partial<Message> = {}): Message => ({ id: `m${++seq}`, role, content, timestamp: ++seq, ...extra })
const tool = (command: string): Message => msg('tool', '', { toolName: 'Bash', toolInput: { command }, toolResult: 'ok', toolStatus: 'completed' })

function setup(toolCalls: number, extra: Record<string, unknown> = {}) {
  const queries: Array<{ prompt: string; systemPrompt?: string; model?: string }> = []
  const messages: Message[] = [
    msg('user', 'Add a test for slugify; we do this for every function.'),
    ...Array.from({ length: toolCalls }, (_, i) => tool(`step ${i}`)),
    msg('assistant', 'Done.'),
  ]
  const managed = {
    id: 's1',
    workspace: { id: 'ws1', rootPath: root },
    workingDirectory: folder,
    model: 'main-model',
    messages,
    agent: { queryLlm: async (request: { prompt: string; systemPrompt?: string; model?: string }) => { queries.push(request); return { text: ANSWER } } },
    ...extra,
  }
  const events: Array<{ type: string; message: Message }> = []
  const broadcasts: string[] = []
  let persisted = 0
  let clock = 1000
  const manager = {
    sessions: new Map([['s1', managed]]),
    persistSession: () => { persisted++ },
    sendEvent: (event: { type: string; message: Message }) => events.push(event),
    monotonic: () => ++clock,
    broadcastSkillsChanged: (workspaceId: string) => broadcasts.push(workspaceId),
  }
  return {
    managed, messages, queries, events, broadcasts, persisted: () => persisted,
    propose: () => proposeSkillAfterTurn.call(manager as never, managed as never),
    respond: (action: 'review' | 'save' | 'dismiss' | 'turnOff', scope?: 'project' | 'global') =>
      respondSkillProposal.call(manager as never, 's1', messages.find(m => m.skillProposal)!.id, action, scope),
  }
}

describe('proposeSkillAfterTurn', () => {
  it('asks the session model once and adds the card; nothing is written', async () => {
    const s = setup(5)
    const card = await s.propose()
    expect(s.queries).toHaveLength(1)
    expect(s.queries[0]!.model).toBe('main-model')
    expect(card).toMatchObject({ kind: 'new', name: 'add-node-test', saveTo: ['project', 'global'], status: 'pending' })
    const message = s.messages.at(-1)!
    expect(message).toMatchObject({ role: 'info', skillProposal: { name: 'add-node-test' } })
    expect(s.events).toEqual([{ type: 'skill_proposal', sessionId: 's1', message }] as never)
    expect(s.persisted()).toBe(1)
    expect(existsSync(join(folder, '.nexgile'))).toBe(false)
    // One per session: the next turn asks nothing
    s.messages.push(msg('user', 'again'), ...Array.from({ length: 4 }, (_, i) => tool(`more ${i}`)), msg('assistant', 'ok'))
    expect(await s.propose()).toBeUndefined()
    expect(s.queries).toHaveLength(1)
  })

  it('asks nothing for a short turn, an automation session or a subtask', async () => {
    const short = setup(3)
    expect(await short.propose()).toBeUndefined()
    const automation = setup(6, { triggeredBy: { automationName: 'nightly' } })
    expect(await automation.propose()).toBeUndefined()
    const subtask = setup(6, { parentSessionId: 'parent' })
    expect(await subtask.propose()).toBeUndefined()
    // Sync Files of a spec: the app wrote the request and reads the answer, so it is no work of the person
    const syncFiles = setup(6, { turnReadByApp: true })
    expect(await syncFiles.propose()).toBeUndefined()
    expect(short.queries.length + automation.queries.length + subtask.queries.length + syncFiles.queries.length).toBe(0)
  })

  it('asks nothing while Suggest skills from my work is off', async () => {
    setSkillSuggestionsEnabled(false)
    const s = setup(6)
    expect(await s.propose()).toBeUndefined()
    expect(s.queries).toHaveLength(0)
  })
})

describe('respondSkillProposal', () => {
  it('Review returns the draft; Save writes it and the card says where', async () => {
    const s = setup(5)
    const card = (await s.propose())!
    expect(await s.respond('review')).toEqual({ draft: card.draft })
    expect(existsSync(join(folder, '.nexgile'))).toBe(false)
    const saved = await s.respond('save', 'project')
    const file = join(folder, '.nexgile', 'skills', 'add-node-test', 'SKILL.md')
    expect(saved).toMatchObject({ status: 'saved', savedPath: file })
    expect(readFileSync(file, 'utf-8')).toBe(card.draft)
    expect(s.broadcasts).toEqual(['ws1'])
    expect(s.events.at(-1)!.message.skillProposal?.status).toBe('saved')
  })

  it('a failed Save says why and can be tried again elsewhere', async () => {
    const s = setup(5)
    await s.propose()
    mkdirSync(join(folder, '.nexgile', 'skills', 'add-node-test'), { recursive: true })
    writeFileSync(join(folder, '.nexgile', 'skills', 'add-node-test', 'SKILL.md'), 'mine')
    const failed = await s.respond('save', 'project')
    expect(failed).toMatchObject({ status: 'failed', error: expect.stringMatching(/^alreadyExists/) })
    expect(readFileSync(join(folder, '.nexgile', 'skills', 'add-node-test', 'SKILL.md'), 'utf-8')).toBe('mine')
  })

  it('Dismiss records the name; Don\'t suggest skills turns the setting off', async () => {
    const s = setup(5)
    await s.propose()
    expect(await s.respond('dismiss')).toMatchObject({ status: 'dismissed' })
    const ledger = JSON.parse(readFileSync(join(resolveConfigDir(), 'skill-proposals', 'ledger.json'), 'utf-8'))
    expect(Object.values(ledger.workspaces as Record<string, { dismissed: Record<string, number> }>)[0]!.dismissed['add-node-test']).toBeNumber()
    expect(await s.respond('turnOff')).toMatchObject({ status: 'turnedOff' })
    expect(getSkillSuggestionsEnabled()).toBe(false)
  })
})
