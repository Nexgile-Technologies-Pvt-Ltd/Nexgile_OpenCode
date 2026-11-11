/**
 * THR-01-18: a project whose workspace and folder paths hold spaces and non-ASCII letters has its
 * thread records written and read back whole.
 */

import { afterEach, beforeEach, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject } from '../../projects/storage.ts'
import { appendProjectChatEntry, projectThreadsPaths, readProjectChat, readThreadsIndex, updateThreads } from '../storage.ts'
import type { ProjectChatEntry } from '../types.ts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'Ünïcødé spaces 日本 ')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

it('writes and reads threads.json and chat.jsonl under paths with spaces and non-ASCII letters (THR-01-18)', () => {
  const root = join(dir, 'my workspace ñ')
  const folder = join(dir, 'földer x 東京')
  const project = createProject(root, { name: 'Café Ölçü 東京', workingDirectory: folder })
  updateThreads(root, project.slug, threads => {
    threads.push({ id: 'thr_1', title: 'Überprüfung 検査', task: 'Prüfe alles', createdAt: new Date().toISOString(), folder, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] })
  })
  const entry: ProjectChatEntry = { id: 'msg_1', at: new Date().toISOString(), kind: 'user_message', text: 'héllo wörld 你好', files: [] }
  appendProjectChatEntry(root, project.slug, entry)

  expect(existsSync(projectThreadsPaths(root, project.slug).threads)).toBe(true)
  const [thread] = readThreadsIndex(root, project.slug).threads
  expect(thread).toMatchObject({ title: 'Überprüfung 検査', folder })
  expect(readProjectChat(root, project.slug)).toMatchObject([{ id: 'msg_1', text: 'héllo wörld 你好' }])
})
