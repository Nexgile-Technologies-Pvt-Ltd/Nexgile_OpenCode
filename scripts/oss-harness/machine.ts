/** Brings up, on one machine, everything a test with an open-source repository needs, and takes it down again. */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { exec } from '../cloud-dev/exec.ts'
import { stackPaths } from '../cloud-dev/paths.ts'
import { livePidFiles } from '../cloud-dev/processes.ts'
import { readPid, readState, spentUsd } from './recorder.ts'

const { repoRoot: ROOT, dataDir: DATA_DIR } = stackPaths()
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const PID_FILE = join(DATA_DIR, 'oss-harness', 'recorder.pid')
const RECORDER_LOG = join(DATA_DIR, 'logs', 'oss-harness.log')
const FREE_GB = 20
/** In a cloud session: the public roots and the certificates of the proxies that open its HTTPS connections. */
const PROXY_CA_BUNDLE = join(homedir(), '.ccr', 'ca-bundle.crt')

/** What a runner image is made of: when none of it changed since the image's commit, the image is still right. */
const IMAGE_SOURCES = ['apps/cloud-runner', 'packages', 'infra/runner', 'infra/Dockerfile.runner', 'bun.lock', 'patches']

export const DEFAULT_BUDGET_USD = 60
export const budgetUsd = (env: Readonly<Record<string, string | undefined>> = process.env): number => {
  const given = Number(env.NEXGILE_OSS_BUDGET_USD)
  return Number.isFinite(given) && given > 0 ? given : DEFAULT_BUDGET_USD
}

const say = (line: string): void => console.log(`oss:harness: ${line}`)
const quiet = (command: string, args: string[]): boolean => spawnSync(command, args, { cwd: ROOT, stdio: 'ignore' }).status === 0

function shown(command: string, args: string[], env: Record<string, string> = {}): void {
  const run = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })
  if (run.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${run.status ?? run.error?.message})`)
}

/** Docker has to run already on a computer of a person's own. In a cloud session, which has it installed but not started, this starts it. */
async function ensureDocker(): Promise<void> {
  if (quiet('docker', ['info'])) return
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || !quiet('which', ['dockerd'])) throw new Error('Docker does not answer: start it first')
  say('starting Docker')
  const log = openSync('/tmp/dockerd.log', 'a')
  spawn('dockerd', [], { detached: true, stdio: ['ignore', log, log] }).unref()
  for (let i = 0; i < 60; i++) {
    if (quiet('docker', ['info'])) return
    await Bun.sleep(1_000)
  }
  throw new Error('Docker did not start within a minute: read /tmp/dockerd.log')
}

/** The commit the image on this machine was built from, whatever changed since. */
function builtFrom(): string | null {
  const inspected = spawnSync('docker', ['image', 'inspect', IMAGE, '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}'], { encoding: 'utf8' })
  const commit = inspected.status === 0 ? inspected.stdout.trim() : ''
  return /^[0-9a-f]{40}$/.test(commit) ? commit : null
}

/** The commit the image was built from, when nothing it is made of changed since; else null. */
function imageCommit(): string | null {
  const commit = builtFrom()
  if (!commit) return null
  return quiet('git', ['diff', '--quiet', commit, '--', ...IMAGE_SOURCES]) ? commit : null
}

/**
 * What the build of the image is given. It takes the code graph engine the repository holds, not the newest published one:
 * that one would change `bun.lock` and `packages/code-graph`, so the image would never count as built from this code, each
 * `up` would build it again, and no `git rebase` would run.
 */
export function imageBuildEnv(env: Readonly<Record<string, string | undefined>>, proxyCa: string | null): Record<string, string> {
  return { ...(env.NXGRAPH_VERSION ? {} : { NXGRAPH_VERSION: 'repository' }), ...(!env.RUNNER_BUILD_CA_FILE && proxyCa ? { RUNNER_BUILD_CA_FILE: proxyCa } : {}) }
}

const PROXY_CA_LABEL = 'nexgile.harness.proxy-ca'
const JAVA_TRUST_STORE = '/etc/ssl/certs/java-cacerts.p12'

/**
 * One more layer on the runner image, for a cloud session only: a proxy opens every HTTPS connection of its containers
 * and signs it with a certificate of its own, so without that certificate a workspace here can download nothing, neither
 * a package nor a tool, where a real one can. Python looks for the list under a name of its own, uv reads the system's list only when
 * told to, and Java has one of its own, so it gets the same certificates as a file.
 */
export const proxyCaDockerfile = (image: string, caHash: string): string => `FROM ${image}
USER 0:0
COPY proxy-ca.crt /tmp/proxy-ca.crt
RUN cat /tmp/proxy-ca.crt >> /etc/ssl/certs/ca-certificates.crt && rm /tmp/proxy-ca.crt \\
 && openssl pkcs12 -export -nokeys -jdktrust anyExtendedKeyUsage -in /etc/ssl/certs/ca-certificates.crt -out ${JAVA_TRUST_STORE} -passout pass:changeit \\
 && chmod 0644 ${JAVA_TRUST_STORE} \\
 && ln -sf certs/ca-certificates.crt /etc/ssl/cert.pem
ENV NODE_USE_SYSTEM_CA=1 UV_NATIVE_TLS=1
ENV JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=${JAVA_TRUST_STORE} -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit"
LABEL ${PROXY_CA_LABEL}=${caHash}
USER 10001:10001
`

function trustProxyCa(): void {
  const file = PROXY_CA_BUNDLE
  if (!existsSync(file)) return
  const ca = readFileSync(file)
  // The layer's own lines count too, so an image with an older one gets the new one
  const caHash = createHash('sha256').update(proxyCaDockerfile(IMAGE, '')).update(ca).digest('hex')
  const has = spawnSync('docker', ['image', 'inspect', IMAGE, '--format', `{{index .Config.Labels "${PROXY_CA_LABEL}"}}`], { encoding: 'utf8' })
  if (has.stdout?.trim() === caHash) return
  say("adding this session's proxy certificate to the runner image")
  const folder = mkdtempSync(join(tmpdir(), 'oss-harness-ca-'))
  try {
    writeFileSync(join(folder, 'proxy-ca.crt'), ca)
    writeFileSync(join(folder, 'Dockerfile'), proxyCaDockerfile(IMAGE, caHash))
    shown('docker', ['build', '--quiet', '--tag', IMAGE, folder])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * Builds the image. When that fails and an older one is there, the stack starts with the older one and says so: the build asks
 * Docker Hub for what it starts from, and Docker Hub refuses a machine at times (403, "Just a moment..."), which is no reason
 * to have no stack. The next `up` builds again, because the image is still older than the code.
 */
export function buildOrKeep(steps: { build: () => void; older: () => string | null; say: (line: string) => void }): 'built' | 'kept' {
  try {
    steps.build()
    return 'built'
  } catch (error) {
    const commit = steps.older()
    if (!commit) throw error
    steps.say(`WARNING: the runner image could not be built (${error instanceof Error ? error.message : String(error)}). Workspaces start with the older one, of commit ${commit.slice(0, 9)}: what changed in apps/cloud-runner and packages since is not in them. Run \`up\` again later`)
    return 'kept'
  }
}

function ensureImage(): void {
  if (!imageCommit()) {
    say(`building the runner image ${IMAGE} (about 5 minutes)`)
    const outcome = buildOrKeep({
      build: () => shown('bash', ['infra/runner/build-image.sh'], imageBuildEnv(process.env, existsSync(PROXY_CA_BUNDLE) ? PROXY_CA_BUNDLE : null)),
      older: builtFrom,
      say,
    })
    // About 15 GB that a cloud session's disk cannot spare; after a failed build they save the next one its time
    if (outcome === 'built') quiet('docker', ['builder', 'prune', '--force'])
  }
  trustProxyCa()
}

const alive = (pid: number | null): pid is number => {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function startRecorder(): void {
  if (alive(readPid(PID_FILE))) return
  mkdirSync(join(DATA_DIR, 'oss-harness'), { recursive: true })
  const log = openSync(RECORDER_LOG, 'a')
  const child = spawn(process.execPath, ['scripts/oss-harness.ts', 'record'], { cwd: ROOT, detached: true, stdio: ['ignore', log, log] })
  writeFileSync(PID_FILE, `${child.pid}\n`)
  child.unref()
}

function stopRecorder(): void {
  const pid = readPid(PID_FILE)
  if (alive(pid)) process.kill(pid)
  rmSync(PID_FILE, { force: true })
}

/**
 * What `up` does about the stack (#1128). `cloud:dev` refuses to start beside services that run, so a stack that runs and
 * answers stays as it is, and one of which a part does not answer is stopped first; its data stays. `cloud:status` asks
 * the services that run, so one that ended (the API after a merge it could not load) is missing from it, not failing.
 */
const NEEDED = ['platform-api', 'web', 'dev-oidc', 'fake-github']
export const stackStep = (stack: { running: readonly string[]; answers: boolean }): 'leave' | 'start' | 'restart' =>
  stack.running.length === 0 ? 'start' : stack.answers && NEEDED.every(id => stack.running.includes(id)) ? 'leave' : 'restart'

async function ensureStack(): Promise<void> {
  const running = (await livePidFiles(stackPaths())).map(service => service.id)
  const step = stackStep({ running, answers: running.length > 0 && quiet('bun', ['run', 'cloud:status']) })
  if (step === 'leave') return say('the stack runs and answers: it stays as it is (bun run oss:harness down first builds the web app again)')
  if (step === 'restart') {
    say('a part of the stack does not answer: stopping it and starting it again')
    shown('bun', ['run', 'cloud:down'])
  }
  shown('bun', ['run', 'cloud:dev', '--detach', '--web=dist', '--gitlab=fake'], { NEXGILE_DEV_RUNNERS: 'provider' })
}

export async function up(): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is not in the environment: add it to the environment of the session, never to a file of the repository')
  const free = statfsSync(ROOT)
  const freeGb = (free.bavail * free.bsize) / 1024 ** 3
  if (freeGb < FREE_GB) say(`only ${Math.round(freeGb)} GB are free, and this needs about ${FREE_GB}: run "docker builder prune --force" or remove what you do not need`)
  await ensureDocker()
  ensureImage()
  await ensureStack()
  startRecorder()
  say(`ready. Next: bun run oss:harness start <dev>`)
}

/** Stops the stack and the workspaces' runners, which `cloud:down` leaves running; their volumes stay, and the next `up` starts them again. */
export async function down(): Promise<void> {
  stopRecorder()
  shown('bun', ['run', 'cloud:down'])
  const listed = spawnSync('docker', ['ps', '--quiet', '--filter', 'label=nexgile.managed=1'], { encoding: 'utf8' })
  const runners = (listed.stdout ?? '').split('\n').filter(Boolean)
  if (runners.length === 0) return
  say(`stopping ${runners.length} runners`)
  quiet('docker', ['stop', '--time', '10', ...runners])
}

export async function machineLines(): Promise<string[]> {
  const state = readState(DATA_DIR)
  const running = await exec(['docker', 'ps', '--filter', 'name=nexgile-runner-', '--format', '{{.Names}}'], { timeoutMs: 10_000 })
  const used = Object.entries(state.spent).filter(([, s]) => s.requests > 0).map(([model, s]) => `${model}: ${s.requests} requests, ${s.failed} failed, ${s.usd.toFixed(2)} USD`)
  return [
    `recorder ${alive(readPid(PID_FILE)) ? 'runs' : 'does not run (bun run oss:harness up)'}, runner image ${imageCommit() ? 'is of this code' : 'is missing or older than this code'}, ${running.stdout.split('\n').filter(Boolean).length} runners`,
    `DeepSeek: ${spentUsd(state).toFixed(2)} of ${budgetUsd()} USD at most${used.length > 0 ? ` (${used.join('; ')})` : ''}`,
  ]
}
