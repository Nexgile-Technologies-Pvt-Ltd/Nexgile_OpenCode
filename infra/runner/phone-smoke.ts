#!/usr/bin/env bun
/**
 * MCH-8's end-to-end check of phones against the runner image in `platform` mode, with Google's real emulator:
 *
 *   bun run runner:image
 *   bun infra/runner/phone-smoke.ts [--kills <number>] [--pictures <folder>] [--json <file>] [--without-kvm | --made-up] [--only <system>] [--archives <folder> --built <folder>] [--port <number>] [--keep]
 *
 * It needs a machine with `/dev/kvm` (the workflow "Phone apps" runs it on GitHub's Linux machines), 25 GB of free disk and the way to Google's, Gradle's and
 * GitHub's servers. `--without-kvm` tries the same without virtualisation, which takes an hour and proves only that it works. `--made-up` has the made-up phones
 * of `infra/dev/fake-android` instead, on any machine, and does the parts 1 and 6 alone. `--only android-15` leaves the other system out.
 *
 * Where the workspace has no way out: `--archives` is a folder with Google's archives under their own names (`apps/cloud-runner/src/phone/version.ts`), which the
 * runner then fetches from there as from a company's own mirror, and `--built` the fixture where somebody built `assembleDebug assembleDebugAndroidTest` before. Its
 * tests are then started with `adb shell am instrument`.
 *
 * It starts, on this host, RUN-01's fake platform, a scripted model and the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) as a workspace of the
 * size `large` with RUN-09's security profile and `/dev/kvm` as the Docker provider passes it on. Then:
 *
 * 1. Until somebody accepted the licence no phone is offered, and no command finds the Android tools. Commands never see `/dev/kvm`.
 * 2. The app of `infra/dev/fixtures/android-notes` is built in a terminal of the workspace, with the hosts of the presets "Java and Kotlin" and "Android" and no others.
 * 3. A phone starts: the first time with the tools fetched, then again. From the start to the first touch that shows, once the tools are there: under 60 s.
 * 4. An agent (scripted) walks through the app in 25 steps with `phone_tool`, on both systems: at least 24 hit the right part of the screen. It films the walk.
 * 5. The project's own tests (`connectedDebugAndroidTest`) run against the phone, and an app reaches a server of the workspace at 10.0.2.2 and at localhost.
 * 6. A phone ends and starts again at once. The runner is killed (`--kills`, usually 3 times) at a random moment: while the tools come, while the phone starts,
 *    while the app is installed or while notes are written. Each time a phone starts again, and it has every note once whose "Saved" was seen.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { kvmArgs } from '../../apps/platform-api/src/modules/runners/providers/docker-kvm.ts'
import { ANDROID_PRESET, BUILD_PRESETS } from '../../apps/web/src/settings/pages/network-model.ts'
import { isAndroid, PHONE_FEATURE, PHONE_SYSTEMS, type BrowserPanelFrame, type PhonesState, type PhoneState, type PhoneSystem } from '../../packages/protocol/src/index.ts'
import { LAYERS_PATH, layerFiles } from '../dev/layer-files.ts'
import { commandOutput } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const MODEL = 'phone-smoke-model'
const APP = 'test.notes'
const PROJECT = '/data/workspace/android-notes'
const APK = `${PROJECT}/app/build/outputs/apk/debug/app-debug.apk`
const TEST_APK = `${PROJECT}/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk`
/** Once the tools are there (#2333, "Evaluation criteria"). */
const START_SECONDS = 60
const RIGHT_STEPS = 24

const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
const pictures = option('--pictures')
const json = option('--json')
const keep = process.argv.includes('--keep')
const kills = Number(option('--kills') ?? 3)
/** Of the first of three: another run beside this one needs others. */
const port = Number(option('--port') ?? 9150)
const isSlow = process.argv.includes('--without-kvm')
const isMadeUp = process.argv.includes('--made-up')
const only = option('--only')
const archives = option('--archives')
const builtProject = option('--built')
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
  act('back', /Your notes/),
  act('turn', /Your notes/),
  // An empty one: the form of a note that is there already would mean that the touch landed on another place
  { ...press('#add', /#title/), hides: /value="(Milk|Shopping list|Call the plumber|Ideas for spring)"/ },
  act('turn', /#title/),
  fill('#title', 'Bread & butter'),
  act('network-state offline', /#save/),
  press('#save', /No network/),
  act('network-state online; emulate-media --color-scheme dark', /Your notes/),
  // Android starts again for it, and this app asks for the sign-in when it starts
  act('language de-DE', /ANMELDEN/),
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
  const [rpcPort, healthPort, mirrorPort] = [port, port + 1, port + 2]
  const measured: Record<string, unknown> = {}
  let platform: FakePlatform | null = null
  let model: ScriptedLlmServer | null = null
  let mirror: Server | null = null
  let client: CliRpcClient | null = null
  const log = () => { const said = docker('logs', container); return `${said.out}\n${said.err}` }

  try {
    const keepCredential = (token: string) => {
      writeFileSync(credFile, `${token}\n`)
      chmodSync(credFile, 0o644)
    }
    platform = await startFakePlatform({ heartbeatSeconds: 5, onBootstrapReissued: keepCredential })
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const probe = await startScriptedLlmServer({ model: MODEL, script: [], finalReply: '', host: '127.0.0.1', port: 0 })
    const modelUrl = probe.baseUrl
    await probe.close()

    if (isMadeUp) {
      const files = layerFiles(join(work, 'layers'))
      mirror = createServer((req, res) => { void files(req.url ?? '', res) })
      await new Promise<void>(done => mirror!.listen(mirrorPort, '127.0.0.1', done))
    }

    if (archives) {
      mirror = createServer((req, res) => {
        const file = join(archives, basename(req.url ?? ''))
        if (!existsSync(file)) return void res.writeHead(404).end()
        res.writeHead(200, { 'content-length': statSync(file).size })
        createReadStream(file).pipe(res)
      })
      await new Promise<void>(done => mirror!.listen(mirrorPort, '127.0.0.1', done))
    }

    docker('volume', 'create', data)
    const java = BUILD_PRESETS.find(preset => preset.id === 'java')!
    const env = {
      NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: String(rpcPort), NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: String(healthPort),
      NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential', NO_PROXY: '127.0.0.1,localhost', NEXGILE_DEV_ENDPOINT_HOSTS: new URL(modelUrl).host,
      NEXGILE_EGRESS_ALLOWED_DOMAINS: [...java.hosts, ...ANDROID_PRESET.hosts, 'github.com', '*.githubusercontent.com'].join(','),
      ...(isSlow && { NEXGILE_RUNNER_PHONES_ON_TRIAL: 'without-kvm' }),
      ...(archives && { NEXGILE_RUNNER_LAYERS_URL: `http://127.0.0.1:${mirrorPort}` }),
      ...(isMadeUp && { NEXGILE_RUNNER_PHONES_ON_TRIAL: 'made-up', NEXGILE_RUNNER_LAYERS_URL: `http://127.0.0.1:${mirrorPort}${LAYERS_PATH}` }),
    }
    const started = docker('run', '-d', '--name', container, '--network', 'host', '--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '4', '--memory', '8192m', '--memory-swap', '8192m', '--pids-limit', '4096', ...(isSlow || isMadeUp ? [] : kvmArgs('large')),
      '-v', `${data}:/data`, '-v', `${credDir}:/run/nexgile-cred`, ...(process.env.PHONE_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? []),
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGE)
    if (started.code !== 0) throw new Error(started.err.trim())
    const sub = randomUUID()
    let workspaceId = ''
    /** The runner answers, and she has the page open. */
    const connect = async (): Promise<Member> => {
      await waitFor('the runner', () => {
        // As the platform does. One that is killed within two seconds of its start and started again at once takes its own lock for that of another, and ends
        if (docker('inspect', '-f', '{{.State.Running}}', container).out.trim() === 'false') docker('start', container)
        return fetch(`http://127.0.0.1:${healthPort}/ready`).then(answer => answer.ok, () => false)
      }, 60_000, 250)
      client = new CliRpcClient(`ws://127.0.0.1:${rpcPort}`, { token: await platform!.mintClientToken({ sub, role: 'owner', name: 'Olivia Owner' }), requestTimeout: 900_000, connectTimeout: 15_000 })
      await client.connect()
      workspaceId = ((await client.invoke('workspaces:get')) as Array<{ id: string }>)[0]!.id
      await client.invoke('window:switchWorkspace', workspaceId)
      return new Member(client)
    }
    let olivia = await connect()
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
    const accept = async () => {
      platform!.setHeartbeatAnswer({ enabledFeatures: [PHONE_FEATURE], phones: { licenceAccepted: true } })
      return waitFor('phones to be offered', () => olivia.state && olivia.state.status !== 'licence' && olivia.state)
    }
    // Every command may write where the tools come: a link there is no way into the runner's own files
    await olivia.run(before, 'ln -s /data/config ~/.android/sdk')
    const offered = await accept()
    if (!check(offered.status === 'ready', 'once it is accepted a phone can start', offered.reason ?? offered.status)) return 1
    check(docker('exec', container, 'sh', '-c', 'ls -d /data/config/licenses /data/config/platform-tools').out === '' && log().includes('"phone.tools_refused"'), 'a link that a command put in the place of their folder leads the runner nowhere')
    await olivia.run(before, 'rm ~/.android/sdk')
    platform.setHeartbeatAnswer({ enabledFeatures: [PHONE_FEATURE], phones: { licenceAccepted: false } })
    await waitFor('the licence to be taken back', () => olivia.state?.status === 'licence')
    await accept()
    check((await olivia.run(before, 'grep -c . ~/.android/sdk/licenses/android-sdk-license')) === '1', 'and without it the licence is there for every build')
    const terminal = await openTerminal('after it')
    check(/no such file/i.test(await olivia.run(terminal, 'ls -l /dev/kvm')), 'no command sees /dev/kvm')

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

    if (!isMadeUp) {
      console.log('2. the project is built in the workspace')
      let at = performance.now()
      // Not `docker cp`: its files are root's, and root in this container has no right to give them to the runner
      const project = builtProject ?? join(ROOT, 'infra/dev/fixtures/android-notes')
      const copied = spawnSync('bash', ['-c', 'set -o pipefail; tar -C "$1" -c "$2" | docker exec -i "$3" tar -x -C /data/workspace', 'copy', dirname(project), basename(project), container], { encoding: 'utf8' })
      if (copied.status !== 0) throw new Error(`the project was not copied: ${copied.stderr.trim()}`)
      if (builtProject) await olivia.run(terminal, `cd ${PROJECT}`)
      if (!builtProject) {
        const jdk = 'mkdir -p ~/.local/jdk && curl -fsSL https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse | tar -xz -C ~/.local/jdk --strip-components 1 && export JAVA_HOME=~/.local/jdk PATH=~/.local/jdk/bin:$PATH && java -version 2>&1 | grep version'
        check((await olivia.run(terminal, jdk, 240_000)).includes('21.'), 'a JDK is fetched', `${seconds(at)} s`)
        at = performance.now()
        const built = await olivia.run(terminal, `cd ${PROJECT} && ./gradlew --no-daemon -q assembleDebug assembleDebugAndroidTest > /tmp/build.log 2>&1; tail -n 12 /tmp/build.log | cut -c1-180; ls ${APK}`, 900_000)
        measured.buildSeconds = seconds(at)
        if (!check(built.endsWith(APK) && !/no such file/i.test(built), 'Gradle fetches the platform and the build tools and builds the app', built.split('\n').slice(-12).join(' | '))) return 1
      }

      console.log('3. a phone starts')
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

      for (const system of (Object.keys(PHONE_SYSTEMS) as PhoneSystem[]).filter(one => isAndroid(one) && (!only || one === only))) {
        const first = await startOf(system)
        measured[`${system} first start, seconds`] = first.seconds
        shoot(`${system}-start`)
        // Counted a few seconds after it runs
        const memoryBytes = await waitFor('its memory', () => olivia.phone(first.id)?.memoryBytes, 60_000 * patience).catch(() => undefined)
        measured[`${system} memory, MB`] = Math.round((memoryBytes ?? 0) / 1024 / 1024)
        await olivia.call('phone:stop', first.id)
        await waitFor('its end', () => olivia.state?.phones.length === 0, 60_000)
        const next = await startOf(system)
        measured[`${system} start to first touch, seconds`] = next.seconds
        check(isSlow || next.seconds < START_SECONDS, `${PHONE_SYSTEMS[system].name}: from the start to the first touch under ${START_SECONDS} s`, `${next.seconds} s; with the tools fetched and a new phone ${first.seconds} s`)

        // Words for whoever reads why one of the later checks failed
        const wayOfThePhone = async (when: string) => console.log(`     its network ${when}: ${(await olivia.run(terminal, 'adb shell "ip route show table all | grep -v fe80 | head -n 8; dumpsys connectivity | grep -i \'default network:\' | head -n 2; cmd wifi status | head -n 4; cmd wifi list-networks; dumpsys wifi 2> /dev/null | grep -m 2 -E \'NETWORK_SELECTION_(ENABLED|[A-Z]*DISABLED)|mNetworkSelectionDisableReason\'; settings get global mobile_data"', 60_000 * patience)).replace(/\s+/g, ' ').slice(0, 1_400)}`)
        at = performance.now()
        const joined = await waitFor('its network', async () => (await olivia.run(terminal, 'adb shell ip route get 10.0.2.2 > /dev/null 2>&1 && echo joined', 60_000 * patience)).includes('joined'), 120_000, 1_000).then(() => true, () => false)
        measured[`${system} network after the start, seconds`] = seconds(at)
        check(joined, 'the phone has its network', `${seconds(at)} s after its start`)
        if (!joined) await wayOfThePhone('after its start')
        console.log(`4. an agent walks through the app on ${PHONE_SYSTEMS[system].name}`)
        await walk(system, next.id)

        if (system === 'android-15') {
          console.log("5. the project's own tests, and a server of the workspace")
          at = performance.now()
          const tested = await olivia.run(terminal, builtProject
            ? `adb install -r -t ${TEST_APK} > /tmp/test.log 2>&1; adb shell am instrument -w ${APP}.test/androidx.test.runner.AndroidJUnitRunner 2>&1 | tail -n 12 | cut -c1-180`
            : `./gradlew --no-daemon -q connectedDebugAndroidTest > /tmp/test.log 2>&1; echo "rc $?"; tail -n 8 /tmp/test.log | cut -c1-180; grep -ho '<testsuite [^>]*' -r app/build/outputs/androidTest-results | cut -c1-200`, 900_000 * patience)
          measured.testSeconds = seconds(at)
          check(builtProject ? /OK \(2 tests\)/.test(tested) : /rc 0/.test(tested) && /tests="2"[^>]*failures="0"|tests="2" failures="0"/.test(tested),
            `${builtProject ? 'the runner of the tests on the phone' : 'connectedDebugAndroidTest'} finds the app, and both tests pass`, tested.replace(/\s+/g, ' ').slice(0, 500))
          await olivia.run(terminal, 'mkdir -p /tmp/served && echo from-the-workspace > /tmp/served/note && (cd /tmp/served && python3 -m http.server 8787 > /dev/null 2>&1 &); sleep 4')
          await wayOfThePhone('after the walk')
          // At localhost it is the phone's own, until somebody leads a port of it here
          await olivia.run(terminal, 'adb reverse tcp:8787 tcp:8787', 30_000 * patience)
          for (const host of ['10.0.2.2', 'localhost']) {
            // What it says stays open until the answer is there: adb ends both ways of a connection with the first that ends
            const heard = await olivia.run(terminal, `adb shell "(printf 'GET /note HTTP/1.0\\r\\n\\r\\n'; sleep 3) | nc -w 5 ${host} 8787" | tail -n 1`, 30_000 * patience)
            check(heard.includes('from-the-workspace'), `the phone reaches a server of the workspace at ${host}`, heard.slice(0, 200))
          }
        }
        await olivia.call('phone:stop', next.id)
        await waitFor('its end', () => olivia.state?.phones.length === 0, 60_000)
      }

    }

    console.log('6. it ends and starts again, and it dies')
    if (isMadeUp) writeFileSync(join(work, 'notes.apk'), JSON.stringify({ package: APP, label: 'Notes' }))
    const apk = isMadeUp ? '/data/workspace/notes.apk' : APK
    if (isMadeUp) docker('cp', join(work, 'notes.apk'), `${container}:${apk}`)
    /** The parts of its screen, by their id or their words; the middle of each. */
    const partsOf = async (terminal: string) => [...(await olivia.run(terminal, "adb shell 'uiautomator dump /data/local/tmp/smoke.xml > /dev/null; cat /data/local/tmp/smoke.xml' 2> /dev/null | sed 's/<node/\\n<node/g' | grep -o ' text=.*'", 60_000 * patience)).matchAll(/ text="([^"]*)" resource-id="([^"]*)".*? bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
      .map(([, text = '', id = '', ...box]) => { const [left, top, right, bottom] = box.map(Number) as [number, number, number, number]; return { text, id: id.split('/').at(-1)!, x: (left + right) / 2, y: (top + bottom) / 2 } })
    const partOf = (terminal: string, name: string) => waitFor(`"${name}" on the phone`, async () => (await partsOf(terminal)).find(({ id, text }) => id === name || text === name), 60_000 * patience, 300)
    const tap = async (terminal: string, name: string, before = () => undefined as void) => {
      const { x, y } = await partOf(terminal, name)
      before()
      const id = olivia.state!.phones[0]!.id
      await olivia.call('phone:input', id, (['down', 'up'] as const).map(action => ({ kind: 'mouse' as const, x, y, button: 'left' as const, action })))
    }
    const type = (text: string) => olivia.call('phone:input', olivia.state!.phones[0]!.id, [{ kind: 'text', text }])
    /** The app is on the phone and shows its notes. */
    const openNotes = async (terminal: string) => {
      const installed = await olivia.run(terminal, `adb shell pm list packages ${APP} 2> /dev/null | grep -c ${APP}`, 60_000)
      if (installed !== '1') await olivia.run(terminal, `adb install -r ${apk}`, 180_000 * patience)
      await olivia.run(terminal, `adb shell am start -n ${APP}/.MainActivity`, 60_000)
      await olivia.call('phone:takeover', olivia.state!.phones[0]!.id, 'take-over')
      const first = await waitFor('the app', async () => (await partsOf(terminal)).find(({ id }) => id === 'sign_in' || id === 'add' || id === 'save')?.id, 60_000 * patience, 300)
      if (first === 'save') await tap(terminal, 'close')
      if (first !== 'sign_in') return installed === '1'
      for (const [field, text] of [['email', 'mia@notes.test'], ['password', 'notes-2026']] as const) {
        const { x, y, text: there } = await partOf(terminal, field)
        await olivia.call('phone:input', olivia.state!.phones[0]!.id, (['down', 'up'] as const).map(action => ({ kind: 'mouse' as const, x, y, button: 'left' as const, action })))
        if (!there || /^(Email|Password)$/.test(there)) await type(text)
      }
      await tap(terminal, 'sign_in')
      await partOf(terminal, 'add')
      return installed === '1'
    }
    /** All notes that the app keeps, also those below the end of the screen; not the title that was typed last, which stays in its field. */
    const notesOn = async (terminal: string): Promise<string[]> => {
      if (isMadeUp) {
        const apps = JSON.parse(docker('exec', container, 'cat', '/data/.phones/home/avd/phone-1-android-15.avd/made-up.json').out) as Array<[string, { state: { notes: string[] } }]>
        return new Map(apps).get(APP)!.state.notes.filter(note => /^Note \d+$/.test(note))
      }
      return (await olivia.run(terminal, `adb shell run-as ${APP} cat shared_prefs/notes.xml`, 60_000 * patience)).match(/Note \d+/g) ?? []
    }

    const once = await startOf('android-15')
    await olivia.call('phone:stop', once.id)
    const twice = await startOf('android-15').catch((error: Error) => error.message)
    check(typeof twice !== 'string', 'a phone that was ended starts again at once', typeof twice === 'string' ? twice : `${twice.seconds} s`)
    const wrong: string[] = []
    const saved: string[] = []
    let work6 = await openTerminal('notes')
    let wasThere = await openNotes(work6)
    const round = performance.now()
    for (let i = 1; i <= kills; i++) {
      const lastSaved = saved.length
      let isKilled = false
      const terminal = work6
      // Whoever wrote is gone with the runner: a step that waited does not go on after the next start
      const alive = () => { if (isKilled) throw new Error('killed') }
      const writing = (async () => {
        for (let n = 1; ; n++) {
          const note = `Note ${i * 100 + n}`
          await tap(terminal, 'add', alive)
          await tap(terminal, 'title', alive)
          await type(note)
          await tap(terminal, 'save', alive)
          await partOf(terminal, 'Saved')
          alive()
          saved.push(note)
        }
      })().catch((error: Error) => { if (!isKilled) wrong.push(`before kill ${i}: ${error.message}`) })
      // Without a note that was saved nothing could be lost: the first one is waited for, then it is killed in the middle of whatever it does
      if (i === 1) await waitFor('a first note that was saved', () => saved.length > 0 || wrong.length > 0, 90_000 * patience).catch((error: Error) => wrong.push(error.message))
      await sleep(Math.random() * (isMadeUp ? 15_000 : 40_000))
      isKilled = true
      docker('kill', container)
      client!.destroy()
      await Promise.race([writing, sleep(2_000)])
      // Every third time it is killed again while the phone starts
      for (let again = i % 3 === 0 ? 1 : 0; again >= 0; again--) {
        docker('start', container)
        olivia = await connect()
        await waitFor('phones to be offered', async () => (olivia.state = await olivia.call<PhonesState>('phone:state')).status === 'ready', 60_000, 200)
        if (again === 0) break
        await olivia.call('phone:start', 'android-15')
        await sleep(Math.random() * (isMadeUp ? 5_000 : 40_000))
        docker('kill', container)
        client!.destroy()
      }
      try {
        await startOf('android-15')
        work6 = await openTerminal(`after kill ${i}`)
        wasThere = await openNotes(work6)
        const there = await notesOn(work6)
        const [lost, double] = [saved.filter(note => !there.includes(note)), there.filter((note, at) => there.indexOf(note) !== at)]
        if (!wasThere || lost.length > 0 || double.length > 0) wrong.push(`kill ${i}: ${wasThere ? '' : 'the app was gone; '}lost ${lost.join(', ') || 'nothing'}, twice ${double.join(', ') || 'nothing'}`)
        if (kills > 3) console.log(`  kill ${i}: ${saved.length - lastSaved} notes saved before it, ${there.length} there`)
      } catch (error) {
        wrong.push(`kill ${i}: ${(error as Error).message}`)
        break
      }
    }
    measured.kills = { kills, wrong: wrong.length, saved: saved.length, seconds: seconds(round) }
    check(wrong.length === 0 && (kills === 0 || saved.length > 0), `the runner is killed ${kills} times: a phone starts again each time, with the app and every note that was saved, once`, wrong.join(' | ') || `${saved.length} notes`)
    for (const { id } of olivia.state?.phones ?? []) await olivia.call('phone:stop', id)
    await waitFor('its end', () => olivia.state?.phones.length === 0, 60_000)

    console.log('7. the end')
    // The panel says at once that it ended; its programs put away what they keep first
    const ended = performance.now()
    const left = () => docker('exec', container, 'sh', '-c', 'cat /proc/[0-9]*/comm').out.split('\n').filter(name => /qemu|emulator|crosvm|netsim/.test(name))
    const areGone = await waitFor('its programs to end', () => left().length === 0, 20_000 * patience, 250).then(() => true, () => false)
    check(areGone, 'nothing of a phone runs any more', areGone ? `${seconds(ended)} s after the panel said so` : left().join(', '))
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
    mirror?.close()
    rmSync(work, { recursive: true, force: true })
  }
  const failed = checks.filter(one => !one.ok).length
  if (json) writeFileSync(json, `${JSON.stringify({ image: IMAGE, at: new Date().toISOString(), failed, checks, measured }, null, 2)}\n`)
  console.log(`phone-smoke: ${checks.length - failed} passed, ${failed} failed ${JSON.stringify(measured)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
