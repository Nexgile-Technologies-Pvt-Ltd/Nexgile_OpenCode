/** Folders of this computer for the cloud (CLI-7) on a disk that takes nothing any more. With a real platform: `apps/platform-api/test/computers.integration.ts`. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalFolders } from '../bridge'

const ADDRESS = 'https://nexgile.test'
const NO_LINE = 'no line here'
const over: Array<() => unknown> = []
afterEach(async () => { for (const one of over.splice(0).reverse()) await one() })

function computer(places: (home: string) => string[] = () => []) {
  const at = mkdtempSync(join(tmpdir(), 'bridge-'))
  over.push(() => rmSync(at, { recursive: true, force: true }))
  const [dir, picked, file] = [join(at, 'app'), join(at, 'Shop'), join(at, 'app', 'state.json')]
  mkdirSync(picked)
  const [asked, warnings]: [string[], string[]] = [[], []]
  let secret: string | null = null
  const platform = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET'
    asked.push(method)
    if (method === 'DELETE') return Response.json({ stopped: true })
    const until = new Date(Date.now() + 3_600_000).toISOString()
    const one = { id: crypto.randomUUID(), name: 'Computer', system: 'linux', isThere: false, mayWrite: false, mayRun: false, until, sharedAt: new Date().toISOString(), usedAt: null }
    return Response.json({ computer: one, secret: 's'.repeat(43) })
  }
  const app = () => {
    const local = new LocalFolders({
      dir, home: at, clientName: 'test', places: () => places(at), isManagedOff: () => false, ruleOf: () => null, changed: () => {},
      account: { address: () => ADDRESS, token: async () => 'token', organisations: async () => [] },
      secret: { get: async () => secret, set: async (value) => { secret = value }, delete: async () => { secret = null } },
      log: { info: () => {}, warn: (message) => { if (!message.endsWith(NO_LINE)) warnings.push(message) } },
      fetch: platform as typeof fetch, openSocket: () => { throw new Error(NO_LINE) },
    })
    over.push(() => local.close())
    return local
  }
  return {
    app, at, picked, asked, warnings, secret: () => secret,
    share: (local: LocalFolders) => local.share({ organisation: { id: crypto.randomUUID(), name: 'Acme' }, folders: [{ path: picked, write: false }], mayRun: false, asksBeforeWrite: false, hours: 1 }),
    /** A folder in its place: the file cannot be written, whoever runs the test. */
    full: () => { renameSync(file, `${file}.kept`); mkdirSync(file) },
    free: () => { rmSync(file, { recursive: true }); renameSync(`${file}.kept`, file) },
  }
}

it('takes no folder that keys are in, also when only a link in the home folder leads there', async () => {
  const { app, at, picked } = computer((home) => [join(home, '.ssh')])
  const local = app()
  expect(await local.look(picked)).toMatchObject({ real: expect.any(String) })
  mkdirSync(join(picked, 'dotfiles', 'ssh'), { recursive: true })
  symlinkSync(join(picked, 'dotfiles', 'ssh'), join(at, '.ssh'), 'junction')
  for (const path of [picked, join(picked, 'dotfiles'), join(picked, 'dotfiles', 'ssh')]) expect(await local.look(path)).toEqual({ why: 'private' })
})

it('a share that is stopped in the moment before the app ends does not go on at the next start', async () => {
  const { app, secret, share } = computer()
  for (let i = 0; i < 20; i++) {
    const local = app()
    expect(await share(local)).toEqual({ ok: true })
    // Stop in the bar of the system, and Quit right after it: nobody waits for the first one
    void local.stop()
    await local.close()
    expect(secret()).toBeNull()
    const again = app()
    await again.start()
    expect(again.state()).toMatchObject({ share: null, ended: null })
    await again.close()
  }
})

describe('a disk that takes nothing any more', () => {
  it('ends a share all the same: the platform hears of it, and the next start does not go on with it', async () => {
    const { app, asked, warnings, secret, share, full, free } = computer()
    const local = app()
    expect(await share(local)).toEqual({ ok: true })
    expect(local.state().share).not.toBeNull()
    full()
    await local.stop()
    expect(local.state().share).toBeNull()
    expect(secret()).toBeNull()
    await until(() => asked.includes('DELETE'))
    expect(warnings[0]).toStartWith('[local-folders] What is shared could not be kept')
    await local.close()

    // the file still holds the share of before
    free()
    const again = app()
    await again.start()
    expect(again.state().share).toBeNull()
    expect(again.state().ended?.why).toBe('signed_out')
  })

  it('shares nothing that the next start would not know', async () => {
    const { app, secret, share, full } = computer()
    const local = app()
    await share(local)
    await local.stop()
    full()
    expect(await share(local)).toEqual({ ok: false, why: 'failed' })
    expect(local.state().share).toBeNull()
    expect(secret()).toBeNull()
  })

  it('is no mistake that nobody caught when the platform was told of the end', async () => {
    const { app, asked, warnings, share, full } = computer()
    const local = app()
    await share(local)
    // the end is kept, and the disk is full before the platform has answered
    await local.stop()
    full()
    await until(() => asked.includes('DELETE') && warnings.length > 0)
    expect(warnings).toEqual([expect.stringContaining('What is shared could not be kept')])
  })
})

async function until(isSo: () => boolean): Promise<void> {
  const end = Date.now() + 5_000
  while (!isSo()) {
    if (Date.now() > end) throw new Error('It did not come.')
    await Bun.sleep(5)
  }
}
