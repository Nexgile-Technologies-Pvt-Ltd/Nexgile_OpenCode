/**
 * CLI-5: a whole chat with its folder, packed by one program and taken by another one, each with the real SessionManager and
 * settings of its own. Then the taking program is killed at random places and started again: the chat is there once, with
 * everything, and what was cut off leaves nothing behind.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StoredMessage } from '@nexgile/core/types'
import type { TakenChat } from '@nexgile/shared/chat-moves/types'
import { commit, env, git, put, says, setUp, tearDown, world, type World } from './move-lib'

setDefaultTimeout(120_000)
beforeAll(setUp)
afterAll(tearDown)

const PROGRAM = join(import.meta.dir, 'move-program.ts')

function start(mode: string, settings: { base: string } & Record<string, unknown>) {
  return Bun.spawn(['bun', PROGRAM, mode, JSON.stringify(settings)], {
    env: { ...env, NEXGILE_CONFIG_DIR: join(settings.base, 'settings') }, stdout: 'pipe', stderr: 'pipe',
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run(mode: string, settings: { base: string } & Record<string, unknown>): Promise<any> {
  const program = start(mode, settings)
  const [out, err, code] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text(), program.exited])
  if (code !== 0) throw new Error(`${mode} failed: ${err.slice(-2_000)}`)
  return JSON.parse(out.trimEnd().split('\n').at(-1)!)
}

/** 400 steps, each with its words, a tool and what it answered, some of them with paths of the computer. */
function conversation(): StoredMessage[] {
  const messages: StoredMessage[] = [{
    id: 'm-0', type: 'user', content: 'Why is the total wrong in <folder>/src/total.ts?', timestamp: 1_000,
    attachments: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, type: 'text', name: `file ${i}.txt`, mimeType: 'text/plain', size: 13, storedPath: `<chat>/attachments/file ${i}.txt` })),
  } as StoredMessage]
  for (let i = 1; i <= 400; i++) {
    messages.push({ id: `t-${i}`, type: 'tool', content: '', toolName: 'Read', toolUseId: `u${i}`, toolInput: { file_path: '<folder>/src/total.ts' }, toolResult: `line ${i} of <folder>/src/total.ts`, toolStatus: 'completed', timestamp: 1_000 + i, turnId: 'x' } as StoredMessage)
  }
  messages.push({ id: 'm-end', type: 'assistant', content: 'The tax is counted twice, as <space>/sources/notes/guide.md says.', timestamp: 2_000 } as StoredMessage)
  return messages
}

/** A chat on the computer with its folder, in the file that travels. */
async function packed(w: World, more: Record<string, unknown> = {}) {
  put(w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
  commit(w.computer, 'voucher')
  appendFileSync(join(w.computer, 'src/voucher.ts'), '// two\n')
  commit(w.computer, 'voucher two')
  appendFileSync(join(w.computer, 'src/voucher.ts'), '// three\n')
  appendFileSync(join(w.computer, 'README.md'), 'more\n')
  put(w.computer, 'test/pay.ts', 'test\n')
  const base = join(w.dir, 'desktop')
  const { chatId, folder } = await run('make', { base, folder: w.computer, messages: conversation() })
  const pack = join(w.dir, 'chat.move')
  await run('pack', { base, chatId, pack, move: 'move-1', checkout: w.cloud, ...more })
  return { base, chatId: chatId as string, chatFolder: folder as string, pack }
}

const taking = (w: World, pack: string) => ({ base: join(w.dir, 'workspace'), pack, move: 'move-1', checkout: w.cloud })
const chatsOn = (w: World) => readdirSync(join(w.dir, 'workspace/workspace/sessions')).filter(name => !name.startsWith('.'))

/** Nothing that is not of the one chat: no second folder, branch or chat, and none that only the machine sees. */
function expectOnce(w: World, taken: TakenChat): void {
  expect(git(w.cloud, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice(9)).sort()).toEqual([w.cloud, taken.folder!].sort())
  expect(git(w.cloud, 'branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual(['main', 'voucher'])
  expect(readdirSync(join(w.dir, 'cloud')).sort()).toEqual(['shop-demo', 'shop-demo-voucher'])
  expect(chatsOn(w)).toEqual([taken.chatId])
}

describe('a chat that moves', () => {
  it('goes on with everything: 400 steps, five attachments, two commits that are not pushed, three changed files', async () => {
    const w = world()
    const { chatId, chatFolder, pack } = await packed(w)
    const { taken, messages, moves, folder, before, startedBy, workingDirectory } = await run('take', taking(w, pack))
    expect(before).toBe(false)
    expect(says(taken.folder)).toEqual(says(w.computer))
    expect(git(taken.folder, 'log', '--format=%s', '-2')).toBe('voucher two\nvoucher\n')
    expect(taken).toMatchObject({ branch: 'voucher', isRenamed: false, differs: [] })
    expect(workingDirectory).toBe(taken.folder)
    expect(startedBy).toBe('person-1')
    expectOnce(w, taken)

    expect(messages.length).toBe(402)
    const text = JSON.stringify(messages)
    expect(text).not.toContain(w.computer)
    expect(text).not.toContain(chatFolder)
    expect(messages[0].content).toBe(`Why is the total wrong in ${taken.folder}/src/total.ts?`)
    // The guide of a source lies in the workspace's own folder, and that is another one here
    expect(messages.at(-1).content).toBe(`The tax is counted twice, as ${join(folder, '../..')}/sources/notes/guide.md says.`)
    expect(text).not.toContain(join(chatFolder, '../..'))
    for (const [i, file] of messages[0].attachments.entries()) expect(readFileSync(file.storedPath, 'utf8')).toBe(`attachment ${i}\n`)
    expect(readFileSync(join(folder, 'plans/plan.md'), 'utf8')).toBe(`# Plan\nChange ${taken.folder}/src/total.ts\n`)
    // The agent's engine reads every step
    const engine = readFileSync(join(folder, '.pi-sessions', readdirSync(join(folder, '.pi-sessions'))[0]!), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
    expect(engine[0].cwd).toBe(taken.folder)
    expect(engine.filter(entry => entry.message?.role === 'toolResult').length).toBe(400)

    expect(moves.length).toBe(1)
    expect(moves[0]).toMatchObject({ id: 'move-1', way: 'in', lastMessageId: 'm-end', other: { side: 'computer', chatId }, folder: taken.folder, branch: 'voucher' })
    expect(moves[0].note).toContain(`You now work in "${taken.folder}" on the branch "voucher"`)
    expect(moves[0].note).toContain('".env", "node_modules/"')

    // Once more: the same chat, and nothing new
    const again = await run('take', taking(w, pack))
    expect(again).toMatchObject({ before: true, taken })
    expectOnce(w, taken)
    // A chat that is there is not thrown away by who only wanted to stop the sending
    expect(await run('drop', taking(w, pack))).toEqual({ dropped: false })
    expectOnce(w, taken)
  })

  it('is there once and whole after the machine went away at random places, 30 times', async () => {
    const time = await (async () => {
      const w = world()
      const { pack } = await packed(w)
      const program = start('take', taking(w, pack))
      const reader = program.stdout.getReader()
      await reader.read()
      const from = performance.now()
      await program.exited
      return performance.now() - from
    })()
    // Killed up to five times on its way to one chat. One that ends before the kill comes does not count: then another chat goes
    let toKill = 30
    const one = async () => {
      const w = world()
      const { pack } = await packed(w)
      const refs = git(join(w.dir, 'origin.git'), 'for-each-ref')
      for (let n = 0; n < 5 && toKill > 0; n++) {
        const program = start('take', taking(w, pack))
        await program.stdout.getReader().read()
        await Bun.sleep(Math.random() * time)
        program.kill('SIGKILL')
        if ((await program.exited) === 0) break
        toKill--
      }
      const { taken, messages } = await run('take', taking(w, pack))
      expect(messages.length).toBe(402)
      expect(says(taken.folder)).toEqual(says(w.computer))
      expectOnce(w, taken)
      expect(git(join(w.dir, 'origin.git'), 'for-each-ref')).toBe(refs)
    }
    while (toKill > 0) await Promise.all(Array.from({ length: 3 }, one))
  }, 300_000)

  it('leaves nothing when it was cut off and is thrown away', async () => {
    const w = world()
    const { pack } = await packed(w)
    // Stopped when the folder is made and the chat is not
    const program = start('take', taking(w, pack))
    await program.stdout.getReader().read()
    while (!existsSync(join(w.dir, 'cloud/shop-demo-voucher/README.md'))) await Bun.sleep(2)
    program.kill('SIGKILL')
    await program.exited
    expect(existsSync(join(w.dir, 'cloud/shop-demo-voucher'))).toBe(true)
    expect(await run('drop', taking(w, pack))).toEqual({ dropped: true })
    expect(git(w.cloud, 'worktree', 'list').trim().split('\n').length).toBe(1)
    expect(git(w.cloud, 'branch', '--format=%(refname:short)').trim()).toBe('main')
    expect(readdirSync(join(w.dir, 'cloud'))).toEqual(['shop-demo'])
    expect(chatsOn(w)).toEqual([])
    expect(readdirSync(join(w.dir, 'workspace/journal'))).toEqual([])
  })
})
