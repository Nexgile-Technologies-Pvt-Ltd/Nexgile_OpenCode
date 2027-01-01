/** MCH-11: the Screen panel on a company's Windows or Mac (`../own/`), with a made-up screen; on the two systems themselves also the real program that sees and uses it. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserPanelFrame, ScreenState } from '@nexgile/shared/protocol'
import sharp from 'sharp'
import { ScreenComputerUseHost } from '../computer-use-host.ts'
import { MODIFIER_SYMBOL, symbolOfCharacter, symbolOfNamedKey } from '../keys.ts'
import { startHands, windowsSource, type Hands } from '../own/hands.ts'
import { keyOf } from '../own/keys.ts'
import { smaller } from '../own/smaller.ts'
import { WorkspaceScreen } from '../screen.ts'

const folder = mkdtempSync(join(tmpdir(), 'own-screen-'))
const asked = () => (existsSync(join(folder, 'asked')) ? readFileSync(join(folder, 'asked'), 'utf8').trim().split('\n') : [])
const SAYS = { why: '', width: 64, height: 40, blue: 10, windows: [{ id: '5', app: 'Shop', title: 'Orders', pid: 99, bounds: { x: 4, y: 4, width: 30, height: 20 }, focused: true }], clipboard: 'Grüße' }
const says = (more: Partial<typeof SAYS> = {}) => writeFileSync(join(folder, 'says.json'), JSON.stringify({ ...SAYS, ...more }))
const ANNA = { clientId: 'c1', sub: 'anna', name: 'Anna', role: 'editor' } as never
const screens: WorkspaceScreen[] = []
function screenOn(system: 'windows' | 'macos' = 'windows') {
  const screen = new WorkspaceScreen({
    launch: () => { throw new Error('nothing is launched') }, memoryMb: null, timeScale: 0.02,
    own: { system, folder, start: () => startHands(system, folder, [process.execPath, join(import.meta.dir, 'fixtures/own-screen.ts'), folder]) },
  })
  screens.push(screen)
  return screen
}
async function until<T>(what: string, ask: () => T | null | undefined | false): Promise<T> {
  for (const end = performance.now() + 15_000; performance.now() < end; await Bun.sleep(5)) {
    const now = ask()
    if (now) return now
  }
  throw new Error(`waited in vain for: ${what}`)
}

beforeEach(() => {
  rmSync(join(folder, 'asked'), { force: true })
  says()
})
afterAll(async () => {
  await Promise.all(screens.map((screen) => screen.shutdown()))
  rmSync(folder, { recursive: true, force: true })
})

describe('the screen of a computer of the organisation', () => {
  test('is not there while nobody is signed in, says what to do, and comes by itself', async () => {
    says({ why: 'nobody' })
    const screen = screenOn()
    const states: ScreenState[] = []
    screen.onState((state) => states.push(state))
    await screen.setOn(true)
    expect(screen.state()).toMatchObject({ status: 'not-here', of: 'windows', reason: expect.stringContaining('nobody was signed in') })
    expect(screen.unavailable()).toContain('stop the workspace and start it again')
    await expect(screen.start(ANNA)).rejects.toThrow('nobody was signed in')
    await expect(screen.forAgent('chat', () => true)).rejects.toThrow('nobody was signed in')
    for (const [why, words] of [['locked', 'is locked'], ['away', 'Another person'], ['consent-screen', 'Screen & System Audio Recording'], ['consent-control', 'Accessibility']] as const) {
      says({ why })
      await until(why, () => screen.state().reason?.includes(words))
    }
    says()
    await until('it is there', () => screen.state().status === 'ready')
    expect(states.at(-1)).toEqual({ status: 'ready', of: 'windows', size: { width: 64, height: 40 }, programs: [] })
  })

  test('shows what is on it, in its own size, and only what changed', async () => {
    const screen = screenOn()
    await screen.setOn(true)
    await screen.start(ANNA)
    const frames: BrowserPanelFrame[] = []
    screen.onFrame((clientId, frame) => {
      frames.push(frame)
      screen.frameAck(frame.seq, { clientId } as never)
    })
    await screen.watch(undefined, ANNA)
    const first = await until('the first picture', () => frames[0])
    const pixel = async (frame: BrowserPanelFrame) => [...(await sharp(Buffer.from(frame.data, 'base64')).raw().toBuffer()).subarray(0, 3)]
    const near = (now: number[], then: number[]) => now.every((value, i) => Math.abs(value - then[i]!) <= 6)
    expect(near(await pixel(first), [30, 20, 10])).toBe(true)
    await until('the program with a window', () => screen.state().programs[0] === 'Shop')
    await Bun.sleep(300)
    expect(frames.length).toBe(1)
    says({ blue: 200 })
    const next = await until('the changed picture', () => frames[1])
    expect(near(await pixel(next), [30, 20, 200])).toBe(true)
    says({ blue: 200, width: 80, height: 50 })
    await until('the new size', () => screen.state().size.width === 80)
    await expect(screen.setSize({ width: 1280, height: 800 }, ANNA)).rejects.toThrow('has its own size')
  })

  test('a person moves, clicks, turns, writes and uses shortcuts; everything goes up when they give it back', async () => {
    const screen = screenOn()
    await screen.setOn(true)
    await screen.start(ANNA)
    screen.takeover('take-over', ANNA)
    rmSync(join(folder, 'asked'), { force: true })
    const text = (words: string) => `text ${Buffer.from(words).toString('base64')}`
    expect(await screen.input([
      { kind: 'mouse', action: 'down', x: 10, y: 12, button: 'left' }, { kind: 'mouse', action: 'move', x: 20, y: 12 }, { kind: 'mouse', action: 'up', x: 20, y: 12, button: 'left' },
      { kind: 'wheel', x: 20, y: 12, deltaX: 0, deltaY: 100 },
      { kind: 'text', text: 'Zürich\n5' },
      { kind: 'key', action: 'down', key: 'é', code: 'KeyE' }, { kind: 'key', action: 'up', key: 'é', code: 'KeyE' },
      { kind: 'key', action: 'down', key: 'Control', code: 'ControlLeft', modifiers: 2 }, { kind: 'key', action: 'down', key: 'c', code: 'KeyC', modifiers: 2 },
    ], ANNA)).toEqual({ accepted: true, applied: 9 })
    expect(asked()).toEqual(['move 10 12', 'button left down', 'move 20 12', 'move 20 12', 'button left up', 'move 20 12', 'wheel 0 120', text('Zürich\n'), text('5'), text('é'), 'key 17 down', 'key 67 down'])
    expect(await screen.copy(ANNA)).toBe('Grüße')
    rmSync(join(folder, 'asked'))
    screen.takeover('give-back', ANNA)
    await until('the keys go up', () => asked().length >= 2)
    expect(asked()).toEqual(['key 67 up', 'key 17 up'])
  })

  test('an agent sees it as it is now, types and presses keys; what it cannot do comes back as an error', async () => {
    const screen = screenOn('macos')
    await screen.setOn(true)
    const host = new ScreenComputerUseHost(screen)
    await host.claim('chat', () => true)
    says({ blue: 77 })
    const picture = await host.captureScreen()
    expect([picture.width, picture.height]).toEqual([64, 40])
    expect([...(await sharp(picture.png).raw().toBuffer()).subarray(0, 3)]).toEqual([30, 20, 77])
    expect((await host.listWindows()).map(({ id, app, focused }) => [id, app, focused])).toEqual([['5', 'Shop', true]])
    rmSync(join(folder, 'asked'), { force: true })
    await host.click(5, 6, { count: 2 })
    await host.pressKey('cmd+shift+t')
    expect(await host.typeText('Hello', { windowId: '5' })).toEqual({ typed: 5 })
    expect(asked().filter((line) => !line.startsWith('pointer'))).toEqual([
      'move 5 6', 'button left down', 'button left up', 'button left down', 'button left up', 'key 55 down', 'key 56 down', 'key 17 down', 'key 17 up', 'key 55 up', 'key 56 up', `text ${Buffer.from('Hello').toString('base64')}`,
    ])
    await expect(host.typeText('refused')).rejects.toThrow('somebody else has the keyboard')
    expect(await host.pointerPosition()).toEqual({ x: 7, y: 8 })
  })

  test('its program ends by itself: the panel says so, and it starts again', async () => {
    const screen = screenOn()
    await screen.setOn(true)
    await screen.start(ANNA)
    await screen.current!.driver.activate(13).catch(() => {})
    await until('it is over', () => screen.state().ended === 'failed')
    await screen.start(ANNA)
    expect(screen.state().status).toBe('running')
    await screen.stop(ANNA)
    expect(screen.state()).toMatchObject({ status: 'ready', ended: 'stopped' })
  })
})

test('the numbers of the keys on both systems', () => {
  const both = (symbol: number) => [keyOf('windows', symbol), keyOf('macos', symbol)].map((found) => found && [found.key, found.shift])
  expect(both(symbolOfCharacter('a'))).toEqual([[0x41, false], [0, false]])
  expect(both(symbolOfCharacter('Z'))).toEqual([[0x5a, true], [6, true]])
  expect(both(symbolOfCharacter('!'))).toEqual([[0x31, true], [18, true]])
  expect(both(symbolOfCharacter('/'))).toEqual([[0xbf, false], [44, false]])
  expect(both(symbolOfNamedKey('Page_Down')!)).toEqual([[0x22, false], [121, false]])
  expect(both(symbolOfNamedKey('F12')!)).toEqual([[0x7b, false], [111, false]])
  expect(both(MODIFIER_SYMBOL.meta)).toEqual([[0x5b, false], [55, false]])
  // no key of a US keyboard, and a key that a Mac does not have
  expect(both(symbolOfCharacter('ü'))).toEqual([null, null])
  expect(both(symbolOfNamedKey('PrintScreen')!)).toEqual([[0x2c, false], null])
})

test('a screen with two pixels for each point, and one with a rest at the end of its rows', () => {
  const grey = (values: number[]) => Uint8Array.from(values.flatMap((value) => [value, value, value, 255]))
  expect([...smaller(grey([10, 20, 30, 40, 50, 60, 70, 80]), { across: 4, down: 2, row: 16 }, 2, 1)]).toEqual([35, 35, 35, 255, 55, 55, 55, 255])
  expect([...smaller(Uint8Array.from([...grey([1, 2]), 9, 9, ...grey([3, 4]), 9, 9]), { across: 2, down: 2, row: 10 }, 2, 2)]).toEqual([...grey([1, 2, 3, 4])])
})

test('the program for Windows is one text', () => {
  const source = windowsSource()
  expect(source.match(/public static partial class NexgileComputerUse/g)?.length).toBe(2)
  expect(source).not.toContain('public static class NexgileComputerUse')
})

describe.skipIf(process.platform === 'linux')('the real program of this system', () => {
  const system = process.platform === 'win32' ? 'windows' : 'macos'
  let hands: Hands
  test('sees the screen, or says why not', async () => {
    hands = await startHands(system, folder)
    const { why, width, height } = await hands.ask('why')
    console.log(`[own screen] ${JSON.stringify({ why, width, height })}`)
    expect([width! > 0, height! > 0]).toEqual([true, true])
    expect(['', 'nobody', 'locked', 'away', 'consent-screen', 'consent-control']).toContain(why!)
    if (why !== '') return
    const picture = await hands.ask('picture', 'all')
    expect(picture.bytes?.length).toBe(picture.width! * picture.height! * 4)
    expect(new Set(picture.bytes!).size).toBeGreaterThan(3)
    if (process.env.NEXGILE_TEST_PICTURES) await sharp(picture.bytes!, { raw: { width: picture.width!, height: picture.height!, channels: 4 } }).removeAlpha().recomb([[0, 0, 1], [0, 1, 0], [1, 0, 0]]).jpeg().toFile(join(process.env.NEXGILE_TEST_PICTURES, 'screen.jpg'))
    console.log(`[own screen] ${JSON.stringify((await hands.ask('windows')).windows?.slice(0, 5))}`)
    await hands.ask('move', 40, 50)
    expect((await hands.ask('pointer')).pointer).toEqual({ x: 40, y: 50 })
  }, 90_000)
  test('a request that it does not know is an error, and the next one is answered', async () => {
    await expect(hands.ask('fly')).rejects.toThrow('unknown')
    expect((await hands.ask('why')).width).toBeGreaterThan(0)
    hands.end()
    await hands.ended
  }, 30_000)
})
