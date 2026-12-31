/**
 * Hosted Runtimes for real work in a cluster of Kubernetes (RDY-6), made ready by infra/hosted/kubernetes/kind/prepare.ts. The platform is this program, and has nothing but the settings and the rights that it has in a real
 * place. The systems outside (Studio's own address, the buckets, the sign-in service and a finance system of the customer) stand behind one address of this computer, with TLS.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import tls from 'node:tls'
import { startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { startFakeSignIn } from '../../../../../../../infra/dev/fake-sign-in.ts'
import { type KindPlace, kubectlIn, NAMES, PLACE_AT, VERSIONS } from '../../../../../../../infra/hosted/kubernetes/kind/prepare.ts'
import { orgsWorld, type Person, twoOrgs } from '../../../../../test/helpers/two-orgs.ts'
import { loadConfig } from '../../../../config.ts'
import { startServers, WebSocketRouteRegistry } from '../../../../server.ts'
import { Browser } from '../../__tests__/real-world.ts'
import { hostedEnv, hostedPlaces } from '../index.ts'
import { ADA, BO, freePort, steps } from './real-hosted-world.ts'

const file = (name: string): string => join(PLACE_AT, name)
/** With users and keys of its own, such as the one of infra/compose.yaml. */
const S3 = { address: process.env.NEXGILE_HOSTED_S3 ?? 'http://127.0.0.1:9600', id: 'nexgile', key: 'nexgile-dev-s3' }

/** One address for many systems, as a cloud has it: it opens TLS, and hands each connection on by the name that it asks for. */
function startFront(address: string, leads: (host: string) => number | null): { stop(): void } {
  const server = tls.createServer({ cert: readFileSync(file('front.pem')), key: readFileSync(file('front.key')) }, (near) => {
    near.on('error', () => near.destroy())
    near.once('data', (first: Buffer) => {
      near.pause()
      const port = leads(/^host: *([^\r:]+)/im.exec(first.toString('latin1'))?.[1]?.toLowerCase() ?? '')
      if (port === null) return void near.end('HTTP/1.1 421 Nobody here has this name\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
      const far = net.connect(port, '127.0.0.1', () => {
        far.write(first)
        near.pipe(far).pipe(near)
      })
      far.on('error', () => near.destroy())
      near.on('close', () => far.destroy())
      far.on('close', () => near.destroy())
    })
  })
  server.listen(443, address)
  return { stop: () => void server.close() }
}

/** `RUNNER_DIAL_PROXY` is a program of this computer: it leads to the one where the platform would be. */
function startDoor({ host, port }: KindPlace['door']): { address: string; stop(): void } {
  const server = Bun.listen<{ far: net.Socket }>({
    hostname: '127.0.0.1', port: 0,
    socket: {
      open(near) {
        const far = net.connect(port, host)
        far.on('data', (bytes: Buffer) => {
          far.pause()
          const send = (rest: Uint8Array): void => {
            const sent = near.write(rest)
            if (sent < 0) return
            if (sent < rest.length) setTimeout(() => send(rest.subarray(sent)), 2)
            else far.resume()
          }
          send(bytes)
        })
        far.on('close', () => near.end())
        far.on('error', () => near.end())
        near.data = { far }
      },
      data: (near, bytes) => void near.data.far.write(new Uint8Array(bytes)),
      close: (near) => void near.data.far.destroy(),
    },
  })
  return { address: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

export type ClusterWorld = Awaited<ReturnType<typeof clusterWorld>>
export async function clusterWorld(invoices: ReadonlyArray<{ id: string; customerId: string; total: string; description: string }>) {
  const place = JSON.parse(readFileSync(file('place.json'), 'utf8')) as KindPlace
  const kubectl = kubectlIn(place.node)
  const [port, signInPort] = [freePort(), freePort()]
  const people = await startFakeSignIn({ clientId: 'agents', users: [{ email: ADA, name: 'Ada' }, { email: BO, name: 'Bo' }], port: signInPort, issuer: `https://${NAMES.signIn}`, returnsBelow: NAMES.region })
  people.setGroups(ADA, ['agents-admins'])
  people.setGroups(BO, ['everybody'])
  const business = await startFakeBusiness({ port: 0 })
  const books = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: [...invoices] } })
  const s3 = new URL(S3.address)
  const front = startFront(place.outside, (host) =>
    host === NAMES.studio || host.endsWith(`.${NAMES.region}`) ? port : host === NAMES.files || host === NAMES.copies ? Number(s3.port) : host === NAMES.signIn ? signInPort : host === NAMES.system || host === NAMES.other ? business.port : null)
  const door = startDoor(place.door)
  const { hosted } = loadConfig({
    NEXGILE_ENV: 'test', PLATFORM_PUBLIC_URL: `https://${NAMES.studio}`, DATABASE_URL: process.env.TEST_DATABASE_URL, PLATFORM_MASTER_KEY: randomBytes(32).toString('base64'),
    STUDIO_HOSTED_REAL: 'all', STUDIO_HOSTED_REGIONS: 'eu', STUDIO_HOSTED_IMAGE: place.image,
    STUDIO_HOSTED_EU_NAME: 'EU, this computer', STUDIO_HOSTED_EU_ADDRESS: `https://${NAMES.region}`, STUDIO_HOSTED_EU_PROVIDER: 'kubernetes',
    STUDIO_HOSTED_EU_WITHIN: 'kind,kind-2', STUDIO_HOSTED_EU_MACHINES_REGION: 'kind', STUDIO_HOSTED_EU_LOGS_REGION: 'kind', STUDIO_HOSTED_EU_GOES_OUT_FROM: place.outside,
    STUDIO_HOSTED_EU_BUCKETS_ADDRESS: `https://${NAMES.files}`, STUDIO_HOSTED_EU_BUCKETS_REGION: 'kind', STUDIO_HOSTED_EU_BUCKETS_KEY_ID: S3.id, STUDIO_HOSTED_EU_BUCKETS_KEY: S3.key,
    // the second place has buckets and users of other names, behind another address
    STUDIO_HOSTED_EU_COPIES_ADDRESS: `https://${NAMES.copies}`, STUDIO_HOSTED_EU_COPIES_REGION: 'kind-2', STUDIO_HOSTED_EU_COPIES_KEY_ID: S3.id, STUDIO_HOSTED_EU_COPIES_KEY: S3.key, STUDIO_HOSTED_IMAGE_VERSION: VERSIONS.now,
    STUDIO_HOSTED_EU_RUNNER_TLS_CA_FILE: file('runners.pem'), STUDIO_HOSTED_EU_RUNNER_TLS_CA_KEY_FILE: file('runners.key'), STUDIO_HOSTED_EU_RUNNER_DIAL_PROXY: door.address,
    STUDIO_HOSTED_EU_RUNNER_K8S_API: place.api, STUDIO_HOSTED_EU_RUNNER_K8S_API_TOKEN_FILE: file('token'), STUDIO_HOSTED_EU_RUNNER_K8S_API_CA_FILE: file('cluster.pem'),
    STUDIO_HOSTED_EU_RUNNER_K8S_NAMESPACE: place.namespace, STUDIO_HOSTED_EU_RUNNER_K8S_SERVICE: place.namespace, STUDIO_HOSTED_EU_RUNNER_K8S_RUNTIME_CLASS: 'runc',
    STUDIO_HOSTED_EU_RUNNER_K8S_STORAGE_CLASS: 'nexgile-hosted-volumes', STUDIO_HOSTED_EU_RUNNER_K8S_SNAPSHOT_CLASS: 'nexgile-hosted-volumes', STUDIO_HOSTED_EU_RUNNER_K8S_VOLUME_ACCESS_MODE: 'ReadWriteOnce',
    STUDIO_HOSTED_EU_RUNNER_K8S_REGION: 'kind', STUDIO_HOSTED_EU_RUNNER_K8S_PLATFORM_URL: 'http://platform-api.nexgile-platform-api.svc.cluster.local:4101',
  })
  const w = await orgsWorld()
  const c = await twoOrgs(w, 'cluster')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const app = w.app({ config: { hosted, port, internalPort: 0, publicOrigin: `https://${NAMES.studio}` } })
  const servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  const env = hostedEnv(app.deps, hosted!, hostedPlaces(app.deps.config, hosted!, app.deps.logger, Date.now))
  /** A browser of the internet, that knows where the names lead. */
  const browser = (who: Person): Browser => new Browser(app, '', who, ({ hostname }) => `http://127.0.0.1:${hostname === NAMES.signIn ? signInPort : port}`)
  return {
    app, books, browser, business, c, config: hosted!, env, kubectl, people, place, w, ...steps({ app, c, env, issuer: people.issuer, w }),
    async close(): Promise<void> {
      // nothing of a test stays in the cluster
      for (const { machines } of env.places.values()) {
        for (const { ref, spaceId } of await machines.list()) {
          await machines.remove(ref)
          await machines.removeSpace(spaceId)
        }
      }
      // a volume that waits for its seven days has no machine any more
      kubectl(['--namespace', place.namespace, 'delete', 'persistentvolumeclaims', '--selector', 'nexgile.managed=1', '--wait=false'])
      servers.forceClose()
      front.stop()
      door.stop()
      await business.stop()
      await people.close()
      await w.close()
    },
  }
}
