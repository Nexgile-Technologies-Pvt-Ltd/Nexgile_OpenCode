/** The editor of a chat (CLI-3): whose it is, and what stays of its texts after a turn. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EDITOR_TEXTS, type ShownCommand } from '@nexgile/shared/agent/editor'
import { getSessionPath } from '@nexgile/shared/sessions'
import { editorCallbacks, endTurnInEditor, setSessionEditor, takeSessionEditor } from './session-manager/editor'
import type { ManagedSession } from './session-manager/managed-session'
import type { SessionManager } from './SessionManager'

let root = ''
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'session-editor-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const make = () => {
  const managed = { id: 'chat', workspace: { rootPath: root }, workingDirectory: root } as unknown as ManagedSession
  const manager = { sessions: new Map([['chat', managed]]) } as unknown as SessionManager
  const editor = (text: string | null) => ({ text: { read: async () => text } })
  return { managed, manager, editor, callbacks: editorCallbacks(managed) }
}

describe('the editor of a chat', () => {
  it('is there as long as the one who gave it says so, and another one that came meanwhile stays', async () => {
    const { managed, manager, editor, callbacks } = make()
    expect(callbacks.editorFilesFn()).toBeNull()
    const [first, second] = [editor('first'), editor('second')]
    expect(setSessionEditor.call(manager, 'nobody', first)).toBe(false)
    expect(setSessionEditor.call(manager, 'chat', first)).toBe(true)
    setSessionEditor.call(manager, 'chat', second)
    takeSessionEditor.call(manager, 'chat', first)
    writeFileSync(join(root, 'a.ts'), 'disk')
    expect(await callbacks.editorFilesFn()!.look(join(root, 'a.ts'))).toEqual({ kind: 'unsaved', text: 'second' })
    takeSessionEditor.call(manager, 'chat', second)
    takeSessionEditor.call(manager, 'nobody', second)
    expect(callbacks.editorFilesFn()).toBeNull()
    expect(managed.editor).toBeUndefined()
  })

  // On Windows an editor shows no command in a terminal of its own (`EditorTerminals`)
  it.skipIf(process.platform === 'win32')('shows the commands of its own time: their terminals end with the turn, and with the editor', async () => {
    const { managed, manager, callbacks } = make()
    const shown: ShownCommand[] = []
    const editor = { show: (one: ShownCommand) => { shown.push(one) } }
    setSessionEditor.call(manager, 'chat', { text: { read: async () => null } })
    expect(callbacks.editorTerminalsFn()).toBeNull()
    setSessionEditor.call(manager, 'chat', editor)
    expect(callbacks.editorFilesFn()).toBeNull()
    const isOver = (one: ShownCommand) => existsSync(join(one.folder, 'code'))
    callbacks.editorTerminalsFn()!.begin('first', 'npm test', root)
    endTurnInEditor(managed)
    expect(shown.map(isOver)).toEqual([true])
    const begin = (id: string) => {
      const terminals = callbacks.editorTerminalsFn()!
      writeFileSync(join(terminals.begin(id, 'npm start', root)!, 'pid'), String(process.pid))
      terminals.end(id, true)
    }
    begin('second')
    endTurnInEditor(managed)
    expect(shown.map(isOver)).toEqual([true, false])
    // Another one that came meanwhile
    setSessionEditor.call(manager, 'chat', editor)
    expect(shown.map(isOver)).toEqual([true, true])
    begin('third')
    takeSessionEditor.call(manager, 'chat', editor)
    expect(shown.map(isOver)).toEqual([true, true, true])
    expect(shown.map((one) => one.callId)).toEqual(['first', 'second', 'third'])
    // They go by themselves a few seconds later, which is longer than this test
    for (const { folder } of shown) rmSync(folder, { recursive: true })
  })

  it('leaves no copy of a text that is not saved after the turn', async () => {
    const { managed, manager, editor } = make()
    const copies = join(getSessionPath(root, 'chat'), EDITOR_TEXTS)
    mkdirSync(join(copies, 'x'), { recursive: true })
    writeFileSync(join(copies, 'x', 'a.ts'), 'typed')
    endTurnInEditor(managed)
    expect(existsSync(copies)).toBe(true)
    setSessionEditor.call(manager, 'chat', editor('typed'))
    endTurnInEditor(managed)
    for (let i = 0; i < 100 && existsSync(copies); i++) await Bun.sleep(10)
    expect(existsSync(copies)).toBe(false)
  })
})
