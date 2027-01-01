/** The saved keys in the keyring of a Linux desktop, with the real program and a real keyring (`gnome-keyring-daemon`). */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canHaveKeyring, Session } from '../support/keyring'
import { KEY } from '../support/terminal'
import { endWorlds, World } from './world'

setDefaultTimeout(120_000)
afterEach(endWorlds)

const file = (world: World): Buffer => readFileSync(join(world.configDir, 'credentials.enc'))
const isProtected = (world: World): boolean => (file(world).readUInt32LE(8) & 1) === 1
const keysOf = (json: string) => (JSON.parse(json) as { id: string; state: string; what: string; todo?: string }[]).find((one) => one.id === 'keys')!

describe.skipIf(!canHaveKeyring)('the saved keys', () => {
  let session: Session
  beforeAll(async () => { session = await Session.start() })
  afterAll(async () => { await session.stop() })
  const desktop = (more: Record<string, string> = {}) => ({ ...session.env, NEXGILE_CREDENTIAL_STORE: '', ...more })

  it('move into the keyring of the desktop, stay there when it is locked, and are read again when it is open', async () => {
    const world = await World.make({ finalReply: 'Read with the saved key.' })
    await world.engineGone()
    expect(isProtected(world)).toBe(false)

    // On a desktop they go into its keyring, and nothing has to be entered again
    const first = await world.run(['doctor', '--json'], { env: desktop() })
    expect(keysOf(first.out)).toMatchObject({ state: 'good', what: expect.stringContaining('the keyring of the desktop') })
    expect(first.code).toBe(0)
    expect(isProtected(world)).toBe(true)
    expect(file(world).includes(Buffer.from('a-key-of-nothing'))).toBe(false)

    // Over SSH the desktop has no name, and its keyring is there all the same
    await world.engineGone()
    const ssh = await world.run(['-p', 'Hello'], { env: { NEXGILE_CREDENTIAL_STORE: '', DBUS_SESSION_BUS_ADDRESS: session.address } })
    expect({ code: ssh.code, out: ssh.out.trim() }).toEqual({ code: 0, out: 'Read with the saved key.' })

    // Nobody has opened the keyring, and nobody can: the keys stay, and each program says what is wrong
    await world.engineGone()
    await session.endKeyring()
    await session.startKeyring(false)
    const before = file(world)
    const locked = await world.run(['doctor', '--json'], { env: desktop() })
    expect(keysOf(locked.out)).toMatchObject({ state: 'bad', what: expect.stringContaining('locked') })
    expect(locked.code).toBe(1)
    const refused = await world.run(['-p', 'Hello'], { env: desktop() })
    expect(refused.code).not.toBe(0)
    expect(refused.err).toContain('The saved keys are locked')
    const login = await world.run(['login', '--url', world.model.baseUrl, '--model', 'made-up'], { env: desktop(), input: 'another\n' })
    expect(login.code).toBe(1)
    expect(login.err).toContain('keychain')
    const terminal = world.terminal([], { env: desktop() })
    await terminal.see('The saved keys are locked', 45_000)
    terminal.send(KEY.ctrl('d'))
    expect(await terminal.exited).toBe(0)
    expect(file(world).equals(before)).toBe(true)
    expect(readdirSync(world.configDir).filter((name) => name.startsWith('credentials.enc.'))).toEqual([])

    // Open again: all is as it was
    await world.engineGone()
    await session.endKeyring()
    await session.startKeyring(true)
    const again = await world.run(['-p', 'Hello'], { env: desktop() })
    expect({ code: again.code, out: again.out.trim() }).toEqual({ code: 0, out: 'Read with the saved key.' })
  })

  it('stay in a file that only the person can read when they want that', async () => {
    const world = await World.make()
    await world.engineGone()
    const done = await world.run(['doctor', '--json'], { env: desktop({ NEXGILE_CREDENTIAL_STORE: 'file' }) })
    expect(keysOf(done.out)).toMatchObject({ state: 'good', what: expect.stringContaining('a file that only you can read') })
    expect(isProtected(world)).toBe(false)
  })
})
