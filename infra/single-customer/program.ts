/**
 * The program of an installation on one machine (CTL-10, docs/cloud/single-customer.md#on-one-machine). `pack.ts` writes it into one file, `installation.js`, and the
 * containers of compose.yaml run it with the Bun of platform-api's image. It lies in the folder of its version, beside the web app, two folders below what the installation says itself:
 *
 *   prepare   makes what is missing in secrets/ and says what is wrong (prepare.ts)
 *   check     asks everybody outside without whom nothing works, and looks at the clock (check.ts)
 *   front     the front door with the company's certificate (front.ts)
 *   answers   whether the front door of this container answers: its health check
 *   migrate   brings the tables of the database to this version
 *   buckets   makes the two buckets for files, and their rules
 *   files-back <time>   after a restore of the database: the files that were there at that time (files.ts)
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { applyBucketPlan, bucketPlan, objectStorageClient } from '../dev/seed/object-storage-buckets.ts'
import { check } from './check.ts'
import { filesBack } from './files.ts'
import { startFront } from './front.ts'
import { problemsWith, type SiteNames } from './names.ts'
import { prepare } from './prepare.ts'

const HERE = dirname(process.argv[1]!)
const INSTALLATION = resolve(HERE, '../..')
/** The migration runner, in platform-api's image. */
const MIGRATE = '/app/packages/db/src/migrate.ts'
const [HTTPS, HTTP] = [443, 80]

const names = (): SiteNames => ({ app: process.env.COWORK_HOST ?? '', frames: process.env.FRAMES_HOST ?? '', storage: process.env.FILES_HOST ?? '', previews: process.env.PREVIEWS_HOST || null })
const given = (name: string): string => readFileSync(`/run/secrets/${name}`, 'utf8').trim()
const say = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), service: 'front', event, ...fields }))

const storage = () => ({
  OBJECT_STORAGE_ENDPOINT: 'http://storage:8333', OBJECT_STORAGE_BUCKET: 'cowork-objects', OBJECT_STORAGE_EXPORTS_BUCKET: 'cowork-exports', OBJECT_STORAGE_ACCESS_KEY_ID: given('storage-key-id'),
  OBJECT_STORAGE_SECRET_ACCESS_KEY: given('storage-key'), PLATFORM_PUBLIC_URL: `https://${process.env.COWORK_HOST}`,
})

async function main(command: string | undefined): Promise<number> {
  switch (command) {
    case 'prepare': {
      const done = prepare(INSTALLATION, names())
      if (done.made.length > 0) console.log(`Made in secrets/: ${done.made.join(', ')}`)
      for (const hint of done.hints) console.log(`Note: ${hint}`)
      if (done.problems.length === 0) console.log('Ready.')
      else console.error(`Not ready yet:\n${done.problems.map((one) => `  - ${one}`).join('\n')}`)
      return done.problems.length === 0 ? 0 : 1
    }
    case 'check': {
      const found = await check(process.env)
      for (const one of found) console.log(`${one.problem === null ? 'ok ' : 'NOT'} ${one.what}${one.where && ` (${one.where})`}${one.problem === null ? '' : `: ${one.problem}`}`)
      return found.every((one) => one.problem === null) ? 0 : 1
    }
    case 'front': {
      const problems = problemsWith(names())
      if (problems.length > 0) {
        console.error(problems.join('\n'))
        return 1
      }
      const front = await startFront({
        web: join(HERE, 'web'), versions: join(HERE, '..'), names: names(), tls: { cert: given('site-certificate'), key: given('site-key') },
        platform: 'platform:8080', storage: 'storage:8333', port: HTTPS, plainPort: HTTP, log: say,
      })
      await new Promise<void>((resolve) => {
        for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => resolve())
      })
      await front.stop()
      return 0
    }
    case 'answers': {
      // the redirect needs no certificate and no name; that the door for TLS is open, a connection says
      const plain = await fetch(`http://127.0.0.1:${HTTP}/`, { redirect: 'manual', signal: AbortSignal.timeout(3_000) }).then((answer) => answer.status === 308, () => false)
      const isOpen = await Bun.connect({ hostname: '127.0.0.1', port: HTTPS, socket: { data() {}, open: (socket) => void socket.end() } }).then(() => true, () => false)
      return plain && isOpen ? 0 : 1
    }
    case 'migrate': {
      const child = Bun.spawn(['bun', MIGRATE, 'up'], { env: { ...process.env, DATABASE_URL: given('database-migrator') }, stdio: ['ignore', 'inherit', 'inherit'] })
      return child.exited
    }
    case 'buckets': {
      const env = storage()
      const { created } = await applyBucketPlan(objectStorageClient(env), bucketPlan(env), (line) => console.log(line), env.OBJECT_STORAGE_ENDPOINT)
      console.log(created.length > 0 ? `Made: ${created.join(', ')}` : 'Both buckets are there.')
      return 0
    }
    case 'files-back': {
      // the same words as `restore` takes: UTC unless it says another zone
      const said = process.argv[3] ?? ''
      const time = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(said) ? said : `${said.replace(' ', 'T')}Z`)
      if (Number.isNaN(time)) {
        console.error(`files-back '<time>': "${said}" is no time, such as '2027-01-01 09:30'`)
        return 2
      }
      const env = storage()
      const { looked, back } = await filesBack(objectStorageClient(env), env.OBJECT_STORAGE_BUCKET, time)
      console.log(`${back} of ${looked} files are as they were at ${new Date(time).toISOString()} again.`)
      return 0
    }
    default:
      console.error('installation.js prepare | check | front | answers | migrate | buckets | files-back <time>')
      return 2
  }
}

process.exit(await main(process.argv[2]))
