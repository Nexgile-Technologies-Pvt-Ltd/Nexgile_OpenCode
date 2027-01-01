#!/usr/bin/env bun
/**
 * MCH-7's end-to-end check of the workspace's screen against the runner image in `platform` mode:
 *
 *   bun run runner:image && docker build -t nexgile/screen-programs:dev infra/runner/screen-programs
 *   bun infra/runner/screen-smoke.ts [--pictures <folder>] [--json <file>] [--keep]
 *
 * It starts, on this host, RUN-01's fake platform and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with
 * RUN-09's security profile on the host network, and mounts the programs of `infra/runner/screen-programs` read-only: the
 * same small till in Java, GTK, Qt and Electron, and LibreOffice. Then, over the runner's WebSocket RPC, as the Screen
 * panel does it:
 *
 * 1. While the platform does not say that `cloud.desktop_screen` is on, there is no screen: a program finds none, and the
 *    panel's calls say so. Once it does, a screen is offered and costs nothing yet.
 * 2. Each of the five programs, started from a terminal, opens its window on the screen, which starts by itself. A person
 *    takes over, types, presses a button, and copies text from it; the till wrote what was typed into a file.
 * 3. From a click to the changed picture: under 250 ms for 95 of 100. The screen itself takes less than 200 MB.
 * 4. A viewer sees the picture and drives nothing; another member's input is refused while somebody has the screen.
 * 5. A command in the terminal cannot take the screen's socket away, and sees neither its server nor its picture's file.
 * 6. The switch off: the screen ends, and with it the programs on it.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import type { BrowserPanelFrame, BrowserPanelInput, BrowserPanelInputResult, ScreenState } from '../../packages/protocol/src/index.ts'
import { percentile } from './browser-live-smoke.ts'
import { commandOutput } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const PROGRAMS = '/opt/screen-programs'
const PROGRAMS_IMAGE = process.env.SCREEN_PROGRAMS_IMAGE || 'nexgile/screen-programs:dev'
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const SCREEN = { width: 1440, height: 900 }
/** The till's page once something was sold: its button changes the ground between white and green. */
const CLICKS = 100

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
const pictures = option('--pictures')
const json = option('--json')
const keep = process.argv.includes('--keep')

const checks: Array<{ ok: boolean; what: string; detail?: string }> = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 25): Promise<T> {
  for (const until = Date.now() + ms; ;await sleep(every)) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
  }
}
function docker(...args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}

/** A member with the Screen panel open: every frame is acknowledged once it is there. */
class Member {
  state: ScreenState | null = null
  frame: BrowserPanelFrame | null = null
  frames = 0
  private printed = ''
  private typed = 0

  constructor(readonly name: string, private readonly client: CliRpcClient) {
    client.on('screen:state-changed', (state: unknown) => { this.state = state as ScreenState })
    client.on('screen:frame', (frame: unknown) => {
      this.frame = frame as BrowserPanelFrame
      this.frames++
      void this.call('screen:frame-ack', this.frame.seq)
    })
    client.on('terminal:data', (_id: unknown, data: unknown) => { this.printed += String(data) })
  }

  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  refusal(channel: string, ...args: unknown[]): Promise<string> {
    return this.call(channel, ...args).then(() => 'was allowed', (error: Error) => error.message)
  }

  input(...events: BrowserPanelInput[]): Promise<BrowserPanelInputResult> {
    return this.call('screen:input', events)
  }

  /** A click at a place of the screen. */
  click(x: number, y: number): Promise<BrowserPanelInputResult> {
    const at = { kind: 'mouse' as const, x: x * this.frame!.width / SCREEN.width, y: y * this.frame!.height / SCREEN.height, button: 'left' as const }
    return this.input({ ...at, action: 'move' }, { ...at, action: 'down' }, { ...at, action: 'up' })
  }

  key(key: string, code: string, modifiers = 0): Promise<BrowserPanelInputResult> {
    return this.input({ kind: 'key', action: 'down', key, code, modifiers }, { kind: 'key', action: 'up', key, code, modifiers })
  }

  /** What `command` prints in the terminal. */
  async run(terminal: string, command: string, ms = 20_000): Promise<string> {
    const [from, n] = [this.printed.length, ++this.typed]
    await this.call('terminal:write', terminal, `echo screen-${n}-start-$((40+1)); ${command}; echo; echo screen-${n}-end-$((40+2))\r`)
    return (await waitFor(`"${command}"`, () => {
      const text = commandOutput(this.printed.slice(from), `screen-${n}-start-41`, `screen-${n}-end-42`)
      return text === null ? false : { text }
    }, ms)).text.trim()
  }

  close(): void {
    this.client.destroy()
  }
}

/** The colour of a place of the screen in a frame. */
async function colourAt(frame: BrowserPanelFrame, x: number, y: number): Promise<[number, number, number]> {
  const [left, top] = [Math.round(x * frame.width / SCREEN.width), Math.round(y * frame.height / SCREEN.height)]
  const pixel = await sharp(Buffer.from(frame.data, 'base64')).extract({ left, top, width: 1, height: 1 }).raw().toBuffer()
  return [pixel[0]!, pixel[1]!, pixel[2]!]
}
const isGreen = ([red, green]: [number, number, number]) => green - red > 20

interface Program {
  name: string
  /** What the panel calls it, in lower case. */
  app: RegExp
  command: string
  till: boolean
}

const TEXT = 'Tee & Kuchen, 2 × £3.50 ß'
const SOLD = '/tmp/sold'
const PROGRAM_LIST: Program[] = [
  { name: 'Java (Swing)', app: /till/, command: `${PROGRAMS}/jdk/bin/java -cp ${PROGRAMS}/src Till ${SOLD}`, till: true },
  { name: 'GTK 3', app: /till-gtk/, command: `${PROGRAMS}/till-gtk ${SOLD}`, till: true },
  { name: 'Qt 6', app: /till|python/, command: `env PYTHONPATH=${PROGRAMS}/qt python3 ${PROGRAMS}/src/till.py ${SOLD}`, till: true },
  { name: 'Electron', app: /till-electron|electron/, command: `${PROGRAMS}/electron/electron ${PROGRAMS}/src/electron ${SOLD}`, till: true },
  { name: 'LibreOffice Calc', app: /libreoffice/, command: `${PROGRAMS}/office/opt/libreoffice*/program/soffice --norestore --nologo --calc`, till: false },
]

async function main(): Promise<number> {
  for (const image of [IMAGE, PROGRAMS_IMAGE]) {
    if (docker('image', 'inspect', image).code === 0) continue
    console.log(`FAIL the image ${image} is not here: this file's first lines say how to build it`)
    return 1
  }
  if (pictures) mkdirSync(pictures, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'screen-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-screen-smoke-${process.pid}`
  const [data, programs] = [`${container}-data`, `${container}-programs`]
  const [rpcPort, healthPort] = [9140, 9141]
  const members: Member[] = []
  const measured: Record<string, unknown> = {}
  let platform: FakePlatform | null = null
  const log = () => { const said = docker('logs', container); return `${said.out}\n${said.err}` }

  try {
    const keepCredential = (token: string) => {
      writeFileSync(credFile, `${token}\n`)
      chmodSync(credFile, 0o644)
    }
    platform = await startFakePlatform({ heartbeatSeconds: 5, onBootstrapReissued: keepCredential })
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    docker('volume', 'create', data)
    docker('volume', 'create', programs)
    // A volume that is empty takes what the image has in its place
    if (docker('create', '--name', `${container}-fill`, '-v', `${programs}:${PROGRAMS}`, PROGRAMS_IMAGE).code !== 0) throw new Error('the programs could not be copied')
    docker('rm', '-f', `${container}-fill`)

    const env = {
      NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: String(rpcPort), NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: String(healthPort),
      NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential', NO_PROXY: '127.0.0.1,localhost',
    }
    const started = docker('run', '-d', '--name', container, '--network', 'host', '--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '2', '--memory', '4096m', '--memory-swap', '4096m', '--pids-limit', '2048',
      '-v', `${data}:/data`, '-v', `${credDir}:/run/nexgile-cred`, '-v', `${programs}:${PROGRAMS}:ro`, ...(process.env.SCREEN_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []),
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGE)
    if (started.code !== 0) throw new Error(started.err.trim())
    await waitFor('the runner', () => fetch(`http://127.0.0.1:${healthPort}/ready`).then(answer => answer.ok, () => false), 60_000, 300)

    let workspaceId = ''
    const connect = async (name: string, role: 'editor' | 'viewer'): Promise<Member> => {
      const client = new CliRpcClient(`ws://127.0.0.1:${rpcPort}`, { token: await platform!.mintClientToken({ sub: randomUUID(), role, name }), requestTimeout: 60_000, connectTimeout: 15_000 })
      await client.connect()
      workspaceId ||= ((await client.invoke('workspaces:get')) as Array<{ id: string }>)[0]!.id
      await client.invoke('window:switchWorkspace', workspaceId)
      const member = new Member(name, client)
      members.push(member)
      return member
    }
    const eddie = await connect('Eddie Editor', 'editor')
    const mia = await connect('Mia Member', 'editor')
    const victor = await connect('Victor Viewer', 'viewer')
    const openTerminal = async (name: string) => {
      const { id } = await eddie.call<{ id: string }>('sessions:create', workspaceId, { name, permissionMode: 'allow-all' })
      await eddie.call('terminal:open', id, { cols: 160, rows: 48 })
      return id
    }
    const before = await openTerminal('before the switch')

    console.log('1. the switch')
    check((await eddie.call<ScreenState>('screen:state')).status === 'off', 'without the switch there is no screen')
    check((await eddie.refusal('screen:start')).includes('switched off'), 'and Start says that it is switched off')
    const without = await eddie.run(before, `${PROGRAMS}/till-gtk ${SOLD} 2>&1 | tail -n 1`)
    check(/cannot open display/i.test(without), 'and a program finds none', without)
    platform.setHeartbeatAnswer({ enabledFeatures: ['cloud.desktop_screen'] })
    await waitFor('the screen to be offered', () => eddie.state?.status === 'ready')
    const idle = docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out
    check(!/Xvfb|blackbox/.test(idle), 'with the switch it is offered, and nothing of it runs yet')
    check((await eddie.refusal('screen:watch', {})).includes('not running'), 'nobody can watch a screen that does not run')

    const terminal = await openTerminal('after the switch')

    console.log('2. five programs')
    const shoot = async (name: string) => {
      if (!pictures) return
      await sleep(400)
      writeFileSync(join(pictures, `${name}.jpg`), Buffer.from(eddie.frame!.data, 'base64'))
    }
    const starts: Record<string, number> = {}
    for (const [index, program] of PROGRAM_LIST.entries()) {
      const slug = program.name.toLowerCase().replace(/\W+/g, '-').replace(/-$/, '')
      const at = performance.now()
      const output = `/tmp/${slug}.log`
      await eddie.run(terminal, `rm -f ${SOLD}; (${program.command} > ${output} 2>&1 &)`)
      const opened = await waitFor(`${program.name}'s window`, () => eddie.state?.programs.some(name => program.app.test(name.toLowerCase())), 30_000).then(() => true, () => false)
      starts[slug] = Math.round(performance.now() - at)
      if (!check(opened, `${program.name} opens its window`, opened ? `after ${starts[slug]} ms, as "${eddie.state!.programs.join(', ')}"` : `${(eddie.state?.programs ?? []).join(', ') || 'no window'}; ${(await eddie.run(terminal, `tail -n 4 ${output}`)).replace(/\n/g, ' | ')}`)) continue
      if (index === 0) {
        await eddie.call('screen:watch', {})
        await victor.call('screen:watch', {})
        await waitFor('a first frame', () => eddie.frame && victor.frame)
        await eddie.call('screen:takeover', 'take-over')
      }
      await sleep(program.till ? 700 : 4_000)
      await eddie.input({ kind: 'text', text: TEXT })
      if (program.till) {
        const from = await waitFor('the button', async () => {
          // The window is in the middle and its button at the bottom, a few pixels further down or up in each kit
          for (const y of [585, 575, 565, 555]) {
            await eddie.click(720, y)
            await sleep(150)
            if ((await eddie.run(terminal, `cat ${SOLD} 2>/dev/null`)) !== '') return { y }
          }
          return false
        }, 10_000).catch(() => null)
        const sold = await eddie.run(terminal, `cat ${SOLD}`)
        check(sold === TEXT, `${program.name}: a person types into it and presses its button`, sold)
        await shoot(slug)
        // The program that starts the screen waits for the window manager: without one Java leaves a grey strip where its title bar would be
        if (program.name.startsWith('Java')) check(isGreen(await colourAt(eddie.frame!, 500, 592)), `${program.name}: its window is filled down to its edge`)
        if (program.name === 'GTK 3' && from) {
          const times: number[] = []
          let green = isGreen(await colourAt(eddie.frame!, 500, 480))
          for (let i = 0; i < CLICKS; i++) {
            const clicked = performance.now()
            let seen = eddie.frames
            await eddie.click(720, from.y)
            for (;;) {
              await waitFor('a frame', () => eddie.frames > seen, 3_000, 1)
              const arrived = performance.now()
              seen = eddie.frames
              if (isGreen(await colourAt(eddie.frame!, 500, 480)) === green) continue
              times.push(arrived - clicked)
              green = !green
              break
            }
          }
          measured.clickToPictureMs = { p50: Math.round(percentile(times, 50)), p95: Math.round(percentile(times, 95)), max: Math.round(Math.max(...times)) }
          check(percentile(times, 95) < 250, `from a click to the changed picture, ${CLICKS} times: 95 of 100 under 250 ms`, JSON.stringify(measured.clickToPictureMs))
        }
        // Back to the text, with the mouse, for the copy
        await eddie.click(720, program.name.startsWith('Java') ? 325 : 335)
        await eddie.key('a', 'KeyA', 2)
        await eddie.key('c', 'KeyC', 2)
      } else {
        await eddie.key('Enter', 'Enter')
        await eddie.key('ArrowUp', 'ArrowUp')
        await eddie.key('c', 'KeyC', 2)
      }
      let copied: string | null = null
      await waitFor('the copy', async () => (copied = await eddie.call<string | null>('screen:copy'))?.trim() === TEXT, 5_000, 200).catch(() => undefined)
      check((copied as string | null)?.trim() === TEXT, `${program.name}: what is marked in it is copied out`, JSON.stringify(copied))
      if (!program.till) await shoot(slug)
      await eddie.run(terminal, `pkill -f '${program.till ? SOLD : 'soffice'}' ; sleep 0.3`)
      await waitFor(`${program.name} to end`, () => eddie.state?.programs.length === 0, 10_000).catch(() => check(false, `${program.name} ends`))
    }
    measured.windowMs = starts

    console.log('3. what it takes')
    await sleep(500)
    const bytes = (await eddie.call<ScreenState>('screen:state')).memoryBytes ?? 0
    measured.memoryMb = Math.round(bytes / 1024 / 1024)
    check(bytes > 0 && bytes < 200 * 1024 * 1024, 'the screen takes less than 200 MB with no program on it', `${measured.memoryMb} MB`)

    console.log('4. who may do what')
    check(victor.frames > 0, 'a viewer sees the picture', `${victor.frames} frames`)
    check((await victor.refusal('screen:takeover', 'take-over')) !== 'was allowed', 'and cannot take it over')
    check((await victor.refusal('screen:input', [])) !== 'was allowed', 'nor send input')
    check((await mia.input({ kind: 'text', text: 'x' })).reason === 'not-holder', 'another member\'s input is refused while Eddie has the screen')
    check((await mia.refusal('screen:takeover', 'take-over')).includes('Eddie Editor has the screen'), 'and Mia cannot take it from them')
    await eddie.call('screen:takeover', 'give-back')
    check((await mia.call<ScreenState>('screen:set-size', { width: 1920, height: 1080 })).size.width === 1920, 'once it is given back, Mia changes its size')
    await waitFor('the new form', () => eddie.frame!.height === 720).then(() => check(true, 'and everybody\'s picture has the new form'), () => check(false, 'everybody\'s picture has the new form', `${eddie.frame!.width} x ${eddie.frame!.height}`))

    console.log('5. what a command can reach')
    const reach = await eddie.run(terminal, 'rm -f /tmp/.X11-unix/X0 2>&1 | tail -n 1; ls /tmp/.X11-unix; touch /tmp/.X11-unix/x 2>&1 | tail -n 1; ls -A /tmp/nexgile-screen 2>&1 | wc -l; cat /proc/[0-9]*/comm | grep -c -E "Xvfb|blackbox"')
    const lines = reach.split('\n').map(line => line.trim())
    check(lines.includes('X0') && /read-only|not permitted|denied/i.test(lines[0] ?? ''), 'it cannot take the screen\'s socket away', lines[0])
    check(lines.at(-1) === '0', 'it does not see the screen\'s server', lines.at(-1))
    check(Number(lines.at(-2)) === 0 || /no such/i.test(reach), 'nor the picture\'s file', lines.at(-2))

    console.log('6. the switch off')
    await eddie.run(terminal, `(${PROGRAMS}/till-gtk ${SOLD} > /dev/null 2>&1; echo ended > /tmp/ended) & true`)
    await waitFor('the till', () => eddie.state?.programs.length === 1)
    platform.setHeartbeatAnswer({ enabledFeatures: [] })
    await waitFor('the end', () => eddie.state?.status === 'off')
    const ended = await waitFor('the program\'s end', async () => (await eddie.run(terminal, 'cat /tmp/ended 2>/dev/null')) === 'ended', 8_000).catch(() => false)
    check(ended, 'the screen ends, and with it the program on it')
    check(!/Xvfb|blackbox/.test(docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out), 'nothing of it runs any more')
    const stop = docker('stop', '-t', '30', container)
    check(stop.code === 0 && docker('inspect', '-f', '{{.State.ExitCode}}', container).out.trim() === '0', 'the runner stops with exit code 0')
    check(!log().includes(TEXT.slice(0, 12)), 'its log holds nothing that was typed')
  } catch (error) {
    check(false, 'screen-smoke', (error as Error).message)
    console.log(log().split('\n').filter(line => /screen|"level":"(error|fatal)"/.test(line)).slice(-15).map(line => line.replace(/^.*?"event":/, '').slice(0, 300)).join('\n'))
  } finally {
    for (const member of members) member.close()
    if (keep) console.log(`kept: ${container}`)
    else {
      docker('rm', '-f', container)
      docker('volume', 'rm', '-f', data, programs)
    }
    await platform?.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  const failed = checks.filter(one => !one.ok).length
  if (json) writeFileSync(json, `${JSON.stringify({ image: IMAGE, at: new Date().toISOString(), failed, checks, measured }, null, 2)}\n`)
  console.log(`screen-smoke: ${checks.length - failed} passed, ${failed} failed ${JSON.stringify(measured)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
