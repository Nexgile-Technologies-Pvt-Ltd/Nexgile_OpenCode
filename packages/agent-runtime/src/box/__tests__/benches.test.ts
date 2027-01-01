import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import type { BenchAnswer, BenchAsk, BenchCall, BenchSaid } from '../../contracts/index.ts'
import { RemoteBoxes } from '../remote.ts'
import { serveBoxes } from '../service.ts'
import { BENCH_DRIVER, hasOwnBenches, LIMITS_OF_BENCH, ownBenches, type OwnBenches } from '../testing/own-benches.ts'

const MB = 1024 * 1024
const callOf = (id: string, more: Partial<BenchCall> = {}): BenchCall => ({ id, image: 'general', sites: [], never: [], packages: [], repositories: [], author: null, limits: { memory: 1000 * MB, disk: 100 * MB, processes: 200, processors: 1 }, keepSeconds: 60, ...more })
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8')

let open: OwnBenches[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.stop()))
  open = []
})

/** A workbench with short words for what is asked of it. */
async function bench(more: Partial<BenchCall> = {}, options: Parameters<typeof ownBenches>[0] = {}) {
  const all = ownBenches(options)
  open.push(all)
  const { keeper } = all
  expect(await keeper.open(callOf('one', more))).toMatchObject({ kind: 'open', isNew: true })
  let count = 0
  const ask = async (what: BenchAsk, body?: string | Uint8Array, key = `k${++count}`): Promise<BenchAnswer> => keeper.ask('one', key, what, typeof body === 'string' ? Buffer.from(body) : body)
  const done = async (what: BenchAsk, body?: string | Uint8Array): Promise<BenchSaid> => {
    const answer = await ask(what, body)
    if (answer.kind !== 'said' || answer.is !== 'done') throw new Error(JSON.stringify(answer))
    return answer
  }
  const no = async (what: BenchAsk, body?: string): Promise<string | null> => {
    const answer = await ask(what, body)
    return answer.kind === 'said' && answer.is === 'no' ? answer.why : `done: ${JSON.stringify(answer)}`
  }
  const end = async (id: string) => {
    for (;;) {
      const said = await done({ do: 'look', id, wait: 5000, after: 1e12 })
      if (!said.head.running) return { ...said.head, text: text(said.body) } as unknown as { code: number | null; signal: number | null; why: string | null; total: number; head: number; gap: number; folder: string; ms: number; text: string }
    }
  }
  const sh = async (command: string, extra: { seconds?: number; folder?: string } = {}) => {
    const id = `run${++count}`
    await done({ do: 'run', id, seconds: 30, ...extra }, command)
    return end(id)
  }
  return { all, keeper, ask, done, no, sh, end, folder: all.folder() }
}

describe.skipIf(!hasOwnBenches)('a workbench', () => {
  test('commands run one after the other in the folder where the last one ended', async () => {
    const { sh, done, no } = await bench()
    expect(await sh('echo one; echo two >&2; mkdir -p a/b; cd a')).toMatchObject({ code: 0, signal: null, why: null, text: 'one\ntwo\n', folder: 'a' })
    expect(await sh('pwd; cd b; exit 3')).toMatchObject({ code: 3, folder: 'a/b' })
    // the word "exit" ends the command and not the shell of the next one
    expect(await sh('basename "$PWD"; false')).toMatchObject({ code: 1, text: 'b\n' })
    expect(await sh('cd ..; rm -r b', { folder: 'a/b' })).toMatchObject({ code: 0, folder: 'a' })
    expect(await sh('basename "$PWD"', { folder: '.' })).toMatchObject({ text: 'work\n', folder: '.' })
    expect(await no({ do: 'run', id: 'x', seconds: 5, folder: 'a/none' }, 'true')).toBe('There is no folder a/none.')
    expect(await sh('kill -9 $$')).toMatchObject({ code: null, signal: 9 })
    // what does not end by a line, a here-document and an unfinished quote stay with their own command
    expect(await sh('cat <<END\n$((1+1)) "it\'s"\nEND\nprintf last')).toMatchObject({ code: 0, text: '2 "it\'s"\nlast' })
    expect((await sh('echo "never closed')).code).not.toBe(0)
    expect(await sh('echo still here')).toMatchObject({ text: 'still here\n' })
    // nobody answers: whoever asks gets the end of the input at once
    expect(await sh('read -r name || echo nobody')).toMatchObject({ text: 'nobody\n' })
    expect((await done({ do: 'state' })).head).toMatchObject({ processes: 0, jobs: [] })
  })

  test('the same command is not begun twice, and one at a time stands in front', async () => {
    const { done, no, end } = await bench()
    const ask: BenchAsk = { do: 'run', id: 'pay', seconds: 30 }
    await done(ask, 'echo x >> said; sleep 0.5; cat said')
    await done(ask, 'echo x >> said; sleep 0.5; cat said')
    expect(await no({ do: 'run', id: 'other', seconds: 30 }, 'true')).toBe('Another command is still at work.')
    expect((await end('pay')).text).toBe('x\n')
    await done(ask, 'echo x >> said')
    expect((await end('pay')).text).toBe('x\n')
    expect(await no({ do: 'look', id: 'never' })).toBe('There is no such command here.')
  })

  test('a command ends when its time is over or somebody wants it, with all that it has started', async () => {
    const { sh, done, end } = await bench()
    const late = await sh('(trap "" TERM; sleep 77.7) & sleep 77.7', { seconds: 0.5 })
    expect(late).toMatchObject({ why: 'time' })
    expect(late.ms).toBeLessThan(6_000)
    await done({ do: 'run', id: 'long', seconds: 60 }, 'echo begun; setsid sleep 77.7 & sleep 77.7')
    await done({ do: 'look', id: 'long', after: 0, wait: 5000 })
    await done({ do: 'stop', id: 'long' })
    expect(await end('long')).toMatchObject({ why: 'stopped', text: 'begun\n' })
    expect((await sh('pgrep -f "sleep 77[.]7" | wc -l')).text.trim()).toBe('0')
    // a program that hears of it can put its things in order
    await done({ do: 'run', id: 'kind', seconds: 60 }, 'trap "echo saved; exit 0" TERM; echo ready; while true; do sleep 0.1; done')
    await done({ do: 'look', id: 'kind', after: 0, wait: 5000 })
    await done({ do: 'stop', id: 'kind', why: 'person' })
    expect(await end('kind')).toMatchObject({ why: 'person', text: 'ready\nsaved\n' })
  })

  test('nothing that stands behind a program begins when it is ended, whichever hears of it first', async () => {
    // the program is told before its shell, and a long time passes until the next one is told, as on a machine with much to do
    const slow = `
import importlib.util, os, signal, subprocess, sys, time
spec = importlib.util.spec_from_file_location("bench", sys.argv[1])
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)
for what in (signal.SIGTERM, signal.SIGKILL):
    shell = subprocess.Popen(["/bin/bash", "-c", "sleep 77.7; echo late"], stdout=subprocess.PIPE, text=True)
    while not (below := open(f"/proc/{shell.pid}/task/{shell.pid}/children").read().split()):
        time.sleep(0.01)
    job = bench.Job.__new__(bench.Job)
    job.pids = [int(below[0]), shell.pid]
    kill = os.kill
    os.kill = lambda pid, one: (kill(pid, one), time.sleep(0.2))
    job.tell(what)
    os.kill = kill
    print(what.name, repr(shell.communicate()[0]), shell.returncode)
`
    const { stdout, stderr } = Bun.spawnSync(['python3', '-B', '-c', slow, BENCH_DRIVER])
    expect(text(stderr)).toBe('')
    expect(text(stdout)).toBe("SIGTERM '' -15\nSIGKILL '' -9\n")
  })

  test('programs in the background go on, and what a command leaves behind without a word does not', async () => {
    const { sh, done, end } = await bench()
    await done({ do: 'run', id: 'server', seconds: 60, background: true }, 'echo listening; while true; do sleep 0.1; done')
    await sh('sleep 88.8 & disown; echo left')
    expect((await sh('pgrep -f "sleep 88[.]8" | wc -l')).text.trim()).toBe('0')
    const { head } = await done({ do: 'state' })
    expect(head).toMatchObject({ jobs: [{ id: 'server', running: true, total: 10 }] })
    expect(head.processes).toBeGreaterThan(0)
    await done({ do: 'stop', id: 'server' })
    expect(await end('server')).toMatchObject({ why: 'stopped', text: 'listening\n' })
  })

  test('of a long output the beginning and the end are kept', async () => {
    const { sh } = await bench()
    const { text: said, total, head, gap } = await sh('seq 1 200000')
    expect(total).toBe(1_288_895)
    expect(said.startsWith('1\n2\n')).toBe(true)
    expect(said.endsWith('199999\n200000\n')).toBe(true)
    expect(head + (said.length - head) + gap).toBe(total)
    expect(gap).toBeGreaterThan(1_000_000)
  })

  test('memory, processes and the disk have an end each', async () => {
    const { sh } = await bench({ limits: { memory: 200 * MB, disk: 5 * MB, processes: 40, processors: 1 } })
    expect(await sh('for i in 1 2 3; do python3 -c "x = bytearray(90_000_000); import time; time.sleep(20)" & done; wait')).toMatchObject({ why: 'memory' })
    // one program that wants more than all may have hears it by itself
    expect(await sh('python3 -c "bytearray(400_000_000)"')).toMatchObject({ code: 1, text: expect.stringContaining('MemoryError') })
    expect(await sh('for i in $(seq 60); do sleep 20 & done; wait')).toMatchObject({ why: 'processes' })
    expect(await sh('for i in 1 2 3; do head -c 3000000 /dev/zero > big$i; done; sleep 20')).toMatchObject({ why: 'disk' })
    expect(await sh('rm big*; echo fine')).toMatchObject({ code: 0, text: 'fine\n' })
  }, 40_000)

  test('memory that several processes share counts once', async () => {
    const { sh } = await bench({ limits: { memory: 200 * MB, disk: 5 * MB, processes: 40, processors: 1 } })
    // six processes with the same 90 MB, for longer than it takes to count them
    const six = (each: string) => `python3 -c "
import os, time
x = bytearray(90_000_000)
children = []
for _ in range(5):
    child = os.fork()
    if child == 0:
        ${each}
        time.sleep(1)
        os._exit(0)
    children.append(child)
for child in children: os.waitpid(child, 0)
print('fine')"`
    expect(await sh(six('sum(x[::4096])'))).toMatchObject({ code: 0, text: 'fine\n' })
    // the same six, and each writes into its own
    expect(await sh(six('x[::4096] = bytes(len(x[::4096]))'))).toMatchObject({ why: 'memory' })
  }, 40_000)

  test('processes that share memory and end while it is counted do not count as if each had it alone', async () => {
    const { sh } = await bench({ limits: { memory: 200 * MB, disk: 5 * MB, processes: 40, processors: 1 } })
    // five that end together, again and again, so that many of the counts fall into such a moment
    const ends = await sh(`python3 -c "
import os, time
x = bytearray(90_000_000)
until = time.time() + 4
while time.time() < until:
    children = []
    for _ in range(5):
        child = os.fork()
        if child == 0:
            time.sleep(0.02)
            os._exit(0)
        children.append(child)
    for child in children: os.waitpid(child, 0)
print('fine')"`)
    expect(ends).toMatchObject({ code: 0, text: 'fine\n' })
  }, 40_000)

  test('files are read by lines, whatever signs they are written in', async () => {
    const { done, no, folder } = await bench()
    writeFileSync(join(folder, 'long.txt'), Array.from({ length: 5000 }, (_, at) => `line ${at + 1}`).join('\n'))
    writeFileSync(join(folder, 'old.txt'), Buffer.from([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72, 0x20, 0x80]))
    writeFileSync(join(folder, 'wide.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Grüße', 'utf16le')]))
    writeFileSync(join(folder, 'picture.png'), Buffer.from([0x89, 0x50, 0, 0]))
    writeFileSync(join(folder, 'empty'), '')
    mkdirSync(join(folder, 'more'))
    const part = await done({ do: 'read', path: 'long.txt', from: 10, lines: 3 })
    expect([part.head, text(part.body)]).toEqual([{ from: 10, to: 12, lines: 5000, encoding: 'utf-8', path: 'long.txt' }, 'line 10\nline 11\nline 12\n'])
    expect((await done({ do: 'read', path: 'long.txt' })).head).toMatchObject({ from: 1, to: 2000, lines: 5000 })
    expect((await done({ do: 'read', path: 'long.txt', most: 100 })).body.byteLength).toBeLessThanOrEqual(100)
    expect(text((await done({ do: 'read', path: 'old.txt' })).body)).toBe('Müller €')
    expect(text((await done({ do: 'read', path: 'wide.txt' })).body)).toBe('Grüße')
    expect((await done({ do: 'read', path: 'empty' })).head).toMatchObject({ from: 1, to: 0, lines: 0 })
    expect((await done({ do: 'read', path: 'long.txt', from: 9999 })).head).toMatchObject({ to: 9998, lines: 5000 })
    expect(await no({ do: 'read', path: 'picture.png' })).toContain('This file is no text')
    expect(await no({ do: 'read', path: 'more' })).toBe('This is a folder. List it.')
    expect(await no({ do: 'read', path: 'none.txt' })).toBe('There is no such file.')
    expect(await no({ do: 'read', path: '' })).toBe('This is no name of a file.')
    expect(await no({ do: 'read', path: 'a\0b' })).toBe('This is no name of a file.')
  })

  test('files are written and changed as a whole, once for each key', async () => {
    const { done, no, ask, sh, folder } = await bench()
    expect((await done({ do: 'write', path: 'src/deep/a.txt' }, 'one\ntwo\ntwo\n')).head).toEqual({ path: 'src/deep/a.txt', isNew: true })
    expect((await done({ do: 'write', path: 'src/deep/a.txt' }, 'one\ntwo\ntwo\n')).head).toMatchObject({ isNew: false })
    const change = (old: string, now: string, more = {}): [BenchAsk, string] => [{ do: 'change', path: 'src/deep/a.txt', old: Buffer.byteLength(old), ...more }, old + now]
    expect(await no(...change('two', 'three'))).toContain('stands 2 times')
    expect((await done(...change('two', 'three', { all: true }))).head).toMatchObject({ times: 2, line: 2 })
    expect(await no(...change('two', 'four'))).toContain('does not stand in the file')
    expect(await no(...change('', 'four'))).toContain('does not stand in the file')
    // the answer was lost, and somebody asks again
    const again = change('one', 'one one')
    for (let round = 0; round < 2; round++) expect(await ask(again[0], again[1], 'same')).toMatchObject({ is: 'done', head: { times: 1 } })
    expect(readFileSync(join(folder, 'src/deep/a.txt'), 'utf8')).toBe('one one\nthree\nthree\n')
    // a file of Windows keeps the ends of its lines and its signs
    writeFileSync(join(folder, 'win.txt'), Buffer.from('M\xfcller\r\nSchmidt\r\n', 'latin1'))
    await done({ do: 'change', path: 'win.txt', old: Buffer.byteLength('Müller\nSchmidt') }, 'Müller\nSchmidtMüller\nWeiß')
    expect(readFileSync(join(folder, 'win.txt'))).toEqual(Buffer.from('M\xfcller\r\nWei\xdf\r\n', 'latin1'))
    expect(await no({ do: 'change', path: 'win.txt', old: 3 }, 'Wei日本')).toContain('Windows-1252')
    // rights stay, a link stays one, and a folder is none
    await sh('echo "#!/bin/sh" > run.sh; chmod 755 run.sh; ln -s run.sh link')
    await done({ do: 'write', path: 'link' }, '#!/bin/sh\necho hi\n')
    expect((await sh('./run.sh; test -L link && stat -c %a run.sh')).text).toBe('hi\n755\n')
    expect(await no({ do: 'write', path: 'src' }, 'x')).toBe('This is a folder.')
    expect(await no({ do: 'write', path: 'run.sh/x' }, 'x')).toMatch(/file and no folder|something else/)
  })

  test('a folder is listed, and names and lines are found', async () => {
    const { done, no, sh } = await bench()
    await sh('mkdir -p src/lib node_modules/x .git; echo "const price = 3" > src/a.ts; echo "Price of all" > src/lib/b.ts; echo price > node_modules/x/c.ts; echo price > .git/d; ln -s src/a.ts link')
    const list = await done({ do: 'list', depth: 3 })
    expect(text(list.body).split('\n')).toEqual(['.git/', '.git/d  6', 'node_modules/', 'node_modules/x/', 'node_modules/x/c.ts  6', 'src/', 'src/lib/', 'src/lib/b.ts  13', 'src/a.ts  16', 'link -> src/a.ts'])
    expect((await done({ do: 'list', most: 2 })).head).toMatchObject({ cut: true, count: 2 })
    const find = async (ask: Partial<BenchAsk>, body = '') => text((await done({ do: 'find', ...ask } as BenchAsk, body)).body).split('\n')
    expect(await find({}, 'price')).toEqual(['src/a.ts:1: const price = 3'])
    expect(await find({ any_case: true } as never, 'price')).toEqual(['src/a.ts:1: const price = 3', 'src/lib/b.ts:1: Price of all'])
    expect(await find({ hidden: true, name: '*.ts' } as never, 'price')).toEqual(['node_modules/x/c.ts:1: price', 'src/a.ts:1: const price = 3'])
    expect(await find({ name: '*.ts' } as never)).toEqual(['src/a.ts', 'src/lib/b.ts'])
    expect(await find({ pattern: true } as never, 'pr.ce = \\d')).toEqual(['src/a.ts:1: const price = 3'])
    expect(await no({ do: 'find', pattern: true }, '(')).toContain('This is no pattern')
    expect(await no({ do: 'find' })).toBe('Say which name or which text is looked for.')
    expect(await no({ do: 'list', path: 'none' })).toBe('There is no such file.')
  })

  test('what has changed since it was kept, and the same folder in another workbench', async () => {
    const one = await bench()
    await one.sh('mkdir -p a/empty; echo first > a/x; head -c 3000000 /dev/urandom > big; printf "" > nothing; chmod 750 a/x; ln -s a/x link; echo gone > old')
    const keep = async ({ done }: typeof one, more = {}) => {
      const said = await done({ do: 'changes', ...more })
      const { number, size } = said.head as { number: number; size: number }
      const { body } = await done({ do: 'changed_bytes', number, at: 0, most: size })
      expect(body.byteLength).toBe(size)
      const known = JSON.parse(text(said.body)) as { entries: Array<{ path: string; kind: string; size?: number; at?: number }>; gone: string[] }
      return { ...known, number, bytes: body }
    }
    const first = await keep(one)
    expect(first.entries.map(({ path, kind }) => `${kind} ${path}`).sort()).toEqual(['file a/x', 'file big', 'file nothing', 'file old', 'folder .home', 'folder a', 'folder a/empty', 'link link'].sort())
    // before somebody has it, it is still new
    expect((await keep(one)).entries).toHaveLength(8)
    const { number } = await keep(one)
    await one.done({ do: 'kept', number })
    expect((await keep(one)).entries).toHaveLength(0)
    await one.sh('echo secon > a/x; rm old; touch -d 2001-01-01 nothing')
    const second = await keep(one)
    expect([second.entries.map(({ path }) => path).sort(), second.gone]).toEqual([['a/x', 'nothing'], ['old']])
    expect(text(second.bytes)).toBe('secon\n')
    expect(await one.no({ do: 'changed_bytes', number: number, at: 0, most: 5 })).toContain('looked at again')
    // a second one gets it in the same state
    const all = await keep(one, { all: true })
    const other = await bench()
    const small = all.entries.filter(({ size = 0, kind }) => kind !== 'link' && size < 1_000_000)
    const list = Buffer.from(JSON.stringify(small))
    const parts = small.filter(({ kind }) => kind === 'file').map(({ at = 0, size = 0 }) => all.bytes.subarray(at, at + size))
    await other.done({ do: 'put_all', list: list.byteLength }, new Uint8Array(Buffer.concat([list, ...parts])))
    const big = all.entries.find(({ path }) => path === 'big')!
    for (let at = 0; at < 3_000_000; at += MB) await other.done({ do: 'put', path: 'big', first: at === 0, last: at + MB >= 3_000_000 }, all.bytes.subarray(big.at! + at, big.at! + Math.min(at + MB, 3_000_000)))
    const links = Buffer.from(JSON.stringify(all.entries.filter(({ kind }) => kind === 'link')))
    await other.done({ do: 'put_all', list: links.byteLength }, links)
    await other.done({ do: 'kept', asItIs: true })
    await other.done({ do: 'begin_in', folder: 'a' })
    const look = 'pwd | xargs basename; cd ..; find . -printf "%p %M %l\\n" | sort; sha256sum big a/x link; stat -c %Y nothing a/x'
    await one.sh('cd a')
    expect((await other.sh(look)).text).toBe((await one.sh(look)).text)
    expect((await keep(other)).entries).toHaveLength(0)
  })

  test('only an ordinary file of the folder is handed out', async () => {
    const { done, no, sh } = await bench()
    await sh('echo fine > a; ln -s a good; ln -s /etc/passwd bad; mkfifo pipe; ln -s /proc/self/environ self')
    expect(text((await done({ do: 'bytes_of', path: 'good' })).body)).toBe('fine\n')
    expect((await done({ do: 'bytes_of', path: 'a', at: 2, most: 2 }))).toMatchObject({ head: { size: 5 }, body: new Uint8Array(Buffer.from('ne')) })
    for (const path of ['bad', '/etc/passwd', '../run/task.json', 'self']) expect([path, await no({ do: 'bytes_of', path })]).toEqual([path, 'Only files in the folder of the workbench can be handed out.'])
    expect(await no({ do: 'bytes_of', path: 'pipe' })).toBe('This is no file.')
    expect(await no({ do: 'read', path: 'pipe' })).toBe('This is no file.')
    expect(await no({ do: 'bytes_of', path: 'none' })).toBe('There is no such file.')
  })

  test('it is found again, ends without an ask after its time, and says that it is gone', async () => {
    const { keeper, all, ask, done, sh } = await bench({ keepSeconds: 1.2 })
    await sh('echo there > a')
    expect(await keeper.open(callOf('one', { keepSeconds: 1.2 }))).toMatchObject({ kind: 'open', isNew: false })
    for (let round = 0; round < 4; round++) {
      await Bun.sleep(400)
      expect(text((await done({ do: 'read', path: 'a' })).body)).toBe('there\n')
    }
    await Bun.sleep(1_800)
    expect(all.count()).toBe(0)
    expect(await ask({ do: 'state' })).toEqual({ kind: 'gone', why: 'There is no such workbench any more.' })
    expect(await keeper.net('one', 0)).toEqual([])
    expect(await keeper.open(callOf('one'))).toMatchObject({ kind: 'open', isNew: true })
    // whoever waits hears that it has ended
    const waits = ask({ do: 'state' }).then(() => ask({ do: 'run', id: 'r', seconds: 60 }, 'sleep 60')).then(() => ask({ do: 'look', id: 'r', wait: 20_000, after: 5 }))
    await Bun.sleep(500)
    all.crash()
    expect(await waits).toMatchObject({ kind: 'gone' })
    await keeper.close('one')
    await keeper.close('never')
  }, 15_000)

  test('the service says what was reached, loaded and refused, and the box does not', async () => {
    const shop = 'made-up package'
    const fetch = async (url: string) => (url.endsWith('/shop') ? Response.json({ versions: { '1.0.0': { dist: { tarball: 'https://registry.example.com/shop/-/shop-1.0.0.tgz' } } } }) : url.endsWith('.tgz') ? new Response(shop) : new Response('', { status: 404 }))
    const { keeper, sh } = await bench({ sites: ['shop.example.com', '*.example.net'], packages: [{ kind: 'npm', address: 'https://registry.example.com', only: ['shop'], hosts: [] }] }, { fetch, sites: { resolve: async (host) => (host === 'shop.example.com' ? ['10.0.0.7'] : []) } })
    expect((await sh('curl -sS http://packages.box/npm/shop/-/shop-1.0.0.tgz')).text).toBe(shop)
    expect((await sh('curl -sS http://packages.box/npm/evil')).text).toContain('is not on the list of the packages')
    // the name leads inside, there is no such site, it is not on the list, and it is not encrypted
    for (const address of ['https://shop.example.com', 'https://a.example.net', 'https://example.org', 'http://a.example.net']) expect((await sh(`curl -sS ${address} 2>&1`)).text).toMatch(/403|error/)
    const net = await keeper.net('one', 0)
    expect(net.map(({ number, ...one }) => ('host' in one ? `${one.kind} ${one.host}:${one.port} ${one.why}` : 'name' in one ? `${one.kind} ${one.name}` : one.kind))).toEqual([
      'package shop', 'package_refused evil', 'refused shop.example.com:443 The name of this site leads into the network of the company.', 'refused a.example.net:443 There is no such site.',
      'refused example.org:443 This site is not on the list.', 'refused a.example.net:80 Only the port 443 can be reached.',
    ])
    expect((await keeper.net('one', 4)).map(({ number }) => number)).toEqual([5, 6])
    // the area takes the package away while the workbench is open
    await keeper.open(callOf('one', { packages: [] }))
    expect((await sh('curl -sS http://packages.box/npm/shop')).text).toContain('No packages of npm may be loaded here.')
  })

  test('a box that cannot be had, and one that nobody has', async () => {
    const all = ownBenches({ images: { node: 'node' } })
    open.push(all)
    expect(await all.keeper.open(callOf('a', { image: 'java' }))).toEqual({ kind: 'refused', code: 'bad_call', message: 'This server has no workbench "java". It has node.' })
    expect(await all.keeper.open(callOf('a', { image: 'node', limits: { memory: MB, disk: MB, processes: 5, processors: 9 } }))).toEqual({ kind: 'refused', code: 'too_large', message: 'A workbench has at most 8 processors on this server.' })
    expect(await all.keeper.ask('a', 'k', { do: 'state' })).toMatchObject({ kind: 'gone' })
    await expect(all.keeper.open(callOf('a', { image: 'node' }), AbortSignal.abort())).rejects.toThrow()
  })
})

describe.skipIf(!hasOwnBenches)('over the service', () => {
  const KEY = 'made-up-key-of-a-test-0123456789abcdef'
  const none = { state: { way: 'gvisor', limits: LIMITS_OF_BENCH }, hasTried: true, stop: async () => {} } as never
  const servers: Array<ReturnType<typeof serveBoxes>> = []
  afterEach(() => Promise.all(servers.splice(0).map((one) => one.stop())))
  const serviceOf = (all: OwnBenches | null) => {
    const errors: unknown[] = []
    const service = serveBoxes({ keeper: none, ...(all && { benches: { boxes: none, keeper: all.keeper } }), key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => errors.push(error) })
    servers.push(service)
    return { url: service.url, errors, benches: new RemoteBoxes({ address: service.url, key: KEY }).benches }
  }

  test('the Runtime asks as if it were beside it, and bytes stay as they are', async () => {
    const all = ownBenches()
    open.push(all)
    const { benches, errors } = serviceOf(all)
    expect(await benches.open(callOf('far'))).toMatchObject({ kind: 'open', isNew: true })
    expect(await benches.open(callOf('far'))).toMatchObject({ kind: 'open', isNew: false })
    // as much as fits in, and every byte there is
    const bytes = new Uint8Array(MB).map((_, at) => (at * 7) % 256)
    expect(await benches.ask('far', 'w', { do: 'write', path: 'data.bin' }, bytes)).toMatchObject({ kind: 'said', is: 'done' })
    expect(await benches.ask('far', 'w2', { do: 'write', path: 'more.bin' }, new Uint8Array(MB + 1))).toMatchObject({ kind: 'said', is: 'no', why: 'This is more than 1 MB at once. Write it in parts, or with a command.' })
    const back = await benches.ask('far', 'b', { do: 'bytes_of', path: 'data.bin' })
    expect(back.kind === 'said' && Buffer.compare(back.body, bytes) === 0).toBe(true)
    expect(await benches.ask('far', 'r', { do: 'read', path: 'none.txt' })).toMatchObject({ kind: 'said', is: 'no', why: 'There is no such file.' })
    expect(await benches.net('far', 0)).toEqual([])
    await benches.close('far')
    expect(await benches.ask('far', 's', { do: 'state' })).toMatchObject({ kind: 'gone' })
    expect(errors).toEqual([])
  }, 20_000)

  test('nobody comes in without the key, and what is no call is refused without a word of it', async () => {
    const all = ownBenches()
    open.push(all)
    const { url, errors } = serviceOf(all)
    const post = (path: string, body: string | Uint8Array, key = KEY) => fetch(`${url}${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: body as never })
    for (const path of ['', '/ask', '/net', '/close']) {
      expect((await post(`/v1/benches${path}`, '{}', 'another')).status).toBe(401)
      const wrong = await post(`/v1/benches${path}`, '{"secret-word":1}')
      expect([wrong.status, await wrong.text()]).toEqual([400, '{"error":"This is no call for a workbench."}'])
    }
    expect((await post('/v1/benches/other', '{}')).status).toBe(404)
    expect((await post('/v1/benches/ask', new Uint8Array(9 * MB))).status).toBe(400)
    expect(errors).toEqual([])
    expect(all.count()).toBe(0)
  })

  test('a service without workbenches, an older one, and one that is not there have a sentence', async () => {
    const { benches } = serviceOf(null)
    expect(await benches.open(callOf('x'))).toEqual({ kind: 'refused', code: 'no_box', message: 'The service of the sealed boxes keeps no workbenches here.' })
    expect(await benches.ask('x', 'k', { do: 'state' })).toMatchObject({ kind: 'gone' })
    const older = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ error: 'There is nothing here.' }, { status: 404 }) })
    const at = (address: string) => new RemoteBoxes({ address, key: KEY }).benches
    expect(await at(`http://127.0.0.1:${older.port}`).open(callOf('x'))).toMatchObject({ kind: 'refused', message: expect.stringContaining('earlier version') })
    expect(await at(`http://127.0.0.1:${older.port}`).ask('x', 'k', { do: 'state' })).toMatchObject({ kind: 'away' })
    await older.stop(true)
    expect(await at(`http://127.0.0.1:${older.port}`).open(callOf('x'))).toMatchObject({ kind: 'refused', message: 'The service of the sealed boxes does not answer.' })
    expect(await at(`http://127.0.0.1:${older.port}`).net('x', 0)).toEqual([])
    const lies = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ kind: 'open', yes: 1 }) })
    expect(await at(`http://127.0.0.1:${lies.port}`).open(callOf('x'))).toMatchObject({ kind: 'refused', message: expect.stringContaining('no answer that makes sense') })
    expect(await at(`http://127.0.0.1:${lies.port}`).ask('x', 'k', { do: 'state' })).toMatchObject({ kind: 'away', why: expect.stringContaining('no answer that makes sense') })
    await lies.stop(true)
  })
})
