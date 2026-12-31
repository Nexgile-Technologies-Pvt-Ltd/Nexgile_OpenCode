/**
 * The agent's `computer_use` on the workspace's screen (MCH-7) with a real X server, window manager and programs, through
 * the shared controller: what it sees, what its mouse and keys do, who waits for whom, and the film. Skipped where the
 * programs are not installed (the image has them, and `apps/web/e2e/screen-panel.e2e.ts` runs an agent in it).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { ChromiumHost, openFilmPage, SILENT_LOG } from '@nexgile/browser-host'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import { ComputerUseController, DEFAULT_COMPUTER_USE_SETTINGS, type ComputerUsePermissionAnswer } from '@nexgile/shared/computer-use'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import sharp from 'sharp'
import { offerComputerUse, ScreenComputerUseHost } from '../computer-use-host.ts'
import { ScreenDriver } from '../driver.ts'
import { WorkspaceScreen } from '../screen.ts'
import { XConnection } from '../x11.ts'

const HAS_PROGRAMS = ['Xvfb', 'perl', 'blackbox', 'xterm'].every(name => Bun.which(name))
const plain: CommandLauncher = request => Promise.resolve({ file: request.command, args: request.args, env: request.env as Record<string, string> } as Awaited<ReturnType<CommandLauncher>>)
const eddie: BrowserPanelCaller = { clientId: 'client-eddie', sub: 'eddie', name: 'Eddie', role: 'editor' }

let display = 950 + Math.floor(Math.random() * 200)
const made: Array<{ screen: WorkspaceScreen; folder: string; programs: ChildProcess[] }> = []
const chromium = new ChromiumHost({ log: SILENT_LOG, args: ['--no-sandbox'] })

/** `slow`: the window manager comes after the first program's window, as it does in a workspace that is busy. */
function workspace({ slow = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'nx-screen-agent-'))
  const number = ++display
  const windowManager = slow ? join(folder, 'window-manager') : '/usr/bin/blackbox'
  if (slow) writeFileSync(windowManager, '#!/bin/sh\nsleep 1\nexec /usr/bin/blackbox "$@"\n', { mode: 0o755 })
  const screen = new WorkspaceScreen({
    launch: plain, installed: true, memoryMb: 4096,
    // xterm finds a display by its number only, so its socket is where every X server has it
    server: { socketDir: '/tmp/.X11-unix', pictureDir: join(folder, 'pictures'), program: join(import.meta.dir, '../../../bin/screen'), windowManager, display: number },
    film: { dir: join(folder, 'film'), openPage: async () => openFilmPage(await chromium.get(), SILENT_LOG) },
  })
  const programs: ChildProcess[] = []
  made.push({ screen, folder, programs })
  /** A window that is `colour` and runs `script`; its program's name is `app`. */
  const open = (app: string, colour: string, script: string, geometry: string) => {
    programs.push(spawn('/usr/bin/xterm', ['-class', app, '-title', app, '-bg', colour, '-fg', 'white', '-geometry', geometry, '-e', '/bin/sh', '-c', script], {
      env: { ...process.env, DISPLAY: `:${number}`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', XAUTHORITY: '/dev/null' }, stdio: 'ignore',
    }))
  }
  const host = new ScreenComputerUseHost(screen)
  const asked: string[] = []
  const answers: Record<string, ComputerUsePermissionAnswer> = {}
  let going = true
  const chat = (id: string) => new ComputerUseController({
    host,
    getSettings: () => ({ ...DEFAULT_COMPUTER_USE_SETTINGS, enabled: true, mode: 'full' }),
    requestPermission: async ({ app }) => { asked.push(app); return answers[app] ?? 'once' },
    rememberAllowedApp: () => {},
    claim: () => host.claim(id, () => going),
    acted: step => host.acted(id, step),
    film: { start: () => host.startFilm(id), finish: () => host.finishFilm(id, join(folder, 'kept')) },
  })
  /** The X server ends as when it breaks, wherever it is right now. */
  const kill = () => { spawnSync('pkill', ['-KILL', '-f', `^[^ ]*Xvfb :${number} `]) }
  return { screen, host, folder, kill, socket: `/tmp/.X11-unix/X${number}`, open, asked, answers, chat, stop: () => { going = false } }
}

async function until<T>(look: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, limitMs = 8_000): Promise<T> {
  for (const end = Date.now() + limitMs; Date.now() < end; await pause(25)) {
    const found = await look()
    if (found) return found
  }
  throw new Error(`not within ${limitMs} ms: ${what}`)
}

/** The colours of a picture's pixels, the most frequent first. */
async function colours(png: string): Promise<string[]> {
  const { data, info } = await sharp(Buffer.from(png, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const count = new Map<string, number>()
  for (let i = 0; i < data.length; i += info.channels * 7) {
    const key = [data[i], data[i + 1], data[i + 2]].join()
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([key]) => key)
}
const [GREEN, RED, BLACK] = ['0,128,0', '200,0,0', '0,0,0']
const rgb = (key: string) => `#${key.split(',').map(part => Number(part).toString(16).padStart(2, '0')).join('')}`

afterEach(async () => {
  for (const { screen, folder, programs } of made.splice(0)) {
    for (const program of programs) program.kill('SIGKILL')
    await screen.shutdown()
    rmSync(folder, { recursive: true, force: true })
  }
})
afterAll(() => chromium.close('test over'))

describe.skipIf(!HAS_PROGRAMS)('an agent on the workspace\'s screen', () => {
  beforeAll(async () => { await chromium.get() })

  it('sees one program\'s window, types in it, and never one that is blocked or another\'s', async () => {
    const { screen, folder, socket, open, chat, asked, answers } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    answers.Mail = 'deny'
    const written = join(folder, 'written')
    open('Till', rgb(GREEN), `read -r line; printf %s "$line" > ${written}; sleep 60`, '60x20+100+100')
    await until(() => screen.state().programs.includes('Till'), 'the till')
    open('Mail', rgb(RED), 'sleep 60', '60x20+200+200')
    await until(() => screen.state().programs.includes('Mail'), 'the mail program')

    const agent = chat('chat')
    expect((await agent.execute({ action: 'list_apps' })).text).toContain('- Till [asks the user first]')
    // Mail lies over it: the till comes to the front for its own picture
    const till = await agent.execute({ action: 'screenshot', app: 'Till' })
    const seen = await colours(till.image!.data)
    expect(seen[0]).toBe(GREEN)
    expect(seen).not.toContain(RED)

    const program = await XConnection.open(socket, 5_000)
    await (await ScreenDriver.open(program)).setClipboard('Copied in the till')
    await agent.execute({ action: 'type', app: 'Till', text: 'Käse 2 × 日本' })
    await agent.execute({ action: 'key', app: 'Till', keys: 'Return' })
    expect(await until(() => existsSync(written) && readFileSync(written, 'utf8'), 'the line')).toBe('Käse 2 × 日本')
    // Such a text goes over the clipboard, which has what was copied before again
    expect(await screen.copy(eddie)).toBe('Copied in the till')

    await expect(agent.execute({ action: 'click', app: 'Mail', x: 20, y: 20 })).rejects.toThrow('denied access to "Mail"')
    const whole = await agent.execute({ action: 'screenshot' })
    expect(await colours(whole.image!.data)).not.toContain(RED)
    expect(whole.text).toContain('Blacked out in this image: Mail')
    expect(await colours(whole.image!.data)).toContain(GREEN)
    expect(asked).toEqual(['Till', 'Mail', 'Entire screen'])
    program.close()
  }, 30_000)

  it('knows the program that started the screen, whose window opens before anything listens', async () => {
    const { screen, open } = workspace()
    await screen.setOn(true)
    for (let i = 0; i < 4; i++) {
      open('Till', rgb(GREEN), 'sleep 60', '60x20+100+100')
      await until(() => screen.state().programs.includes('Till'), 'the till')
      await screen.stop(eddie)
      expect(screen.state()).toMatchObject({ status: 'ready', programs: [] })
    }
  }, 20_000)

  it('names a program as it names itself: long, with other letters and with <b>', async () => {
    const { screen, open } = workspace()
    await screen.setOn(true)
    const name = `Käße <b>10 €</b> 🧾 قهوة ${'Kassenbuch'.repeat(18)}`
    open(name, 'white', 'sleep 60', '40x10+10+10')
    expect(await until(() => screen.state().programs[0], 'its window')).toBe(name)
  })

  it('gives the program that started the screen the keyboard, before anybody clicks in it', async () => {
    const { screen, folder, open } = workspace({ slow: true })
    await screen.setOn(true)
    const written = join(folder, 'written')
    // In the corner, away from the pointer, which stands in the middle of a new screen
    open('Till', rgb(GREEN), `read -r line; printf %s "$line" > ${written}; sleep 60`, '30x5+10+10')
    await until(() => screen.state().status === 'running' && screen.state().programs.includes('Till'), 'the till')
    const { driver } = await screen.forAgent('chat', () => true)
    await until(async () => (await driver.windows())[0]?.focused, 'the keyboard is the till\'s')
    screen.takeover('take-over', eddie)
    const key = (name: string, code: string) => (['down', 'up'] as const).map(action => ({ kind: 'key' as const, action, key: name, code, modifiers: 0 }))
    expect(await screen.input([...key('t', 'KeyT'), ...key('e', 'KeyE'), ...key('a', 'KeyA'), ...key('Enter', 'Enter')], eddie)).toMatchObject({ accepted: true })
    await until(() => existsSync(written) && readFileSync(written, 'utf8') === 'tea', 'what was typed is in the till')
  })

  it('clicks, turns the wheel and drags where the picture shows it, and stops typing when another window comes', async () => {
    const { screen, folder, open, chat } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    const heard = join(folder, 'heard')
    // The terminal tells its program of the mouse: \\e[M, then the button, the column and the row, each + 32
    open('Till', rgb(GREEN), `printf '\\033[?1002h'; stty raw -echo; cat > ${heard}`, '60x20+100+100')
    await until(() => screen.state().programs.includes('Till'), 'the till')
    await pause(300)
    const agent = chat('chat')
    const { image } = await agent.execute({ action: 'screenshot', app: 'Till' })
    const at = (column: number, row: number) => ({ x: Math.round(((column - 0.5) / 60) * image!.width), y: Math.round(((row - 0.5) / 20) * image!.height) })
    const events = () => [...readFileSync(heard, 'latin1').matchAll(/\x1b\[M(.)(.)(.)/gs)].map(([, button, column, row]) => [button!.charCodeAt(0) - 32, column!.charCodeAt(0) - 32, row!.charCodeAt(0) - 32])
    await agent.execute({ action: 'double_click', app: 'Till', ...at(10, 5), target: 'the tenth letter' })
    await until(() => events().length === 4, 'two clicks')
    expect(events()).toEqual([[0, 10, 5], [3, 10, 5], [0, 10, 5], [3, 10, 5]])
    await agent.execute({ action: 'right_click', app: 'Till', ...at(30, 9) })
    await agent.execute({ action: 'scroll', app: 'Till', ...at(30, 9), direction: 'down', amount: 13 })
    await until(() => events().length === 4 + 2 + 13, 'a right click and the wheel')
    expect(events().slice(4)).toEqual([[2, 30, 9], [3, 30, 9], ...Array.from({ length: 13 }, () => [65, 30, 9])])
    const { x, y } = at(5, 3)
    const to = at(20, 12)
    await agent.execute({ action: 'drag', app: 'Till', x, y, to_x: to.x, to_y: to.y })
    const drag = await until(() => { const all = events().slice(19); return all.at(-1)?.[0] === 3 && all }, 'the end of the drag')
    expect([drag[0], drag.at(-1)]).toEqual([[0, 5, 3], [3, 20, 12]])
    expect(drag.length).toBeGreaterThan(4)

    const typing = agent.execute({ action: 'type', app: 'Till', text: 'x'.repeat(390) })
    open('Mail', rgb(RED), 'sleep 60', '60x20+500+300')
    const outcome = await typing.then(() => 'all of it', (error: Error) => error.message)
    // The new window takes the keyboard before the end, or comes too late to matter
    expect(outcome === 'all of it' || /^Typed only \d+ of 390 characters in Till, then stopped: Mail took the keyboard focus/.test(outcome)).toBe(true)
  }, 30_000)

  it('two chats take turns, a person goes before both, and a stopped turn waits no longer', async () => {
    const { screen, host, open, chat, stop } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    open('Till', rgb(GREEN), 'sleep 60', '60x20+100+100')
    await until(() => screen.state().programs.includes('Till'), 'the till')
    const [first, second] = [chat('first'), chat('second')]
    await first.execute({ action: 'screenshot', app: 'Till' })
    expect(screen.state().agentSessionId).toBe('first')
    let isDone = false
    const waits = second.execute({ action: 'screenshot', app: 'Till' }).then((result) => { isDone = true; return result })
    await pause(600)
    expect(isDone).toBe(false)
    await first.execute({ action: 'move', app: 'Till', x: 5, y: 5 })
    host.release('first')
    await waits
    expect(screen.state().agentSessionId).toBe('second')

    screen.takeover('take-over', eddie)
    const click = second.execute({ action: 'click', app: 'Till', x: 5, y: 5 })
    expect(await Promise.race([click.then(() => 'done', () => 'refused'), pause(500).then(() => 'waits')])).toBe('waits')
    host.messageFrom('second', 'eddie')
    await expect(click).rejects.toThrow('A person had the screen since your last action')
    expect((await second.execute({ action: 'screenshot', app: 'Till' })).text).toStartWith('Screenshot of Till')

    screen.takeover('take-over', eddie)
    const stopped = second.execute({ action: 'click', app: 'Till', x: 5, y: 5 })
    await pause(300)
    stop()
    await expect(stopped).rejects.toThrow('The turn was stopped while a person had the screen')
  }, 30_000)

  it('films what it does, a picture for each step, and nothing of what a person does', async () => {
    const { screen, host, folder, open, chat } = workspace()
    await screen.setOn(true)
    const agent = chat('chat')
    await agent.execute({ action: 'start_film' })
    open('Till', rgb(GREEN), 'printf "\\033[2J\\033[HNew slae"; read -r line; printf "\\033[41m\\033[2J"; sleep 60', '60x20+100+100')
    await until(() => screen.state().programs.includes('Till'), 'the till')
    await agent.execute({ action: 'click', app: 'Till', x: 20, y: 20, target: 'New slae' })
    screen.takeover('take-over', eddie)
    open('Mail', '#123456', 'sleep 60', '100x30+0+0')
    await until(() => screen.state().programs.includes('Mail'), 'the mail program')
    await pause(300)
    made[0]!.programs[1]!.kill('SIGKILL')
    await until(() => !screen.state().programs.includes('Mail'), 'the mail program is gone')
    screen.takeover('give-back', eddie)
    await agent.execute({ action: 'screenshot', app: 'Till' })
    await agent.execute({ action: 'key', app: 'Till', keys: 'Return' })
    await pause(300)
    const { film, text } = await agent.execute({ action: 'stop_film' })
    expect(text).toMatch(/^Kept a film of \d+ seconds and \d pictures of steps/)
    expect(film!.steps.map(({ did, what, app }) => [did, what, app])).toEqual([['open', undefined, 'Till'], ['click', 'New slae', 'Till'], ['open', undefined, 'Mail'], ['press', 'Return', 'Till']])
    expect(film!.video!.seconds).toBeGreaterThan(0.5)
    expect(readFileSync(join(folder, 'kept', film!.video!.file)).subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    const picture = async (index: number) => {
      const file = join(folder, 'kept', film!.steps[index]!.picture!)
      return colours((await sharp(file).png().toBuffer()).toString('base64'))
    }
    // the last picture shows what the key did; no picture shows the person's window
    expect((await picture(3)).slice(0, 4).some(key => { const [r, g, b] = key.split(',').map(Number); return r! > 150 && g! < 60 && b! < 60 })).toBe(true)
    for (let i = 0; i < 4; i++) expect(await picture(i)).not.toContain('18,52,86')
    await expect(agent.execute({ action: 'stop_film' })).rejects.toThrow('No film was running')

    // A turn that ends with a film that still runs keeps nothing
    await agent.execute({ action: 'start_film' })
    host.release('chat')
    await expect(agent.execute({ action: 'stop_film' })).rejects.toThrow('No film was running')
    expect(existsSync(join(folder, 'film', 'chat'))).toBe(false)
  }, 60_000)

  it('gives a try-out the pictures of what each result is about, and no others', async () => {
    const { screen, host, folder, open, chat } = workspace()
    await screen.setOn(true)
    const agent = chat('tester')
    open('Till', rgb(GREEN), 'read -r line; printf "\\033[41m\\033[2J"; sleep 60', '60x20+100+100')
    await until(() => screen.state().programs.includes('Till'), 'the till')
    await host.startFilm('tester')
    const from = Date.now()
    await agent.execute({ action: 'click', app: 'Till', x: 20, y: 20, target: 'New sale' })
    await pause(200)
    const between = Date.now()
    await agent.execute({ action: 'key', app: 'Till', keys: 'Return' })
    await pause(300)
    const film = await host.finishFilm('tester', join(folder, 'try'), { name: '1-1', marks: [{ from, until: between - 1 }, { from: between, until: Date.now() }] })
    expect(film!.steps.map(({ did, what, picture }) => [did, what, picture])).toEqual([['click', 'New sale', undefined], ['press', 'Return', undefined]])
    expect(film!.steps.every(({ second }) => second! <= film!.video!.seconds)).toBe(true)
    expect(film!.video!.file).toBe('1-1.webm')
    const isRed = async (file: string) => (await colours((await sharp(join(folder, 'try', file)).png().toBuffer()).toString('base64'))).slice(0, 4)
      .some(key => { const [r, g, b] = key.split(',').map(Number); return r! > 150 && g! < 60 && b! < 60 })
    expect(await Promise.all(film!.marks!.map(({ picture }) => isRed(picture)))).toEqual([false, true])
    expect(readdirSync(join(folder, 'try')).sort()).toEqual(['1-1.webm', ...new Set(film!.marks!.map(({ picture }) => picture))].sort())
  }, 60_000)

  // `NEXGILE_SCREEN_KILLS=30` for the evaluation of #2332
  it('a screen killed at a random place: what the agent was told it did is done once, and what it was not told is never done twice', async () => {
    const { screen, folder, socket, open, chat, kill } = workspace()
    await screen.setOn(true)
    const agent = chat('chat')
    const written = join(folder, 'written')
    const lines = () => (existsSync(written) ? readFileSync(written, 'utf8').split('\n').filter(Boolean) : [])
    const told: string[] = []
    const failures: string[] = []
    const start = async () => {
      await until(() => existsSync(socket), 'the screen is offered')
      open('Till', rgb(GREEN), `while read -r line; do echo "$line" >> ${written}; done`, '60x20+100+100')
      await until(() => screen.state().programs.includes('Till'), 'the till')
    }
    const runs = Number(process.env.NEXGILE_SCREEN_KILLS ?? 4)
    for (let run = 0; run < runs; run++) {
      const steps = [`${run}-one`, `${run}-two`]
      await start()
      const at = Math.random() * 900
      const killer = pause(at).then(kill)
      // As an agent goes on after an error: it looks at what is there, starts the program again and does what is missing
      while (steps.some(step => !lines().includes(step))) {
        const step = steps.find(one => !lines().includes(one))!
        try {
          await agent.execute({ action: 'type', app: 'Till', text: step })
          await agent.execute({ action: 'key', app: 'Till', keys: 'Return' })
          told.push(step)
          await until(() => lines().includes(step), `"${step}", which the agent was told it did (killed after ${Math.round(at)} ms)`)
        } catch (error) {
          failures.push((error as Error).message)
          await killer
          // The action after it may have started a new screen, which is empty
          await until(() => ['ready', 'running'].includes(screen.state().status) && screen.state().programs.length === 0, 'an empty screen')
          await start()
        }
      }
      await killer
      if (screen.state().status === 'running') await screen.stop(eddie)
      await until(() => screen.state().status === 'ready', 'the screen is there for the next')
    }
    expect(lines().toSorted()).toEqual([...new Set(lines())].toSorted())
    expect(lines()).toHaveLength(runs * 2)
    expect(told.every(step => lines().includes(step))).toBe(true)
    for (const said of failures) expect(said).toMatch(/screen|program|window|open|running/i)
    if (runs > 4) console.log(`${runs} kills, ${failures.length} of them in the middle of an action: ${[...new Set(failures)].join(' | ')}`)
  }, 180_000)

  it('is offered to the chats once there is a screen, and its going is told', async () => {
    const { screen } = workspace()
    const told: Array<string | null> = []
    let host: ScreenComputerUseHost | undefined
    const status = async () => { told.push(await host!.unavailableReason()); return { supported: true, reason: null } }
    offerComputerUse(screen, { setComputerUseHost: (next) => { host = next as ScreenComputerUseHost }, getComputerUseStatus: status })
    expect(host).toBeUndefined()
    await screen.setOn(true)
    expect(host!.place).toBe('workspace')
    expect(await host!.unavailableReason()).toBeNull()
    await screen.setOn(false)
    await screen.setOn(true)
    expect(told).toEqual(['The screen is switched off for this workspace right now.', null])
  })
})
