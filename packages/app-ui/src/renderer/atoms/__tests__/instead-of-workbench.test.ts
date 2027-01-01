import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { WorkbenchTab } from '@/components/workbench/workbench-state'
import { openChatInWorkbench, openFileInWorkbench, showInsteadOfWorkbench, toggleWorkbench } from '../workbench'

// The editor's window: `bun test` has none
const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
beforeEach(() => Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true }))
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'window', before)
  else delete (globalThis as { window?: unknown }).window
})

test('on a phone, which has no editor, what would open there is handed on to be shown in another way', () => {
  const shown: (Pick<WorkbenchTab, 'kind'> | null)[] = []
  const end = showInsteadOfWorkbench(tab => shown.push(tab))
  openFileInWorkbench('/data/app.ts')
  openChatInWorkbench('chat-1')
  // Only the editor itself: nothing to show
  toggleWorkbench(true)
  expect(shown).toMatchObject([{ kind: 'file', path: '/data/app.ts' }, { kind: 'chat', sessionId: 'chat-1' }, null])
  end()
  openFileInWorkbench('/data/app.ts')
  expect(shown).toHaveLength(3)
})
