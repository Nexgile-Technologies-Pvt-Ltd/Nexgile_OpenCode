/**
 * A MongoDB for tests: the one of `TEST_MONGODB_URL` on your own machine (`mongodb://root:…@localhost:27017/?ca=/…/ca.pem`, with the folder of
 * `makeCertificates`), or a container that this file starts and stops. It is a set of one machine, `rs0`, whose accounts have passwords, and it takes a
 * connection in the open as well as an encrypted one. It needs Docker, so only files that end in `.container.ts` use it.
 */
import { randomBytes } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { MongoClient } from 'mongodb'
import { makeCertificates } from './databases.ts'

export const REPLICA_SET = 'rs0'

export interface TestMongo {
  host: string
  port: number
  user: string
  password: string
  certificates: string
  /** Somebody who may do everything. */
  admin: MongoClient
  stop(): Promise<void>
}

/** The oldest version that a connection takes, and the newest one with `TEST_MONGODB_IMAGE=mongo:8`. */
const IMAGE = 'mongo:4.4'
const STARTED_WITHIN_MS = 120_000

export async function startMongo(): Promise<TestMongo> {
  const given = process.env.TEST_MONGODB_URL
  if (given) {
    const url = new URL(given)
    const server = { host: url.hostname, port: Number(url.port || 27_017), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), certificates: dirname(url.searchParams.get('ca')!) }
    const admin = await openAdmin(server)
    return { ...server, admin, stop: () => admin.close() }
  }
  const server = { host: 'localhost', port: await freePort(), user: 'root', password: `Px9${randomBytes(12).toString('hex')}`, certificates: await makeCertificates() }
  const { certificates, port } = server
  await writeFile(join(certificates, 'both.pem'), (await Bun.file(join(certificates, 'server.pem')).text()) + (await Bun.file(join(certificates, 'server.key')).text()))
  await writeFile(join(certificates, 'set.key'), randomBytes(48).toString('base64'))
  await run('chmod', '-R', 'a+rX', certificates)
  // the machines of a set know each other by a key, which nobody else on the machine may read
  const start = `install -o mongodb -m 400 /certs/set.key /tmp/set.key && exec docker-entrypoint.sh mongod --port ${port} --bind_ip_all --replSet ${REPLICA_SET} --keyFile /tmp/set.key --tlsMode preferTLS --tlsCertificateKeyFile /certs/both.pem --tlsCAFile /certs/ca.pem --tlsAllowConnectionsWithoutCertificates --setParameter authenticationMechanisms=SCRAM-SHA-1,SCRAM-SHA-256,MONGODB-X509`
  // the set names its machine with this port, so it has to be the same one inside
  const id = await run('docker', 'run', '-d', '--rm', '-e', `MONGO_INITDB_ROOT_USERNAME=${server.user}`, '-e', `MONGO_INITDB_ROOT_PASSWORD=${server.password}`, '-v', `${certificates}:/certs:ro`, '-p', `127.0.0.1:${port}:${port}`, '--entrypoint', 'bash', process.env.TEST_MONGODB_IMAGE || IMAGE, '-c', start)
  const stop = async () => {
    await run('docker', 'stop', '--time', '1', id)
    await rm(certificates, { recursive: true, force: true })
  }
  try {
    const admin = await openAdmin(server)
    return { ...server, admin, stop: async () => { await admin.close(); await stop() } }
  } catch (error) {
    await stop()
    throw error
  }
}

/** The image starts its server twice, and the first one takes no connection from outside. */
async function openAdmin({ host, port, user, password }: Pick<TestMongo, 'host' | 'port' | 'user' | 'password'>): Promise<MongoClient> {
  for (const end = Date.now() + STARTED_WITHIN_MS; ; await Bun.sleep(500)) {
    const client = new MongoClient(`mongodb://${host}:${port}/?directConnection=true`, { auth: { username: user, password }, serverSelectionTimeoutMS: 2_000 })
    try {
      const admin = client.db('admin')
      await admin.command({ ping: 1 })
      const { isWritablePrimary } = await admin.command({ hello: 1 })
      if (isWritablePrimary) return client
      await admin.command({ replSetInitiate: { _id: REPLICA_SET, members: [{ _id: 0, host: `${host}:${port}` }] } }).catch((error: { codeName?: string }) => { if (error.codeName !== 'AlreadyInitialized') throw error })
      throw new Error('The set has no leader yet.')
    } catch (error) {
      await client.close()
      if (Date.now() > end) throw error
    }
  }
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject)
    server.listen(0, '127.0.0.1', () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)) })
  })

async function run(program: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn([program, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`${program} ${args[0]} ended with ${code}: ${err.trim()}`)
  return out.trim()
}
