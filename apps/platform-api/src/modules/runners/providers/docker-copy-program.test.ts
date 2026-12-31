/** The program that copies a workspace's volume (MCH-1), on two folders without Docker. It runs in the runner image, so with GNU's tools. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PROGRAM = readFileSync(join(import.meta.dir, 'docker-copy-program.ts'), 'utf8')
const isLinux = process.platform === 'linux'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-copy-'))
  mkdirSync(join(root, 'source', 'workspace'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** Runs the program: `whileItWorks` is called until it says "ready", then the source stands still and the cut comes. */
async function copy(whileItWorks: () => void): Promise<Array<{ event: string; code?: string; message?: string }>> {
  const order = JSON.stringify({ source: join(root, 'source'), target: join(root, 'target'), keeps: ['workspace'], leaves: [] })
  const program = Bun.spawn([process.execPath, '-e', PROGRAM], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { ...process.env, TMPDIR: root, NEXGILE_COPY: order } })
  const said: Array<{ event: string; code?: string; message?: string }> = []
  const heard = (async () => {
    let rest = ''
    for await (const piece of program.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + piece).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        said.push(JSON.parse(line))
        if (said.at(-1)!.event === 'ready') {
          program.stdin.write('cut\n')
          program.stdin.end()
        }
      }
    }
  })()
  while (said.length === 0 && program.exitCode === null) {
    whileItWorks()
    await Bun.sleep(0)
  }
  await Promise.all([heard, program.exited])
  return said
}

test.if(isLinux)('a file that a program writes without a pause does not stop the copy, and the copy has its last state', async () => {
  const busy = join(root, 'source', 'workspace', 'busy.log')
  writeFileSync(busy, Buffer.alloc(64 * 1024 * 1024, 'x'))
  writeFileSync(join(root, 'source', 'workspace', 'still.txt'), 'as it was')
  const said = await copy(() => appendFileSync(busy, 'one more line\n'))
  expect(said.map(({ event, message }) => [event, message])).toEqual([['ready', undefined], ['cut', undefined]])
  const copied = join(root, 'target', 'workspace')
  expect(readFileSync(join(copied, 'still.txt'), 'utf8')).toBe('as it was')
  expect(readFileSync(join(copied, 'busy.log')).equals(readFileSync(busy))).toBe(true)
}, 60_000)
