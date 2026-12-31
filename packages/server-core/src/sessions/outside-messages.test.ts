/**
 * DOR-1 (#2306): a message that a person wrote outside the app, in the chat it comes to.
 *
 * - The chat keeps where it came from, and the model is told it beside the words; what the person wrote stays as it is.
 * - It is the person's (their rights hold), but not the owner's own word in the app: the owner's settings stay the owner's.
 * - It is still from outside when it waited over a restart, and when it goes into a running turn.
 * - Two messages from different places are not joined into one turn, which is told one place only.
 * - A chat made for it is at most as free as the door asked.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageOutside } from '@nexgile/core/types'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { loadSession } from '@nexgile/shared/sessions'
import { outsideMessageNote } from '@nexgile/shared/threads/outside'
import * as midTurnMessages from '../decisions/mid-turn-messages.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { turnPersonOf } from './session-manager/turn-persons'

const EDDIE = { id: 'user-eddie', name: 'Eddie Editor' }
const SLACK: MessageOutside = { door: 'slack', from: '#shop', id: 'm1' }
const said = (outside: MessageOutside = SLACK): SendMessageOptions => ({ author: EDDIE, outside })
const note = (outside: MessageOutside = SLACK) => outsideMessageNote({ ...outside, person: EDDIE })

async function waitFor(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await Bun.sleep(5)
  if (!condition()) throw new Error(`timed out waiting for ${what}`)
}

describe('a message from outside in a chat', () => {
  let root: string
  let sm: SessionManager
  let turns: Array<{ message: string; context: string; person: string; authors: Array<string | null> }>
  let steers: Array<{ message: string; note?: string }>
  let release: (() => void) | undefined
  let holds: boolean

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-outside-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    ;(sm as never as { decisionFeatureActive: () => boolean }).decisionFeatureActive = () => false
    turns = []
    steers = []
    holds = false
  })
  afterEach(() => {
    release?.()
    mock.restore()
    rmSync(root, { recursive: true, force: true })
  })

  function chat(id: string, canSteer = false, messagesLoaded = true) {
    const managed = createManagedSession({ id, name: 'Repair the build' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: 1 } as never, { messagesLoaded })
    ;(sm as never as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    ;(managed as { agent: unknown }).agent = {
      getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', dispose: () => {}, canSteerNow: () => canSteer,
      redirect: (message: string, metadata?: { note?: string }) => { if (canSteer) steers.push({ message, note: metadata?.note }); return canSteer },
      chat: async function* (message: string, _attachments: unknown, options?: unknown) {
        const person = turnPersonOf(managed)
        turns.push({ message, context: JSON.stringify(options ?? {}), person: person.kind === 'person' ? person.id : person.kind, authors: [...(managed.turnAuthors ?? [])] })
        if (holds) await new Promise<void>(resolve => { release = resolve })
        yield { type: 'text_complete', text: 'Done.' }
        yield { type: 'complete' }
      },
    }
    ;(sm as never as { getOrCreateAgent: (m: { agent: unknown }) => Promise<unknown> }).getOrCreateAgent = async m => m.agent
    return managed
  }

  it('is kept as it was written, with where it came from, and the model is told that beside it', async () => {
    const managed = chat('one')
    await sm.sendMessage('one', 'Use pnpm', undefined, undefined, said())
    await (sm as never as { flushSession(id: string): Promise<void> }).flushSession('one')
    expect(managed.messages.find(m => m.role === 'user')).toMatchObject({ content: 'Use pnpm', outside: SLACK, author: EDDIE })
    expect(loadSession(root, 'one')!.messages.find(m => m.type === 'user')).toMatchObject({ content: 'Use pnpm', outside: SLACK, author: EDDIE })
    expect(turns).toHaveLength(1)
    expect(turns[0]!.message).toBe('Use pnpm')
    expect(turns[0]!.context).toContain(JSON.stringify(note()).slice(1, -1))
  })

  it("is told to the model of a message of the app's own neither, nor of the brief of a thread, which says it itself", async () => {
    chat('two')
    await sm.sendMessage('two', 'Use pnpm', undefined, undefined, { author: EDDIE })
    await sm.sendMessage('two', '<task>…</task>', undefined, undefined, { ...said(), hidden: true })
    expect(turns).toHaveLength(2)
    for (const turn of turns) expect(turn.context).not.toContain('#shop')
  })

  it("works with the rights of the person, and is not the owner's own word", async () => {
    chat('three')
    await sm.sendMessage('three', 'Change the setting', undefined, undefined, said())
    await sm.sendMessage('three', 'Go on', undefined, undefined, { hidden: true })
    await sm.sendMessage('three', 'Change the setting', undefined, undefined, { author: EDDIE })
    expect(turns.map(t => t.person)).toEqual([EDDIE.id, EDDIE.id, EDDIE.id])
    expect(turns.map(t => t.authors)).toEqual([[null], [null], [EDDIE.id]])
  })

  it('goes into a running turn with the note beside it, and makes the turn no longer only of the owner', async () => {
    const managed = chat('four', true)
    holds = true
    const first = sm.sendMessage('four', 'Repair the build', undefined, undefined, { author: EDDIE })
    await waitFor(() => turns.length === 1, 'the turn')
    await sm.sendMessage('four', 'Use pnpm', undefined, undefined, said())
    expect(steers).toEqual([{ message: 'Use pnpm', note: note() }])
    expect([...managed.turnAuthors!]).toEqual([EDDIE.id, null])
    expect(managed.messages.findLast(m => m.role === 'user')).toMatchObject({ content: 'Use pnpm', outside: SLACK })
    release!()
    await first
  })

  it('is still from outside when it waited over a restart', async () => {
    const waiting = chat('five')
    waiting.messages = [{ id: 'q1', role: 'user', content: 'Use pnpm', timestamp: 1, isQueued: true, author: EDDIE, outside: SLACK }] as never
    ;(sm as never as { persistSession(m: unknown): void }).persistSession(waiting)
    await (sm as never as { flushSession(id: string): Promise<void> }).flushSession('five')
    chat('five', false, false)
    await sm.sendMessage('five', 'And be quick', undefined, undefined, { author: EDDIE })
    await waitFor(() => turns.length === 2, 'both turns')
    expect(turns.map(t => t.message)).toEqual(['Use pnpm', 'And be quick'])
    expect(turns[0]!.context).toContain('#shop')
    expect(turns[0]!.authors).toEqual([null])
    expect(turns[1]!.context).not.toContain('#shop')
  })

  it('is joined with the message before it only when both came from the same place', async () => {
    const managed = chat('six')
    managed.isProcessing = true
    ;(sm as never as { decisionFeatureActive: (f: string) => boolean }).decisionFeatureActive = f => f === 'midTurnMessages'
    ;(sm as never as { decideMidTurnDelivery: () => Promise<string> }).decideMidTurnDelivery = async () => 'queue'
    const asked = spyOn(midTurnMessages, 'isContinuation').mockResolvedValue(true)
    await sm.sendMessage('six', 'when you push,', undefined, undefined, said())
    await sm.sendMessage('six', 'name it X', undefined, undefined, said({ ...SLACK, id: 'm2' }))
    await sm.sendMessage('six', 'and tell me', undefined, undefined, { author: EDDIE })
    await sm.sendMessage('six', 'with a link', undefined, undefined, said({ door: 'teams', from: 'Shop' }))
    await Bun.sleep(20)
    expect(managed.messageQueue.map(entry => entry.mergeWith && managed.messageQueue.indexOf(entry.mergeWith as never))).toEqual([undefined, 0, undefined, undefined])
    expect(asked).toHaveBeenCalledTimes(1)
    managed.isProcessing = false
  })
})

describe('the permission mode of a chat that is made for work from outside', () => {
  const configPath = join(CONFIG_DIR, 'config.json')
  const WS = 'ws-dor1-mode'
  let previous: string | null
  let root: string
  let sm: SessionManager

  beforeAll(() => {
    previous = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    root = mkdtempSync(join(tmpdir(), 'dor1-mode-'))
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: WS, name: 'DOR-1', slug: 'dor1', createdAt: 1, updatedAt: 1, defaults: { permissionMode: 'allow-all' } }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    writeFileSync(configPath, JSON.stringify({ workspaces: [{ id: WS, name: 'DOR-1', rootPath: root, createdAt: 1 }], activeWorkspaceId: WS, activeSessionId: null }))
    sm = new SessionManager()
    sm.setEventSink(() => {})
  })
  afterAll(() => {
    if (previous === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previous)
    rmSync(root, { recursive: true, force: true })
  })

  const mode = async (options: Record<string, unknown>, permissionModeAtMost?: string) => {
    const made = await sm.createSession(WS, options as never, (permissionModeAtMost ? { permissionModeAtMost } : undefined) as never)
    return sm.sessions.get(made.id)!.permissionMode
  }

  it("is the workspace's own, but never freer than the ceiling, wherever the mode comes from", async () => {
    expect(await mode({})).toBe('allow-all')
    expect(await mode({}, 'guarded')).toBe('guarded')
    expect(await mode({}, 'ask')).toBe('ask')
    expect(await mode({ permissionMode: 'allow-all' }, 'guarded')).toBe('guarded')
  })

  it('stays stricter where the workspace or the caller is stricter', async () => {
    expect(await mode({ permissionMode: 'safe' }, 'guarded')).toBe('safe')
    expect(await mode({ permissionMode: 'ask' }, 'guarded')).toBe('ask')
  })
})
