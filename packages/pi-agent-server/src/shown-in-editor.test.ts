/** What a command writes, also for a terminal of the editor (CLI-3), with the real shell of the engine. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createLocalBashOperations, type BashOperations } from '@earendil-works/pi-coding-agent'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STOPPED_IN_EDITOR } from '../../shared/src/agent/editor/terminals.ts'
import { shownIn, withOutputInEditor } from './shown-in-editor.ts'

const root = mkdtempSync(join(tmpdir(), 'shown-in-editor-'))
afterAll(() => { rmSync(root, { recursive: true, force: true }) })
const real = withOutputInEditor(createLocalBashOperations())

async function run(command: string, { folder = mkdtempSync(join(root, 'c-')) as string | null, operations = real, timeout = undefined as number | undefined, signal = undefined as AbortSignal | undefined, onData = (_text: string, _folder: string) => {} } = {}) {
  let text = ''
  const done = await shownIn.run(folder ?? undefined, () => operations.exec(command, root, { onData: (data) => { text += data.toString(); onData(text, folder!) }, timeout, signal }))
    .then(({ exitCode }) => ({ exitCode }), (error: Error) => ({ error: error.message }))
  const read = (name: string) => (folder && existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null)
  return { ...done, text, out: read('out'), code: read('code') }
}

describe.skipIf(process.platform === 'win32')('a command that an editor shows', () => {
  test.concurrent('writes to both, with its exit code', async () => {
    expect(await run('echo one; sleep 0.2; echo two >&2; exit 3')).toMatchObject({ exitCode: 3, text: 'one\ntwo\n', out: 'one\ntwo\n', code: '3\n' })
    expect(await run('true')).toMatchObject({ exitCode: 0, text: '', out: '', code: '0\n' })
  })

  test.concurrent('is as it was where no editor shows it, and where its folder is gone', async () => {
    expect(await run('echo one', { folder: null })).toEqual({ exitCode: 0, text: 'one\n', out: null, code: null })
    expect(await run('echo one', { folder: join(root, 'nowhere') })).toEqual({ exitCode: 0, text: 'one\n', out: null, code: null })
  })

  test.concurrent('two at a time keep apart', async () => {
    const [one, two] = await Promise.all([run('echo 1; sleep 0.2; echo 1'), run('echo 2; sleep 0.1; echo 2')])
    expect([one.out, two.out]).toEqual(['1\n1\n', '2\n2\n'])
  })

  test.concurrent('stops when the person closes the terminal, and says so to the agent', async () => {
    const ran = await run(`echo begun; sleep 61; touch ${root}/after`, { onData: (text, folder) => { if (text === 'begun\n') writeFileSync(join(folder, 'stop'), '') } })
    expect(ran).toMatchObject({ exitCode: 130, text: `begun\n\n${STOPPED_IN_EDITOR}\n`, out: 'begun\n', code: '130\n' })
    expect(existsSync(join(root, 'after'))).toBe(false)
  })

  test.concurrent('says in the terminal that the time was over, and the engine hears it as before', async () => {
    const ran = await run('echo begun; sleep 62', { timeout: 1 })
    expect(ran).toMatchObject({ error: 'timeout:1', out: 'begun\n\n[It took longer than 1 seconds and was stopped.]\n', code: '130\n' })
  })

  test.concurrent('a stop of the whole turn is none of the editor', async () => {
    const stop = new AbortController()
    const ran = await run('echo begun; sleep 63', { signal: stop.signal, onData: () => stop.abort() })
    expect(ran).toMatchObject({ error: 'aborted', text: 'begun\n', code: '130\n' })
  })

  test.concurrent('what nobody can read goes to the agent, and the terminal has an end', async () => {
    const million = Buffer.alloc(1024 * 1024, 'x')
    const loud: BashOperations = { exec: async (_command, _cwd, { onData }) => { for (let i = 0; i < 20; i++) onData(million); return { exitCode: 0 } } }
    const ran = await run('loud', { operations: withOutputInEditor(loud) })
    expect(ran.text.length).toBe(20 * 1024 * 1024)
    expect(ran.out!.length).toBeLessThan(16 * 1024 * 1024 + 100)
    expect(ran.out).toEndWith('x\n[The rest is not shown here.]\n')
  })
})
