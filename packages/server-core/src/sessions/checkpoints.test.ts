/**
 * Per-prompt checkpoints through the SessionManager (KR-107 Restore, KR-108 Revert): a checkpoint
 * per prompt, Revert of the latest turn, and Restore of files plus conversation (in place, with
 * the backend context cut at the last remaining reply).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionPath, saveSession } from '../../../shared/src/sessions/storage.ts'
import { captureCheckpointForToolUse, checkpointsSettled, listCheckpointTurnIds } from '@nexgile/shared/checkpoints'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { SessionManager, createManagedSession, hasConversationStarted } from './SessionManager.ts'
import { getClaudeTurnAnchor } from './session-manager/turn-anchors.ts'

/** Where the Claude program's transcript has a reply: its own id, which is another one than the model's (`msg_…`). */
const placeOf = (reply: number) => `3f2b8c1e-0000-4000-8000-${String(reply).padStart(12, '0')}`

describe('session checkpoints', () => {
  let tmpRoot: string
  let work: string
  let sm: SessionManager
  let events: any[]
  /** The files each turn was given. */
  let given: string[][]

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-checkpoints-'))
    work = join(tmpRoot, 'work')
    mkdirSync(work, { recursive: true })
    sm = new SessionManager()
    events = []
    given = []
    sm.setEventSink(((_channel: string, _target: unknown, event: unknown) => { events.push(event) }) as never)
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  /**
   * A session whose fake agent handles prompts like "write a.txt hello": it captures the file the
   * way both backends do from PreToolUse, writes it, and replies with a Claude-style message uuid.
   */
  async function session(id: string) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: 'checkpoints' }, workspace as never, { messagesLoaded: true })
    managed.workingDirectory = work
    managed.sdkSessionId = 'sdk-1'
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    await saveSession({ id, workspaceRootPath: tmpRoot, createdAt: 1, lastUsedAt: 1, messages: [], tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } } as any)
    let reply = 0
    const agent = {
      getModel: () => 'claude-sonnet-4-6',
      setAllSources: () => {},
      getSessionId: () => 'sdk-1',
      chat: async function* (message: string, attachments?: Array<{ name: string; storedPath?: string }>) {
        // what an agent gets of a text is its place
        given.push((attachments ?? []).map(({ name, storedPath }) => `${name}: ${storedPath && readFileSync(storedPath, 'utf8')}`))
        const [verb, name, content] = message.split(' ')
        if (verb === 'write' && name) {
          await captureCheckpointForToolUse(id, 'Write', { file_path: name, content })
          writeFileSync(join(work, name), content ?? '')
        }
        // An edit that finds nothing to replace: noted before it runs, then nothing is written
        if (verb === 'miss' && name) await captureCheckpointForToolUse(id, 'Edit', { file_path: name })
        reply++
        yield { type: 'text_complete', text: `done ${reply}`, turnId: `msg_reply${reply}`, sdkMessageUuid: placeOf(reply) }
        yield { type: 'complete' }
      },
    }
    ;(sm as any).getOrCreateAgent = async () => agent
    ;(sm as any).startPreTurnDecisions = async () => ({ thinkingOverride: null, suggestionHint: null })
    return managed
  }

  const userIds = (managed: { messages: Array<{ role: string; id: string }> }) =>
    managed.messages.filter(m => m.role === 'user').map(m => m.id)
  const file = (name: string) => join(work, name)

  it('takes a checkpoint for every prompt, even one that edits nothing', async () => {
    const managed = await session('every-prompt')
    await sm.sendMessage(managed.id, 'hello')
    await sm.sendMessage(managed.id, 'write a.txt one')
    const ids = userIds(managed)
    const checkpoints = await sm.listSessionCheckpoints(managed.id)
    expect(checkpoints.map(c => c.messageId)).toEqual(ids)
    expect(checkpoints[0]!.files).toEqual([])
    expect(checkpoints[1]!.files).toEqual([{ path: file('a.txt'), displayPath: 'a.txt', existed: false }])
    expect(checkpoints.map(c => c.isLatest)).toEqual([false, true])
  })

  // A thread's first message is its brief. Restore there left the thread without its task, and put the brief's instructions
  // to the model into the person's message box (#1112).
  it('does not go back to before a message that the app wrote, whatever words the chat shows for it', async () => {
    const managed = await session('brief')
    await sm.sendMessage(managed.id, 'write a.txt one', [], [], { hidden: true, shownAs: 'Please write it' })
    await sm.sendMessage(managed.id, 'write a.txt two')
    const [brief, second] = userIds(managed)
    expect((await sm.listSessionCheckpoints(managed.id)).map(c => c.messageId)).toEqual([second!])
    await expect(sm.previewCheckpointRestore(managed.id, brief!)).rejects.toThrow('This message started the thread')
    await expect(sm.restoreCheckpoint(managed.id, brief!)).rejects.toThrow('This message started the thread')
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('two')
    await sm.restoreCheckpoint(managed.id, second!)
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
    expect(userIds(managed)).toEqual([brief!])
  })

  it('calls the count of the context old once a part of the conversation is gone', async () => {
    const managed = await session('meter')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    managed.tokenUsage = { inputTokens: 5, outputTokens: 0, totalTokens: 5, contextTokens: 0, costUsd: 0, contextUsage: { usedTokens: 92_000, limitTokens: 115_000, limitKind: 'compaction', isEstimate: true, isStale: false, canCompact: true } }
    await sm.restoreCheckpoint(managed.id, userIds(managed)[1]!)
    expect(managed.tokenUsage.contextUsage).toMatchObject({ usedTokens: 92_000, isStale: true })
    expect(events.findLast(e => e.type === 'usage_update')).toMatchObject({ sessionId: managed.id, tokenUsage: { contextUsage: { isStale: true } } })
  })

  it('offers nothing to revert after an edit that wrote nothing', async () => {
    const managed = await session('failed-edit')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'miss a.txt')
    expect((await sm.listSessionCheckpoints(managed.id)).map(c => [c.files.length, c.isLatest])).toEqual([[1, false], [0, true]])
  })

  it('reverts the latest turn and keeps the conversation (KR-108)', async () => {
    const managed = await session('revert')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('two')
    const messageCount = managed.messages.length

    const outcome = await sm.revertLatestTurn(managed.id)
    expect(outcome.written).toEqual([file('a.txt')])
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
    expect(managed.messages).toHaveLength(messageCount + 1)
    expect(managed.messages.at(-1)).toMatchObject({ role: 'info', infoLevel: 'success' })
    expect(events.some(e => e.type === 'info' && /Reverted/.test(e.message))).toBe(true)
    const latest = (await sm.listSessionCheckpoints(managed.id)).find(c => c.isLatest)
    expect(latest?.revertedAt).toBeGreaterThan(0)
  })

  // One press on Undo took the lines away that a colleague had typed into the file after the agent's turn (#1113)
  it('names files that were changed after the turn before it undoes them too', async () => {
    const managed = await session('changed-since')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    await checkpointsSettled(getSessionPath(tmpRoot, managed.id))
    writeFileSync(file('a.txt'), 'two, and a line by hand')
    const messageCount = managed.messages.length

    const asked = await sm.revertLatestTurn(managed.id)
    expect(asked).toEqual({ written: [], deleted: [], skipped: [], failed: [], changedSince: [{ path: file('a.txt'), displayPath: 'a.txt', action: 'write', changedSince: true }] })
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('two, and a line by hand')
    expect(managed.messages).toHaveLength(messageCount)
    // Restore's dialog says the same of the file
    const [first] = userIds(managed)
    expect((await sm.previewCheckpointRestore(managed.id, first!)).changes).toEqual([{ path: file('a.txt'), displayPath: 'a.txt', action: 'delete', changedSince: true }])

    expect((await sm.revertLatestTurn(managed.id, { includeLater: true })).written).toEqual([file('a.txt')])
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
  })

  it('asks nothing when only the agent changed the files, or somebody already put one back', async () => {
    const managed = await session('only-the-agent')
    await sm.sendMessage(managed.id, 'write a.txt one')
    const [first] = userIds(managed)
    expect((await sm.previewCheckpointRestore(managed.id, first!)).changes).toEqual([{ path: file('a.txt'), displayPath: 'a.txt', action: 'delete' }])
    rmSync(file('a.txt'))
    expect((await sm.revertLatestTurn(managed.id)).changedSince).toBeUndefined()
  })

  // "How much time will it take?" sent while a turn ran was steered into it: as the latest visible
  // message it hid that turn's Undo, and Revert failed with "no checkpoint to revert".
  it('undoes the changes the person saw, not those of a turn that a colleague started since', async () => {
    const managed = await session('two-people')
    await sm.sendMessage(managed.id, 'write a.txt one')
    const [mine] = userIds(managed)
    expect(await sm.lastPromptId(managed.id)).toBe(mine)
    await sm.sendMessage(managed.id, 'write b.txt two')
    await expect(sm.revertLatestTurn(managed.id, { messageId: mine })).rejects.toThrow('A message was sent in this chat in the meantime')
    expect(existsSync(file('a.txt')) && existsSync(file('b.txt'))).toBe(true)
    const theirs = await sm.lastPromptId(managed.id)
    expect(theirs).toBe(userIds(managed)[1])
    expect((await sm.revertLatestTurn(managed.id, { messageId: theirs })).deleted).toEqual([file('b.txt')])
  })

  it('keeps the Undo with the prompt when a message was steered into its turn', async () => {
    const managed = await session('steered')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    managed.messages.push({ id: 'steer-1', role: 'user', content: 'How much time will it take?', timestamp: Date.now(), steered: true } as never)

    const latest = (await sm.listSessionCheckpoints(managed.id)).find(c => c.isLatest)
    expect(latest?.messageId).toBe(userIds(managed)[1])
    await sm.revertLatestTurn(managed.id)
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
  })

  it('treats a steer the turn never took, replayed as a prompt, as a prompt again', async () => {
    const managed = await session('replayed')
    const message = { id: 'replayed-1', role: 'user', content: 'hello', timestamp: Date.now(), steered: true }
    managed.messages.push(message as never)
    await sm.beginTurnCheckpoint(managed as never, message as never, false)
    expect(message.steered).toBeUndefined()
    expect((await sm.listSessionCheckpoints(managed.id)).find(c => c.isLatest)?.messageId).toBe('replayed-1')
  })

  it('restores files and conversation to before a prompt, cutting the backend context at the last reply (KR-107)', async () => {
    const managed = await session('restore')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    await sm.sendMessage(managed.id, 'write b.txt bee')
    const [first, second] = userIds(managed)
    const firstReply = managed.messages.find(m => m.role === 'assistant')!

    const preview = await sm.previewCheckpointRestore(managed.id, second!)
    expect(preview.changes.map(c => [c.displayPath, c.action])).toEqual([['a.txt', 'write'], ['b.txt', 'delete']])
    expect(preview.removedMessageCount).toBe(4)

    const outcome = await sm.restoreCheckpoint(managed.id, second!, { by: 'member-a' })
    expect(outcome.restoredPrompt).toBe('write a.txt two')
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
    expect(existsSync(file('b.txt'))).toBe(false)
    expect(managed.messages.map(m => m.content)).toEqual(['write a.txt one', 'done 1'])
    expect(events.at(-1)).toMatchObject({ type: 'messages_truncated', fromMessageId: second, restoredPrompt: 'write a.txt two', restoredBy: 'member-a' })

    // The backend forks its own session at the remaining reply (Claude: resumeSessionAt).
    const anchor = await getClaudeTurnAnchor(sm.getSessionPath(managed.id)!, firstReply.id)
    expect(anchor?.sdkMessageUuid).toBe(placeOf(1))
    expect(managed.sdkSessionId).toBeUndefined()
    expect(managed.branchContextStrategy).toBe('sdk-fork')
    expect(managed.branchFromSdkSessionId).toBe('sdk-1')
    expect(managed.branchFromSdkTurnId).toBe(placeOf(1))
    expect(managed.branchFromMessageId).toBe(firstReply.id)

    // Checkpoints of the dropped prompts are gone; the remaining one still restores.
    expect(await listCheckpointTurnIds(sm.getSessionPath(managed.id)!)).toEqual([first!])
    await sm.restoreCheckpoint(managed.id, first!)
    expect(existsSync(file('a.txt'))).toBe(false)
    expect(managed.messages).toEqual([])
    // Nothing left: the next prompt starts a fresh backend session.
    expect(managed.branchContextStrategy).toBeUndefined()
    expect(managed.branchFromSdkSessionId).toBeUndefined()
  })

  // Read from its file with a count, then emptied: the old count made it "Failed to load conversation" after a reload (#1112)
  it('counts the messages that are left, so a chat restored to its first message is empty and not one that failed to load', async () => {
    const managed = await session('restore-count')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    managed.messageCount = managed.messages.length
    const counts = async () => [sm.getSessions('ws-test')[0]?.messageCount, (await sm.getSession(managed.id))?.messageCount]
    expect(await counts()).toEqual([4, 4])

    await sm.restoreCheckpoint(managed.id, userIds(managed)[1]!)
    expect(await counts()).toEqual([2, 2])
    await sm.restoreCheckpoint(managed.id, userIds(managed)[0]!)
    expect(await counts()).toEqual([0, 0])
    expect(hasConversationStarted(managed)).toBe(false)
  })

  // Edit, as in Claude: back to before the message, then the edited words in its place
  it('edits a sent message: restores to before it and sends the edited words, leaving the message box alone', async () => {
    const managed = await session('edit')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    await sm.sendMessage(managed.id, 'write b.txt bee')
    const second = userIds(managed)[1]!

    await expect(sm.editCheckpointMessage(managed.id, second, '   ')).rejects.toThrow('Write the message to send')
    const outcome = await sm.editCheckpointMessage(managed.id, second, 'write a.txt TWO')
    expect(outcome.restoredPrompt).toBe('write a.txt two')
    const truncated = events.find(e => e.type === 'messages_truncated')
    expect(truncated).toMatchObject({ fromMessageId: second })
    expect(truncated.restoredPrompt).toBeUndefined()
    // The edited message runs as the new turn
    for (let i = 0; i < 50 && managed.messages.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 20))
    expect(managed.messages.map(m => m.content)).toEqual(['write a.txt one', 'done 1', 'write a.txt TWO', 'done 4'])
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('TWO')
    expect(existsSync(file('b.txt'))).toBe(false)
  })

  it('an edited message reads its files again, but in the cloud none that the runner keeps to itself', async () => {
    const managed = await session('edit-files')
    const saved = process.env.NEXGILE_SANDBOX_REQUIRED
    const closed = join(tmpRoot, 'of-the-runner')
    mkdirSync(closed)
    writeFileSync(join(closed, 'known.txt'), 'somebody else\'s')
    writeFileSync(join(tmpRoot, 'mine.txt'), 'my own')
    const stored = [join(tmpRoot, 'mine.txt'), join(closed, 'known.txt')].map((storedPath, i) => ({ id: `f${i}`, type: 'text' as const, name: `f${i}.txt`, mimeType: 'text/plain', size: 6, storedPath }))
    setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }])
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      await sm.sendMessage(managed.id, 'look', undefined, stored)
      await sm.editCheckpointMessage(managed.id, userIds(managed)[0]!, 'look again')
      for (let i = 0; i < 50 && given.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20))
      expect(given[1]).toEqual(['f0.txt: my own'])
    } finally {
      setCloudDenyList(null)
      if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = saved
    }
  })

  it('an edited reply stays a reply to the same message', async () => {
    const managed = await session('edit-reply')
    await sm.sendMessage(managed.id, 'write a.txt one')
    const answer = managed.messages.find(m => m.role === 'assistant')!
    const replyTo = { messageId: answer.id, role: 'assistant' as const, text: 'done 1' }
    await sm.sendMessage(managed.id, 'write a.txt two', [], [], { replyTo })
    const second = userIds(managed)[1]!
    expect(managed.messages.find(m => m.id === second)?.replyTo).toEqual(replyTo)

    await sm.editCheckpointMessage(managed.id, second, 'write a.txt TWO')
    for (let i = 0; i < 50 && managed.messages.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 20))
    const edited = managed.messages.find(m => m.role === 'user' && m.content === 'write a.txt TWO')
    expect(edited?.replyTo).toEqual(replyTo)
  })

  it('seeds a fresh backend session when the remaining reply has no turn anchor', async () => {
    const managed = await session('seeded')
    await sm.sendMessage(managed.id, 'write a.txt one')
    managed.sdkSessionId = 'sdk-other' // a later SDK session: the anchor no longer matches
    await sm.sendMessage(managed.id, 'write a.txt two')
    await sm.restoreCheckpoint(managed.id, userIds(managed)[1]!)
    expect(managed.branchContextStrategy).toBe('seeded-fresh-session')
    expect(managed.branchSeedApplied).toBe(false)
    expect(managed.sdkSessionId).toBeUndefined()
  })

  it('keeps what Undo rewind needs, and an undo puts the conversation and its context back (THR-12)', async () => {
    const managed = await session('undo')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    const [, second] = userIds(managed)
    const before = managed.messages.map(m => m.content)

    await sm.restoreCheckpoint(managed.id, second!, { files: false, keepUndo: true })
    expect(managed.messages.map(m => m.content)).toEqual(['write a.txt one', 'done 1'])
    expect(managed.sdkSessionId).toBeUndefined()
    // The dropped turn's checkpoint stays for the undo.
    expect(await listCheckpointTurnIds(sm.getSessionPath(managed.id)!)).toContain(second!)
    expect(await sm.canUndoCheckpointRestore(managed.id)).toBe(true)

    const undone = await sm.undoCheckpointRestore(managed.id)
    expect(undone.restoredMessageCount).toBe(2)
    expect(managed.messages.map(m => m.content)).toEqual(before)
    expect(managed.sdkSessionId).toBe('sdk-1')
    expect(managed.branchContextStrategy).toBeUndefined()
    // It names the prompt that is in the chat again, so the message box can let go of it
    expect(events.at(-1)).toMatchObject({ type: 'messages_restored', sessionId: managed.id, prompt: 'write a.txt two' })
    expect((await sm.listSessionCheckpoints(managed.id)).map(c => c.messageId)).toEqual(userIds(managed))
    // Once undone there is nothing more to undo.
    expect(await sm.canUndoCheckpointRestore(managed.id)).toBe(false)
    await expect(sm.undoCheckpointRestore(managed.id)).rejects.toThrow(/no rewind to undo/)
  })

  it('refuses an undo once the conversation went on, and lets go of what it kept (THR-12)', async () => {
    const managed = await session('undo-moved-on')
    await sm.sendMessage(managed.id, 'write a.txt one')
    await sm.sendMessage(managed.id, 'write a.txt two')
    const second = userIds(managed)[1]!
    await sm.restoreCheckpoint(managed.id, second, { files: false, keepUndo: true })
    await sm.sendMessage(managed.id, 'hello again')
    expect(await sm.canUndoCheckpointRestore(managed.id)).toBe(false)
    await expect(sm.undoCheckpointRestore(managed.id)).rejects.toThrow(/went on since/)
    expect(await listCheckpointTurnIds(sm.getSessionPath(managed.id)!)).not.toContain(second)
  })

  it('refuses to restore or revert while a turn is running', async () => {
    const managed = await session('busy')
    await sm.sendMessage(managed.id, 'write a.txt one')
    managed.isProcessing = true
    await expect(sm.revertLatestTurn(managed.id)).rejects.toThrow(/Stop the current response/)
    await expect(sm.restoreCheckpoint(managed.id, userIds(managed)[0]!)).rejects.toThrow(/Stop the current response/)
  })

  it("the chat's Restore and Edit stop a reply that is still running, then rewind", async () => {
    const managed = await session('mid-reply')
    const agent = await (sm as any).getOrCreateAgent(managed)
    const plain = agent.chat
    let release = () => {}
    // "slow a.txt" changes a.txt, then works on until it is stopped
    agent.chat = async function* (message: string) {
      if (!message.startsWith('slow')) return yield* plain(message)
      await captureCheckpointForToolUse(managed.id, 'Write', { file_path: 'a.txt', content: 'slow' })
      writeFileSync(file('a.txt'), 'slow')
      await new Promise<void>(resolve => { release = resolve })
    }
    agent.forceAbort = () => release()
    agent.dispose = () => {}
    // As the real factory does: the session holds its agent (Stop reaches it through the session)
    ;(sm as any).getOrCreateAgent = async (m: any) => (m.agent = agent)
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 20))
      expect(check()).toBe(true)
    }

    await sm.sendMessage(managed.id, 'write a.txt one')
    void sm.sendMessage(managed.id, 'slow a.txt')
    await until(() => managed.isProcessing && readFileSync(file('a.txt'), 'utf-8') === 'slow')
    const outcome = await sm.restoreCheckpoint(managed.id, userIds(managed)[1]!, { stopReply: true })
    expect(outcome.restoredPrompt).toBe('slow a.txt')
    expect(managed.isProcessing).toBe(false)
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('one')
    expect(managed.messages.map(m => m.content)).toEqual(['write a.txt one', 'done 1'])

    void sm.sendMessage(managed.id, 'slow a.txt')
    await until(() => managed.isProcessing && readFileSync(file('a.txt'), 'utf-8') === 'slow')
    await sm.editCheckpointMessage(managed.id, userIds(managed)[1]!, 'write a.txt edited')
    await until(() => managed.messages.length === 4 && !managed.isProcessing)
    expect(managed.messages.map(m => m.content)).toEqual(['write a.txt one', 'done 1', 'write a.txt edited', 'done 2'])
    expect(readFileSync(file('a.txt'), 'utf-8')).toBe('edited')
  })
})
