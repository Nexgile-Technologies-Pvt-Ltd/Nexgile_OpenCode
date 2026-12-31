/** The sign-in to a made-up Nexgile Cloud with a code, and the sign-out, with the real program and its engine. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startMadeUpCloud, USER_CODE, type MadeUpCloud } from '../support/cloud'
import { KEY } from '../support/terminal'
import { endWorlds, World } from './world'

setDefaultTimeout(120_000)
let cloud: MadeUpCloud | null = null
afterEach(async () => { await endWorlds(); await cloud?.close(); cloud = null })

const cloudLine = async (world: World): Promise<string> => {
  const found = JSON.parse((await world.run(['doctor', '--json'])).out) as Array<{ id: string; what: string }>
  return found.find((one) => one.id === 'cloud')?.what ?? ''
}

describe('Nexgile Cloud', () => {
  it('signs in with a code, keeps the account for the next start, and signs out again', async () => {
    const at = cloud = startMadeUpCloud()
    const world = await World.make({ hasModel: false })
    const file = join(world.configDir, 'cloud-account.json')
    const child = world.start(['login', 'cloud', at.url])
    // The code stands there before anybody answered it
    let said = ''
    const reader = child.stderr.getReader()
    while (!said.includes('Ctrl+C')) said += new TextDecoder().decode((await reader.read()).value)
    expect(said).toContain(`Open ${at.url}/oauth/device on any computer or phone`)
    expect(said).toContain(USER_CODE)
    expect(existsSync(file)).toBe(false)
    expect(at.begun).toEqual([{ agent: expect.stringMatching(/^nexgile\/\S+ \((Linux|macOS|Windows)\)$/), scope: expect.stringContaining('workspaces:connect') }])
    at.answer = 'allowed'
    while (!said.includes('Signed in')) said += new TextDecoder().decode((await reader.read()).value)
    expect(said).toContain('as Eddie Editor (editor@acme.test)')
    expect(await child.exited).toBe(0)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ address: at.url })

    // Another engine reads the same account
    await world.engineGone()
    expect(await cloudLine(world)).toContain('as Eddie Editor (editor@acme.test)')
    const again = await world.run(['login', 'cloud'])
    expect([again.code, again.err]).toEqual([0, expect.stringContaining('You are signed in already')])
    expect(at.begun).toHaveLength(1)

    const out = await world.run(['logout'])
    expect([out.code, out.err]).toEqual([0, expect.stringContaining('Signed out of')])
    expect(at.revoked).toEqual(['ngrt_made-up'])
    expect(existsSync(file)).toBe(false)
    expect((await world.run(['logout'])).err).toContain('Nobody is signed in')
  })

  it('refused, stopped, not offered, no address: words, a number, and nothing is kept', async () => {
    const at = cloud = startMadeUpCloud()
    const world = await World.make({ hasModel: false })
    const refused = world.terminal(['login', 'cloud', at.url])
    await refused.see(USER_CODE, 60_000)
    at.answer = 'refused'
    await refused.see('refused in the browser')
    expect(await refused.exited).toBe(1)

    const stopped = world.terminal(['login', 'cloud', at.url])
    await stopped.see(USER_CODE, 60_000)
    stopped.send(KEY.ctrl('c'))
    await stopped.see('was stopped')
    expect(await stopped.exited).toBe(130)

    at.isOffered = false
    const off = await world.run(['login', 'cloud', at.url])
    expect([off.code, off.err]).toEqual([1, expect.stringContaining('does not offer the sign-in from a terminal')])
    const none = await world.run(['login', 'cloud', 'ftp://shop.test'])
    expect(none.code).toBe(2)
    expect(existsSync(join(world.configDir, 'cloud-account.json'))).toBe(false)
    expect(await cloudLine(world)).toContain('nobody is signed in')
  })

  it('logout with a name takes the key of a provider away', async () => {
    const world = await World.make()
    const unknown = await world.run(['logout', 'nobody'])
    expect([unknown.code, unknown.err]).toEqual([2, expect.stringContaining('There are: own-address')])
    const done = await world.run(['logout', 'own-address'])
    expect([done.code, done.err]).toEqual([0, expect.stringContaining('is gone')])
    expect((await world.run(['-p', 'Hello'])).code).toBe(5)
  })
})
