/** The program that copies a workspace's volume (MCH-1), on two folders without Docker. It runs in the runner image, so with GNU's tools. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newCopyRef } from '../volume-copies.ts'
import { DockerVolumeCopies } from './docker-copies.ts'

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

test('the disk of a build carries Docker\'s images, a thread\'s copy does not; both carry the system packages (MCH-5) and the databases (MCH-6), which a thread can do without', async () => {
  const keeps = async (source: { isEnvironment?: boolean; withoutDatabases?: boolean }) => {
    let order = { keeps: [] as string[], leaves: [] as string[] }
    const copies = new DockerVolumeCopies({
      image: 'runner', exec: async () => ({ code: 0, stdout: '', stderr: '' }),
      talk: (args) => {
        order = JSON.parse(args.find((arg) => arg.startsWith('NEXGILE_COPY='))!.slice('NEXGILE_COPY='.length))
        return { say: () => {}, hear: async () => '{"event":"ready"}', ended: async () => ({ code: 0, stderr: '' }), kill: () => {} }
      },
    })
    await copies.begin(newCopyRef(), { orgId: 'o', workspaceId: '0197a000-0000-7000-8000-000000000002', ...source })
    expect(order.leaves).toContain('home/.local/config/docker/config.json')
    return ['system', 'side-services/settings', 'side-services/data', 'containers'].filter((folder) => order.keeps.includes(folder)).map((folder) => folder.split('/').at(-1))
  }
  expect(await keeps({ isEnvironment: true })).toEqual(['system', 'settings', 'data', 'containers'])
  expect(await keeps({})).toEqual(['system', 'settings', 'data'])
  expect(await keeps({ withoutDatabases: true })).toEqual(['system', 'settings'])
})
