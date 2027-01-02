/** The answer has no place to go: a full disk, a reader who is gone, a folder that is not there any more. A build server sees only the number at the end. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildCli, type TestCli } from './cli.ts'
import { FIXTURES } from './exit-codes.ts'

// the command line starts anew for each call, and a machine can be busy
setDefaultTimeout(60_000)

let cli: TestCli
beforeAll(async () => {
  cli = await buildCli()
  cpSync(join(FIXTURES, 'refund'), join(cli.folder, 'refund'), { recursive: true })
})
afterAll(() => cli.remove())

const env = () => ({ ...process.env, node: 'node', bun: process.execPath, c: cli.program })
/** In a shell, with the program that runs it as `$node` or `$bun`, and the command as `$c`. */
const shell = (line: string) => {
  const { status, stdout, stderr } = spawnSync('bash', ['-c', line], { cwd: cli.folder, encoding: 'utf8', env: env() })
  return { status, stdout, stderr }
}

// Linux has a file that is always full
describe.skipIf(process.platform !== 'linux').each(['node', 'bun'])('in %s', (program) => {
  test('an answer that a full disk does not take ends with 1, and says so', () => {
    const FULL = 'The answer could not be written: the disk is full (ENOSPC).'
    for (const json of ['', ' --json']) expect(shell(`"$${program}" "$c" check refund${json} > /dev/full`)).toEqual({ status: 1, stdout: '', stderr: `${FULL} What the command had to do is done.\n` })
    // another number than 0 says more than this
    expect(shell(`"$${program}" "$c" check nowhere --json > /dev/full`)).toEqual({ status: 2, stdout: '', stderr: `${FULL}\n` })
  })

  test('what stands beside the answer is not what was asked for', () => {
    expect(shell(`"$${program}" "$c" build refund 2> /dev/full`)).toEqual({ status: 0, stdout: 'refund/.nexgile/refund-1.0.0.tar.gz\n', stderr: '' })
  })

  test('a reader who has seen enough is no error, and the number is that of the command', () => {
    for (const [args, exit] of [['--help', 0], ['check refund --json', 0], ['map', 2]] as const) expect([args, shell(`"$${program}" "$c" ${args} | true; exit \${PIPESTATUS[0]}`)]).toEqual([args, { status: exit, stdout: '', stderr: '' }])
  })

  test('a folder that is not there any more is told, to a program too', async () => {
    const gone = join(cli.folder, `gone ${program}`)
    mkdirSync(gone)
    // the shell stands in the folder, and waits for a line until it is gone
    const child = spawn('bash', ['-c', `echo here; read line; "$${program}" "$c" check --json; echo $?; "$${program}" "$c" version`], { cwd: gone, env: env(), stdio: ['pipe', 'pipe', 'pipe'] })
    let [out, error] = ['', '']
    child.stderr.setEncoding('utf8').on('data', (text: string) => (error += text))
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      if (out === '') {
        rmdirSync(gone)
        child.stdin.end('\n')
      }
      out += text
    })
    const exit = await new Promise((resolve) => child.on('close', resolve))
    const message = 'The folder in which you are is not there any more. Go to another one, and call the command again.'
    expect({ exit, error }).toEqual({ exit: 1, error: `${message}\n` })
    expect(out).toBe(`here\n${JSON.stringify({ ok: false, error: { code: 'cannot_read', message } }, null, 2)}\n1\n`)
  })
})
