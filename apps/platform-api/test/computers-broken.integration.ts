/**
 * What breaks between a chat in the cloud and its person's own computer (CLI-7), on PostgreSQL with two copies of platform-api: the cable, a copy that stops, a computer
 * that sleeps, the same call twice, whoever asked goes away, and the app of the computer killed at thirty places, as a program of its own (`fixtures/computer-program.ts`).
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ComputerDo } from '@nexgile/platform-client/computer-line'
import { type Ask, runs, sha, until, useComputers, writes } from './helpers/computers-world.ts'

setDefaultTimeout(30_000)

const { org, network, copies, copy, home, asks } = useComputers()

describe('what breaks', () => {
  test('the computer sleeps, or its app ends: the chat hears it at once; it comes back by itself', async () => {
    const at = await home()
    await at.share()
    at.local.sleeps()
    const began = performance.now()
    expect(await asks(at, 'own', () => copies[1]!)({ do: 'folders' })).toMatchObject({ no: 'platform: away' })
    expect(performance.now() - began).toBeLessThan(1_000)
    at.local.wakes()
    await at.there()
    expect((await asks(at)({ do: 'folders' })).said).toBeTruthy()

    const { id } = at
    await at.local.close()
    expect(await asks(at)({ do: 'folders' }, { computer: id })).toMatchObject({ no: 'platform: away' })
    // the app starts again and what was shared goes on
    at.local = at.app()
    await at.local.start()
    await at.there()
    expect(at.id).toBe(id)
    expect((await asks(at)({ do: 'read', path: 'budget.csv' })).text).toContain('1200')
  })

  test('the cable is out: no answer is taken for one, and the line is there again', async () => {
    const at = await home()
    await at.share()
    network.cut()
    const began = performance.now()
    const came = await asks(at)({ do: 'folders' })
    const took = performance.now() - began
    network.mend()
    expect(came.no).toBeOneOf(['platform: away', 'platform: lost'])
    expect(took).toBeLessThan(3_000)
    await until(() => at.state.share?.line === 'waits' || copies.some(({ computers }) => computers.hub.lines.length > 0))
    await until(async () => (await asks(at)({ do: 'folders' })).said !== null)
  })

  test('the copy that holds the line stops while a command runs: the computer goes to the other one, and the same call gets its answer', async () => {
    await copy()
    const at = await home()
    await at.share()
    let done = (_: { exitCode: number; output: string }) => {}
    at.commands.run = () => new Promise((resolve) => { done = resolve })
    const id = randomUUID()
    const holder = copies.find(({ computers }) => computers.hub.lines.some(({ computerId }) => computerId === at.id))!
    const other = () => copies.find((one) => one !== holder)!
    const first = asks(at, 'own', other)(runs('long'), { id })
    await until(() => at.commands.ran.length === 1)
    holder.stop()
    expect((await first).no).toBe('platform: lost')
    await until(() => copies.some(({ computers }) => computers.hub.lines.some(({ computerId }) => computerId === at.id)))
    const second = asks(at, 'own', other)(runs('long'), { id })
    await Bun.sleep(100)
    done({ exitCode: 0, output: 'once' })
    expect((await second).said).toMatchObject({ did: 'run', output: 'once' })
    expect((await asks(at, 'own', other)(runs('long'), { id })).said).toMatchObject({ did: 'run', output: 'once' })
    expect(at.commands.ran).toEqual(['long'])
    // the same number for something else is refused
    expect(await asks(at, 'own', other)(runs('other'), { id })).toMatchObject({ no: 'failed' })
  })

  test('whoever asked went away: a command ends', async () => {
    const at = await home()
    await at.share()
    let ended = false
    at.commands.run = (_command, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { ended = true; reject(signal.reason as Error) }))
    const gone = new AbortController()
    const asked = asks(at)(runs('long'), { signal: gone.signal }).catch(() => null)
    await until(() => at.commands.ran.length === 1)
    gone.abort()
    await asked
    await until(() => ended, 2_000)
  })

  test('eight at the same moment, and the ninth is told', async () => {
    const at = await home()
    await at.share()
    at.commands.run = async (command) => { await Bun.sleep(400); return { exitCode: 0, output: command } }
    at.says = 'yes'
    const came = await Promise.all(Array.from({ length: 10 }, (_, n) => asks(at)(n < 5 ? { do: 'read', path: 'budget.csv' } : { do: 'list', path: '.' })))
    expect(came.filter(({ said }) => said).length).toBeGreaterThanOrEqual(8)
    expect(came.every(({ said, no }) => said || no === 'platform: too_many')).toBe(true)
  })

  test('two computers of one person', async () => {
    const [one, two] = [await home(), await home()]
    await one.share()
    await two.share()
    writeFileSync(join(two.folder, 'only-here.txt'), 'two')
    expect((await asks(two)({ do: 'read', path: 'only-here.txt' })).text).toBe('two')
    expect((await asks(one)({ do: 'read', path: 'only-here.txt' })).no).toBe('not_there')
    await one.local.stop()
    expect((await asks(two)({ do: 'folders' })).said).toBeTruthy()
  })

  test('the app killed at thirty places: each change is there once and whole, each command ran at most once', async () => {
    const at = await home()
    const env = { ...process.env, COMPUTER_TOKEN: await at.token() }
    const start = async () => {
      const program = Bun.spawn(['bun', join(import.meta.dir, 'fixtures/computer-program.ts'), network.url, join(at.dir, '.app'), at.folder, org.A], { env, stdout: 'pipe', stderr: 'inherit' })
      let said = ''
      void (async () => { for await (const part of program.stdout) said += new TextDecoder().decode(part) })()
      await until(() => /open (\S+)/.test(said) || said.includes('"ok":false'), 15_000)
      const id = /open (\S+)/.exec(said)?.[1]
      if (!id) throw new Error(said)
      return { program, id }
    }
    let { program, id } = await start()
    const ask = asks(at)
    let version: string | null = null
    let content = ''
    let [unknown, again] = [0, 0]
    for (let turn = 0; turn < 30; turn++) {
      const [write, command] = [randomUUID(), randomUUID()]
      const next = `${turn} `.repeat(20_000 + turn * 3_000)
      const tried = async (what: ComputerDo, more: Parameters<Ask>[1]) => {
        for (;;) {
          const came = await ask(what, { ...more, computer: id }).catch(() => null)
          // a runner may ask 600 times a minute, and no more
          if (came) expect(came.status).toBe(200)
          if (came && !['platform: away', 'platform: lost', 'stopped'].includes(came.no ?? '')) return came
          again++
          await Bun.sleep(150)
        }
      }
      const both = Promise.all([tried(writes('report.txt', version), { id: write, content: next }), tried(runs(`printf x >> ran-${turn}`), { id: command })])
      await Bun.sleep(turn * 3)
      program.kill('SIGKILL')
      await program.exited
      // whatever the moment was, the file is the old one or the new one
      const now = existsSync(join(at.folder, 'report.txt')) ? at.file('report.txt') : ''
      expect(now === content || now === next).toBe(true)
      ;({ program, id } = await start())
      const [wrote, ran] = await both
      expect(wrote.no).toBeNull()
      expect(at.file('report.txt')).toBe(next)
      const times = existsSync(join(at.folder, `ran-${turn}`)) ? at.file(`ran-${turn}`).length : 0
      if (ran.said) expect(times).toBe(1)
      else {
        expect(ran.no).toBe('unknown')
        expect(times).toBeLessThanOrEqual(1)
        unknown++
      }
      version = sha(next)
      content = next
    }
    program.kill()
    await program.exited
    expect(readdirSync(at.folder).filter((name) => name.endsWith('.tmp'))).toEqual([])
    console.log(`thirty kills: ${again} calls asked again, ${unknown} commands of which nobody knows`)
  }, 110_000)
})
