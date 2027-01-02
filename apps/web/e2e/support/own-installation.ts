/**
 * An installation for one customer (CTL-10) beside the stack, set up from nothing as docs/cloud/single-customer.md says: a database of its own in the
 * stack's PostgreSQL with every migration, a platform-api with `PLATFORM_SINGLE_ORG=1` and the built web app, each on a free port. People sign in at
 * the stack's made-up sign-in service, which stands for the one of the company. It ends, database and all, with `stop()`.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { stackSetting } from './admin.ts'
import { REPO_ROOT } from './people.ts'

const run = promisify(execFile)
const ENV_FILE = `--env-file=${join(REPO_ROOT, 'infra', '.env.local')}`

/** The web app that a deployment serves (`bun run web:build`, `cloud:dev --web=dist`). */
export const hasBuiltWebApp = (): boolean => existsSync(join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html'))

export interface OwnInstallation {
  url: string
  /** `bun run admin …` of this installation: what it printed, and how it ended. */
  admin(...args: string[]): Promise<{ code: number; out: string }>
  stop(): Promise<void>
}

async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    const server = createServer().once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })))
  const ports = servers.map((server) => (server.address() as { port: number }).port)
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return ports
}

const ended = (child: ChildProcess) => new Promise<void>((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve()
  child.once('exit', () => resolve())
  child.kill('SIGTERM')
})

export async function startInstallation(): Promise<OwnInstallation> {
  const database = `own_${randomBytes(6).toString('hex')}`
  const admin = stackSetting('TEST_DATABASE_URL')!.replace('${NEXGILE_DEV_PG_PORT}', process.env.NEXGILE_DEV_PG_PORT || stackSetting('NEXGILE_DEV_PG_PORT')!)
  const [api, internal, web] = await freePorts(3) as [number, number, number]
  const url = `http://localhost:${web}`
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NEXGILE_REPO_ROOT: REPO_ROOT,
    DATABASE_URL: admin.replace(/\/postgres$/, `/${database}`),
    DATABASE_POOL_MAX: '4',
    // as infra/tofu/envs/customer-aws/tests/settings.json has them
    PLATFORM_SINGLE_ORG: '1',
    PLATFORM_EMAIL_SIGNIN: '0',
    PLATFORM_PORT: String(api),
    PLATFORM_INTERNAL_PORT: String(internal),
    PLATFORM_PUBLIC_URL: url,
    RUNNER_PROVIDER: 'none',
  }
  const said: string[] = []
  const children: ChildProcess[] = []
  const start = (args: string[], cwd: string, more: NodeJS.ProcessEnv = {}) => {
    const child = spawn('bun', [ENV_FILE, ...args], { cwd, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text: Buffer) => { said.push(String(text)); if (said.length > 400) said.shift() })
    children.push(child)
  }
  const bun = (args: string[], cwd: string, more: NodeJS.ProcessEnv = {}) => run('bun', [ENV_FILE, ...args], { cwd, env: { ...env, ...more }, timeout: 120_000 })
  const stop = async () => {
    await Promise.all(children.map(ended))
    await bun(['-e', `const sql = new Bun.SQL(process.env.ADMIN, { max: 1 }); await sql.unsafe('drop database if exists "${database}" with (force)'); await sql.end()`], REPO_ROOT, { ADMIN: admin })
  }
  try {
    await bun(['packages/db/src/migrate.ts', 'up'], REPO_ROOT)
    start(['src/index.ts'], join(REPO_ROOT, 'apps', 'platform-api'))
    // without the site of the frames, whose address is part of the build
    start(['-e', `const { startServeDist } = await import('./apps/web/scripts/serve-dist.ts'); startServeDist({ port: ${web}, framesDir: null, platformUrl: 'http://127.0.0.1:${api}' })`], REPO_ROOT)
    for (const until = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 250))) {
      const answer = await fetch(`http://127.0.0.1:${api}/api/v1/auth/methods`).catch(() => null)
      if (answer?.ok) break
      if (Date.now() > until || children.some((child) => child.exitCode !== null)) throw new Error(`the installation did not start:\n${said.join('').slice(-3000)}`)
    }
  } catch (error) {
    await stop().catch(() => {})
    throw error
  }
  return {
    url,
    stop,
    admin: (...args) => run('bun', [ENV_FILE, 'src/admin/cli.ts', ...args], { cwd: join(REPO_ROOT, 'apps', 'platform-api'), env, timeout: 60_000 }).then(
      ({ stdout }) => ({ code: 0, out: stdout }),
      (error: { code?: number; stdout?: string; stderr?: string }) => ({ code: error.code ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` }),
    ),
  }
}
