import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteSession, listSessions } from '../storage.ts'

/** Root may remove what is in a folder that nobody may write to, and Windows has no such folder. */
const canBeHeld = process.platform !== 'win32' && process.getuid?.() !== 0
const node = Bun.which('node')

describe('a chat that is deleted', () => {
  let root = ''
  const folder = () => join(root, 'sessions', 'one')
  const held = () => join(folder(), 'attachments')
  const header = JSON.stringify({ id: 'one', workspaceRootPath: 'x', createdAt: 1, lastUsedAt: 1, messageCount: 1 })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nexgile-delete-session-'))
    mkdirSync(held(), { recursive: true })
    writeFileSync(join(held(), 'a.docx'), 'a')
    for (const name of ['session.jsonl', 'session.jsonl.tmp', 'session.jsonl.header.tmp']) writeFileSync(join(folder(), name), `${header}\n`)
  })
  afterEach(() => {
    if (existsSync(held())) chmodSync(held(), 0o755)
    rmSync(root, { recursive: true, force: true })
  })

  test('goes with its folder', () => {
    expect(listSessions(root).map(s => s.id)).toEqual(['one'])
    expect(deleteSession(root, 'one')).toBe(true)
    expect(existsSync(folder())).toBe(false)
    expect(deleteSession(root, 'one')).toBe(true)
  })

  test.if(canBeHeld)('does not come back when a file beside it cannot be removed, and its folder goes the next time', () => {
    chmodSync(held(), 0o555)
    expect(deleteSession(root, 'one')).toBe(false)
    expect(existsSync(join(held(), 'a.docx'))).toBe(true)
    expect(listSessions(root)).toEqual([])
    chmodSync(held(), 0o755)
    expect(deleteSession(root, 'one')).toBe(true)
    expect(existsSync(folder())).toBe(false)
  })

  // the desktop app runs in Node, whose removal of a folder ends at the first file that it cannot remove; Bun's goes on with the others
  test.if(canBeHeld && node !== null)('does not come back in the desktop app either', async () => {
    const entry = join(root, 'entry.ts')
    writeFileSync(entry, `import { deleteSession, listSessions } from ${JSON.stringify(join(import.meta.dir, '../storage.ts'))}\nconst root = process.argv[2]!\nconsole.log(JSON.stringify([deleteSession(root, 'one'), listSessions(root).length]))\n`)
    const built = await Bun.build({ entrypoints: [entry], target: 'node', format: 'esm', outdir: join(root, 'built'), naming: 'entry.mjs' })
    expect(built.success).toBe(true)
    chmodSync(held(), 0o555)
    const ran = spawnSync(node!, [join(root, 'built', 'entry.mjs'), root], { encoding: 'utf8' })
    expect(ran.stderr).toBe('')
    expect(JSON.parse(ran.stdout)).toEqual([false, 0])
    expect(existsSync(join(held(), 'a.docx'))).toBe(true)
  })
})
