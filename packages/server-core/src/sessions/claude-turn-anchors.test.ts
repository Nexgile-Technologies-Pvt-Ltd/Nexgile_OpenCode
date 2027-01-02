/** Where the replies of a chat stand in the history that the Claude program keeps: a changed message and a branch cut it there. */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { carryClaudeTurnAnchors, getClaudeTurnAnchorsPath, isClaudeMessageUuid, loadClaudeTurnAnchors, saveClaudeTurnAnchor } from './session-manager/turn-anchors.ts'

const place = (reply: number) => `3f2b8c1e-0000-4000-8000-00000000000${reply}`
let root: string
const folder = (name: string) => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'claude-turn-anchors-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('takes the place in the program\'s history, and not the id that the model gave the answer', () => {
  expect([place(1), 'msg_01AbCdEfGh', '', '3f2b8c1e'].map(isClaudeMessageUuid)).toEqual([true, false, false, false])
})

it('a chat cut at a reply keeps the places of what is left, for the next change', async () => {
  const chat = folder('chat')
  for (const reply of [1, 2, 3]) await saveClaudeTurnAnchor(chat, `m${reply}`, 'first', place(reply))
  await saveClaudeTurnAnchor(chat, 'older', 'before', place(4))
  carryClaudeTurnAnchors(chat, chat, 'first', 'second', new Set(['m1', 'm2', 'older', 'asked']))
  const { anchors } = loadClaudeTurnAnchors(chat)
  expect(Object.entries(anchors).map(([id, { sdkSessionId, sdkMessageUuid }]) => [id, sdkSessionId, sdkMessageUuid]).sort()).toEqual([
    ['m1', 'second', place(1)], ['m2', 'second', place(2)], ['m3', 'first', place(3)], ['older', 'before', place(4)],
  ])
})

it('a branch gets them from the chat that it came from, and that chat keeps its own', async () => {
  const [chat, branch, empty] = [folder('chat'), folder('branch'), folder('empty')]
  for (const reply of [1, 2]) await saveClaudeTurnAnchor(chat, `m${reply}`, 'first', place(reply))
  carryClaudeTurnAnchors(chat, branch, 'first', 'second', new Set(['m1']))
  expect(loadClaudeTurnAnchors(branch).anchors).toEqual({ m1: { sdkSessionId: 'second', sdkMessageUuid: place(1) } })
  expect(Object.values(loadClaudeTurnAnchors(chat).anchors).map(({ sdkSessionId }) => sdkSessionId)).toEqual(['first', 'first'])
  carryClaudeTurnAnchors(empty, empty, 'first', 'second', new Set(['m1']))
  expect(existsSync(getClaudeTurnAnchorsPath(empty))).toBe(false)
})
