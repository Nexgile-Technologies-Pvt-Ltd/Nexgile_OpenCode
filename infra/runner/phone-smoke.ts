#!/usr/bin/env bun
/**
 * MCH-8's end-to-end check of phones against the runner image in `platform` mode, with Google's real emulator:
 *
 *   bun run runner:image
 *   bun infra/runner/phone-smoke.ts [--pictures <folder>] [--json <file>] [--without-kvm] [--keep]
 *
 * It needs a machine with `/dev/kvm` (the workflow "Phone apps" runs it on GitHub's Linux machines), 25 GB of free disk and the way to Google's, Gradle's and
 * GitHub's servers. `--without-kvm` tries the same without virtualisation, which takes an hour and proves only that it works.
 *
 * It starts, on this host, RUN-01's fake platform, a scripted model and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) as a workspace of the
 * size `large` with RUN-09's security profile and `/dev/kvm` as the Docker provider passes it on. Then:
 *
 * 1. Until somebody accepted the licence no phone is offered, and no command finds the Android tools. Commands never see `/dev/kvm`.
 * 2. The app of `infra/dev/fixtures/android-notes` is built in a terminal of the workspace, with the hosts of the presets "Java and Kotlin" and "Android" and no others.
 * 3. A phone starts: the first time with the tools fetched, then again. From the start to the first touch that shows, once the tools are there: under 60 s.
 * 4. An agent (scripted) walks through the app in 25 steps with `phone_tool`, on both systems: at least 24 hit the right part of the screen. It films the walk.
 * 5. The project's own tests (`connectedDebugAndroidTest`) run against the phone, and an app reaches a server of the workspace at 10.0.2.2 and at localhost.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { kvmArgs } from '../../apps/platform-api/src/modules/runners/providers/docker-kvm.ts'
import { ANDROID_PRESET, BUILD_PRESETS } from '../../apps/web/src/settings/pages/network-model.ts'
import { PHONE_FEATURE, PHONE_SYSTEMS, type BrowserPanelFrame, type PhonesState, type PhoneState, type PhoneSystem } from '../../packages/protocol/src/index.ts'
import { commandOutput } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const MODEL = 'phone-smoke-model'
const APP = 'test.notes'
const PROJECT = '/data/workspace/android-notes'
const APK = `${PROJECT}/app/build/outputs/apk/debug/app-debug.apk`
/** Once the tools are there (#2333, "Evaluation criteria"). */
const START_SECONDS = 60
const RIGHT_STEPS = 24

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
const pictures = option('--pictures')
const json = option('--json')
const keep = process.argv.includes('--keep')
const isSlow = process.argv.includes('--without-kvm')
/** Nothing is quick without virtualisation. */
const patience = isSlow ? 15 : 1

const checks: Array<{ ok: boolean; what: string; detail?: string }> = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 50): Promise<T> {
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
const seconds = (since: number) => Math.round((performance.now() - since) / 100) / 10

/** A member with the Phone panel open: every frame is acknowledged once it is there. */
class Member {
  state: PhonesState | null = null
  frame: BrowserPanelFrame | null = null
  frames = 0
  private printed = ''
  private typed = 0

  constructor(readonly client: CliRpcClient) {
    client.on('phone:state-changed', (state: unknown) => { this.state = state as PhonesState })
    client.on('phone:frame', (id: unknown, frame: unknown) => {
      this.frame = frame as BrowserPanelFrame
      this.frames++
      void this.call('phone:frame-ack', id, this.frame.seq).catch(() => {})
    })
    client.on('terminal:data', (_id: unknown, data: unknown) => { this.printed += String(data) })
  }

  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  refusal(channel: string, ...args: unknown[]): Promise<string> {
    return this.call(channel, ...args).then(() => 'was allowed', (error: Error) => error.message)
  }

  phone(id: string): PhoneState | undefined {
    return this.state?.phones.find(phone => phone.id === id)
  }

  /** What `command` prints in the terminal. */
  async run(terminal: string, command: string, ms = 20_000): Promise<string> {
    const [from, n] = [this.printed.length, ++this.typed]
    await this.call('terminal:write', terminal, `echo phone-${n}-start-$((40+1)); ${command}; echo; echo phone-${n}-end-$((40+2))\r`)
    return (await waitFor(`"${command}"`, () => {
      const text = commandOutput(this.printed.slice(from), `phone-${n}-start-41`, `phone-${n}-end-42`)
      return text === null ? false : { text }
    }, ms, 200)).text.trim()
  }
}

/** One step of the walk: what the agent does from what it saw last, and what the phone has to show then. */
interface Step {
  does(ref: (part: string) => string): string
  shows: RegExp
  hides?: RegExp
}
const press = (part: string, shows: RegExp): Step => ({ does: ref => `click ${ref(part)}`, shows })
const fill = (part: string, text: string, shows = new RegExp(`value="${text}"`)): Step => ({ does: ref => `fill ${ref(part)} ${JSON.stringify(text)}`, shows })
const act = (command: string, shows: RegExp): Step => ({ does: () => command, shows })

const WALK: Step[] = [
  fill('#email', 'mia@notes'),
  fill('#password', 'wrong', /#password/),
  press('#sign_in', /not right/),
  fill('#email', 'mia@notes.test'),
  fill('#password', 'notes-2026', /#password/),
  press('#sign_in', /Your notes/),
  press('#search', /#search \(focused/),
  { ...act('type plumber', /Call the plumber/), hides: /Shopping list/ },
  fill('#search', 'spring', /Ideas for spring/),
  press('"Ideas for spring"', /#title/),
  press('#close', /Shopping list/),
  press('#add', /#save/),
  fill('#title', 'Milk'),
  fill('#body', '2 litres, 1.5 % fat'),
  press('#save', /Saved/),
  press('"Milk"', /value="Milk"/),
  act('back; back', /Your notes/),
  act('turn', /Your notes/),
  press('#add', /#title/),
  act('turn', /#title/),
  fill('#title', 'Bread & butter'),
  act('network-state offline', /#save/),
  press('#save', /No network/),
  act('network-state online; emulate-media --color-scheme dark', /Your notes/),
  act('language de-DE', /Deine Notizen/),
]

async function main(): Promise<number> {
  if (docker('image', 'inspect', IMAGE).code !== 0) {
    console.log(`FAIL the image ${IMAGE} is not here: this file's first lines say how to build it`)
    return 1
  }
  if (pictures) mkdirSync(pictures, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'phone-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-phone-smoke-${process.pid}`
  const data = `${container}-data`
  const [rpcPort, healthPort] = [9150, 9151]
  const measured: Record<string, unknown> = {}
  let platform: FakePlatform | null = null
  let model: ScriptedLlmServer | null = null
  let client: CliRpcClient | null = null
  const log = () => { const said = docker('logs', container); return `${said.out}\n${said.err}` }

  try {
    const keepCredential = (token: string) => {
      writeFileSync(credFile, `${token}\n`)
      chmodSync(credFile, 0o644)
    }
    platform = await startFakePlatform({ heartbeatSeconds: 3, onBootstrapReissued: keepCredential })
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const probe = await startScriptedLlmServer({ model: MODEL, script: [], finalReply: '', host: '127.0.0.1', port: 0 })
    const modelUrl = probe.baseUrl
    await probe.close()

    docker('volume', 'create', data)
    const java = BUILD_PRESETS.find(preset => preset.id === 'java')!
    const env = {
      NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: String(rpcPort), NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: String(healthPort),
      NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential', NO_PROXY: '127.0.0.1,localhost', NEXGILE_DEV_ENDPOINT_HOSTS: new URL(modelUrl).host,
      NEXGILE_EGRESS_ALLOWED_DOMAINS: [...java.hosts, ...ANDROID_PRESET.hosts, 'github.com', '*.githubusercontent.com'].join(','),
      ...(isSlow && { NEXGILE_RUNNER_PHONES_ON_TRIAL: 'without-kvm' }),
    }
    const started = docker('run', '-d', '--name', container, '--network', 'host', '--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '4', '--memory', '8192m', '--memory-swap', '8192m', '--pids-limit', '4096', ...(isSlow ? [] : kvmArgs('large')),
      '-v', `${data}:/data`, '-v', `${credDir}:/run/nexgile-cred`, ...(process.env.PHONE_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []),
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGE)
    if (started.code !== 0) throw new Error(started.err.trim())
    await waitFor('the runner', () => fetch(`http://127.0.0.1:${healthPort}/ready`).then(answer => answer.ok, () => false), 60_000, 300)

    client = new CliRpcClient(`ws://127.0.0.1:${rpcPort}`, { token: await platform.mintClientToken({ sub: randomUUID(), role: 'owner', name: 'Olivia Owner' }), requestTimeout: 900_000, connectTimeout: 15_000 })
    await client.connect()
    const workspaceId = ((await client.invoke('workspaces:get')) as Array<{ id: string }>)[0]!.id
    await client.invoke('window:switchWorkspace', workspaceId)
    const olivia = new Member(client)
    const openTerminal = async (name: string) => {
      const { id } = await olivia.call<{ id: string }>('sessions:create', workspaceId, { name, permissionMode: 'allow-all' })
      await olivia.call('terminal:open', id, { cols: 200, rows: 48 })
      return id
    }

    console.log('1. the switch, the licence and what a command sees')
    check((await olivia.call<PhonesState>('phone:state')).status === 'off', 'without the switch there are no phones')
    platform.setHeartbeatAnswer({ enabledFeatures: [PHONE_FEATURE], phones: { licenceAccepted: false } })
    await waitFor('the switch', () => olivia.state?.status === 'licence')
    check((await olivia.refusal('phone:start', 'android-15')).includes('licence'), 'with it none starts until somebody accepted the licence')
    const before = await openTerminal('before the licence')
    check((await olivia.run(before, 'command -v adb; ls -d ~/.android/sdk 2>/dev/null; true')) === '', 'and no command finds the Android tools')
    platform.setHeartbeatAnswer({ enabledFeatures: [PHONE_FEATURE], phones: { licenceAccepted: true } })
    const offered = await waitFor('phones to be offered', () => olivia.state && olivia.state.status !== 'licence' && olivia.state)
    if (!check(offered.status === 'ready', 'once it is accepted a phone can start', offered.reason ?? offered.status)) return 1
    const terminal = await openTerminal('after it')
    check(/no such file/i.test(await olivia.run(terminal, 'ls -l /dev/kvm')), 'no command sees /dev/kvm')

    console.log('2. the project is built in the workspace')
    let at = performance.now()
    docker('cp', join(ROOT, 'infra/dev/fixtures/android-notes'), `${container}:/data/workspace/`)
    docker('exec', '--user', '0:0', container, 'chown', '-R', '10001:10001', PROJECT)
    const jdk = 'mkdir -p ~/.local/jdk && curl -fsSL https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse | tar -xz -C ~/.local/jdk --strip-components 1 && export JAVA_HOME=~/.local/jdk PATH=~/.local/jdk/bin:$PATH && java -version 2>&1 | grep version'
    check((await olivia.run(terminal, jdk, 240_000)).includes('21.'), 'a JDK is fetched', `${seconds(at)} s`)
    at = performance.now()
    const built = await olivia.run(terminal, `cd ${PROJECT} && ./gradlew --no-daemon -q assembleDebug assembleDebugAndroidTest > /tmp/build.log 2>&1; tail -n 12 /tmp/build.log | cut -c1-180; ls ${APK}`, 900_000)
    measured.buildSeconds = seconds(at)
    if (!check(built.endsWith(APK) && !/no such file/i.test(built), 'Gradle fetches the platform and the build tools and builds the app', built.split('\n').slice(-12).join(' | '))) return 1

    console.log('3. a phone starts')
    const watched = async (id: string) => {
      olivia.frame = null
      await olivia.call('phone:watch', id, {})
      await waitFor('a first picture', () => olivia.frame, 20_000 * patience)
      await olivia.call('phone:takeover', id, 'take-over')
      const seen = olivia.frames
      // Home: a touch that shows on every phone
      const swipe = (y: number, action: 'down' | 'move' | 'up') => ({ kind: 'mouse' as const, x: olivia.frame!.width / 2, y: olivia.frame!.height * y, button: 'left' as const, action })
      await olivia.call('phone:input', id, [swipe(0.9, 'down'), swipe(0.7, 'move'), swipe(0.5, 'move'), swipe(0.3, 'move'), swipe(0.3, 'up')])
      await waitFor('the picture after a touch', () => olivia.frames > seen, 20_000 * patience)
    }
    const startOf = async (system: PhoneSystem): Promise<{ id: string; seconds: number }> => {
      const from = performance.now()
      const { id } = (await olivia.call<PhonesState>('phone:start', system)).phones.find(phone => phone.system === system)!
      await waitFor(`${system}`, () => olivia.phone(id)?.status === 'running' || (olivia.state?.ended && olivia.state.phones.length === 0 && Promise.reject(new Error(`it ended: ${olivia.state.ended.reason ?? olivia.state.ended.how}`))), 600_000 * patience, 100)
      await watched(id)
      const took = seconds(from)
      await olivia.call('phone:takeover', id, 'give-back')
      return { id, seconds: took }
    }
    const shoot = (name: string) => { if (pictures && olivia.frame) writeFileSync(join(pictures, `${name}.jpg`), Buffer.from(olivia.frame.data, 'base64')) }

    // The model: one script for each walk
    let connection = ''
    const walk = async (system: PhoneSystem, id: string): Promise<void> => {
      let served!: ScriptedLlmServer
      const steps: ScriptedToolCall[] = []
      const add = (command: (last: string) => string) => {
        const from = steps.length - 1
        const step = { toolPattern: /(^|__)phone_tool$/, arguments: { command: '' } as Record<string, unknown>, before: async () => { step.arguments.command = command(served.toolResult(from) ?? '') } }
        steps.push(step)
      }
      add(() => `install ${APK}; clear ${APP}; open ${APP}; start-film; snapshot`)
      for (const step of WALK) add(last => `${step.does(part => last.split('\n').find(line => line.includes(part))?.match(/@e\d+/)?.[0] ?? `@missing-${part}`)}; wait gone "no-such-text" 400; snapshot`)
      add(() => 'stop-film; language en-US; emulate-media --color-scheme light')
      served = model = await startScriptedLlmServer({ model: MODEL, script: steps, finalReply: 'The walk is done.', host: '127.0.0.1', port: Number(new URL(modelUrl).port), callIdPrefix: system.replace('-', '') })
      if (!connection) {
        const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
        const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
          credential: 'phone-smoke-scripted-model-accepts-any-key', baseUrl: modelUrl, connectionDefaultModel: MODEL, models: [MODEL], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier',
          customEndpoint: { api: 'openai-completions' as const },
        } as Parameters<typeof apiSetupMethodToConnectionSetup>[1], null, new Set()) as { slug: string }
        const made = await olivia.call<{ success: boolean; error?: string }>('settings:setupLlmConnection', setup)
        if (!made.success) throw new Error(`the model's connection was not made: ${made.error}`)
        connection = setup.slug
      }
      const session = await olivia.call<{ id: string }>('sessions:create', workspaceId, { name: `The walk on ${system}`, workingDirectory: PROJECT, permissionMode: 'allow-all', llmConnection: connection })
      let end = ''
      const films: unknown[] = []
      const off = client!.on('session:event', (event: unknown) => {
        const one = event as { type: string; sessionId: string; error?: unknown }
        if (one.sessionId !== session.id) return
        if (JSON.stringify(one).includes('screen-films/')) films.push(one)
        if (one.type === 'complete' || one.type === 'interrupted') end ||= one.type
        if (one.type === 'error' || one.type === 'typed_error') end = `error ${JSON.stringify(one.error)}`
      })
      const from = performance.now()
      await olivia.call('sessions:sendMessage', session.id, 'Walk through the app on a phone and film it.')
      await waitFor('the walk', () => end, 600_000 * patience, 200)
      if (typeof off === 'function') off()
      const answers = steps.map((_, i) => served.toolResult(i) ?? '')
      const wrong = WALK.flatMap(({ shows, hides }, i) => {
        const said = answers[i + 1]!
        return shows.test(said) && !hides?.test(said) && !said.includes('missing') ? [] : [`${i + 1}: ${said.replace(/\s+/g, ' ').slice(0, 400) || 'no answer'}`]
      })
      measured[`${system} walk`] = { steps: WALK.length, right: WALK.length - wrong.length, seconds: seconds(from) }
      check(end === 'complete' && WALK.length - wrong.length >= RIGHT_STEPS, `${PHONE_SYSTEMS[system].name}: at least ${RIGHT_STEPS} of ${WALK.length} steps hit the right part of the screen`, `${WALK.length - wrong.length} in ${seconds(from)} s${end === 'complete' ? '' : `, ${end}`}`)
      for (const line of wrong) console.log(`     ${line}`)
      if (wrong.length > 0) console.log(`     before the walk: ${answers[0]!.replace(/\s+/g, ' ').slice(0, 600)}`)
      const counted = olivia.phone(id)?.walk
      check(counted !== undefined && counted.right >= RIGHT_STEPS, 'and the panel says so', counted ? `${counted.right} of ${counted.steps}` : 'nothing')
      check(films.length > 0, 'the film of it stands in the chat')
      shoot(`${system}-end`)
      await served.close()
    }

    for (const system of Object.keys(PHONE_SYSTEMS) as PhoneSystem[]) {
      const first = await startOf(system)
      measured[`${system} first start, seconds`] = first.seconds
      shoot(`${system}-start`)
      const { memoryBytes } = olivia.phone(first.id)!
      measured[`${system} memory, MB`] = Math.round((memoryBytes ?? 0) / 1024 / 1024)
      await olivia.call('phone:stop', first.id)
      await waitFor('its end', () => olivia.state?.phones.length === 0, 60_000)
      const next = await startOf(system)
      measured[`${system} start to first touch, seconds`] = next.seconds
      check(isSlow || next.seconds < START_SECONDS, `${PHONE_SYSTEMS[system].name}: from the start to the first touch under ${START_SECONDS} s`, `${next.seconds} s; with the tools fetched and a new phone ${first.seconds} s`)

      console.log(`4. an agent walks through the app on ${PHONE_SYSTEMS[system].name}`)
      await walk(system, next.id)

      if (system === 'android-15') {
        console.log("5. the project's own tests, and a server of the workspace")
        at = performance.now()
        const tested = await olivia.run(terminal, `./gradlew --no-daemon -q connectedDebugAndroidTest > /tmp/test.log 2>&1; echo "rc $?"; tail -n 8 /tmp/test.log | cut -c1-180; grep -ho '<testsuite [^>]*' -r app/build/outputs/androidTest-results | cut -c1-200`, 900_000 * patience)
        measured.connectedTestSeconds = seconds(at)
        check(/rc 0/.test(tested) && /tests="2"[^>]*failures="0"|tests="2" failures="0"/.test(tested), 'connectedDebugAndroidTest finds the phone, and both tests pass', tested.replace(/\s+/g, ' ').slice(0, 500))
        await olivia.run(terminal, 'mkdir -p /tmp/served && echo from-the-workspace > /tmp/served/note && (cd /tmp/served && python3 -m http.server 8787 > /dev/null 2>&1 &); sleep 4')
        for (const host of ['10.0.2.2', 'localhost']) {
          const heard = await olivia.run(terminal, `adb shell "printf 'GET /note HTTP/1.0\\r\\n\\r\\n' | nc -w 5 ${host} 8787" | tail -n 1`, 30_000 * patience)
          check(heard.includes('from-the-workspace'), `the phone reaches a server of the workspace at ${host}`, heard.slice(0, 200))
        }
      }
      await olivia.call('phone:stop', next.id)
      await waitFor('its end', () => olivia.state?.phones.length === 0, 60_000)
    }

    console.log('6. the end')
    const left = docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out
    check(!/qemu|emulator|crosvm/.test(left), 'nothing of a phone runs any more')
    const stop = docker('stop', '-t', '30', container)
    check(stop.code === 0 && docker('inspect', '-f', '{{.State.ExitCode}}', container).out.trim() === '0', 'the runner stops with exit code 0')
    check(!log().includes('notes-2026'), 'its log holds nothing that was typed')
  } catch (error) {
    check(false, 'phone-smoke', (error as Error).message)
    console.log(log().split('\n').filter(line => /phone|"level":"(error|fatal)"/.test(line)).slice(-25).map(line => line.replace(/^.*?"event":/, '').slice(0, 600)).join('\n'))
  } finally {
    client?.destroy()
    if (keep) console.log(`kept: ${container}`)
    else {
      docker('rm', '-f', container)
      docker('volume', 'rm', '-f', data)
    }
    await (model as ScriptedLlmServer | null)?.close().catch(() => {})
    await platform?.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  const failed = checks.filter(one => !one.ok).length
  if (json) writeFileSync(json, `${JSON.stringify({ image: IMAGE, at: new Date().toISOString(), failed, checks, measured }, null, 2)}\n`)
  console.log(`phone-smoke: ${checks.length - failed} passed, ${failed} failed ${JSON.stringify(measured)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
