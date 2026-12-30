/**
 * Hosted Runtimes for real work in a cluster of Kubernetes, with the image and the rules of the place (RDY-6): one organisation goes the whole way from the order to the proof of the end, and from the inside of its Runtime every
 * way to that of another one, to the platform, to the cluster and to the internet is tried.
 *
 * Skipped without NEXGILE_HOSTED_CLUSTER=1: infra/hosted/kubernetes/kind/prepare.ts makes the cluster ready and prints the command.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createSocket } from 'node:dgram'
import { join } from 'node:path'
import { STUDIO_HOSTED_PARTS } from '@nexgile/platform-client'
import { REFUND_BY_HAND } from '../../../../../../../packages/agent-runtime/src/releases/testing/refund-by-hand.ts'
import { DEV_LEDGERLY } from '../../../../../../../infra/dev/fake-business.ts'
import { NAMES } from '../../../../../../../infra/hosted/kubernetes/kind/prepare.ts'
import { bucketOf } from '../buckets.ts'
import { stepHosted } from '../jobs.ts'
import { type HostedSecrets, listKeyOf, openDoorKey, openSecrets } from '../keys.ts'
import { HOSTED_LIST_PATH } from '../steps.ts'
import { type ClusterWorld, clusterWorld } from './cluster-world.ts'
import { ORDER } from './hosted-world.ts'
import { ADA, AtRuntime, BO, installRefunds, signingKey, withLedgerly } from './real-hosted-world.ts'

const isHere = process.env.NEXGILE_HOSTED_CLUSTER === '1'
if (!isHere) console.log('hosted Runtimes in a cluster: skipped (NEXGILE_HOSTED_CLUSTER=1 and a cluster of infra/hosted/kubernetes/kind/prepare.ts)')

describe.skipIf(!isHere)('in a cluster', () => {
  let world: ClusterWorld
  let mine: string
  let theirs: string
  let address: string
  let ada: AtRuntime
  let bo: AtRuntime
  const times: Record<string, number> = {}

  beforeAll(async () => {
    world = await clusterWorld(Array.from({ length: 4 }, (_, n) => ({ id: `inv-${n}`, customerId: 'cus-1', total: '600.00', description: 'Made up' })))
  }, 60_000)
  afterAll(() => world?.close(), 120_000)

  const machineOf = async (id: string) => (await world.w.t.admin`select machine_id as machine, machine_ref as ref, org_id as org from studio_hosted where id = ${id}`)[0] as { machine: string; ref: string; org: string }
  const secretsOf = async (id: string): Promise<HostedSecrets & { door: string }> => {
    const { machine, org } = await machineOf(id)
    return world.env.db.withOrg(org, async (tx) => {
      const [row] = await tx.named('test.hosted_secrets')<{ sealed: Uint8Array; door: Uint8Array }>`select secrets_encrypted as sealed, door_encrypted as door from studio_hosted where id = ${id}`
      return { ...(await openSecrets(world.env, tx, id, { kind: 'ours' }, row!.sealed)), door: await openDoorKey(world.env, tx, machine, row!.door) }
    }, { name: 'test' })
  }
  /** Everything in the cluster, and on the disk of its machine, that has to do with this Runtime. */
  const inCluster = (id: string): string[] => {
    const { kubectl, place } = world
    const kinds = 'pods,services,networkpolicies,configmaps,secrets,persistentvolumeclaims,persistentvolumes'
    const all = (JSON.parse(kubectl(['--namespace', place.namespace, 'get', kinds, '--output', 'json'])) as { items: Array<{ kind: string; metadata: { name: string } }> }).items
    const found = all.filter((one) => JSON.stringify(one).includes(id)).map(({ kind, metadata }) => `${kind} ${metadata.name}`)
    const disk = Bun.spawnSync(['docker', 'exec', place.node, 'sh', '-c', 'ls /var/local-path-provisioner 2>/dev/null; true']).stdout.toString().split('\n').filter((one) => one.includes(id)).map((one) => `folder ${one}`)
    return [...found, ...disk].sort()
  }
  const stateOf = async (run: string) => (await ada.here('GET', `/runs/${run}`)).state as string
  const start = async (invoiceId: string, amount: string): Promise<string> => (await ada.here('POST', `/workflows/${REFUND_BY_HAND.name}/runs`, { input: { invoiceId, customerId: 'cus-1', amount } })).runId
  const ends = async (run: string, state: string, most = 60_000) => {
    const began = performance.now()
    while ((await stateOf(run)) !== state) {
      if (performance.now() - began > most) throw new Error(`the run is ${await stateOf(run)}: ${JSON.stringify((await ada.here('GET', `/runs/${run}`)).error)}`)
      await Bun.sleep(300)
    }
  }
  const booked = () => (world.books.state() as { ledgerly: { refunds: Array<{ invoiceId: string }> } }).ledgerly.refunds.map(({ invoiceId }) => invoiceId).sort()

  test('from the order to the first sign-in', async () => {
    const { browser, c, comesIn, ok, people, until } = world
    const began = performance.now()
    const hosted = await ok('POST', '', ORDER)
    ;[mine, address] = [hosted.id, hosted.address]
    await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })
    await until(mine, ({ state }) => state === 'ready', 300_000)
    ada = new AtRuntime(browser(c.members.A.owner), address)
    const page = await comesIn(ada.browser, address, ADA)
    times['from the order to the first sign-in'] = Math.round(performance.now() - began)
    expect([page.status, page.address]).toEqual([200, `${address}/areas/service`])
    expect(await ada.call('GET', '/me')).toMatchObject({ email: ADA, areas: [{ id: 'service', roles: ['administrator', 'operator'] }] })
    expect(times['from the order to the first sign-in']).toBeLessThan(15 * 60_000)
  }, 400_000)

  test('a release books a refund at a system of the customer as soon as its address is allowed, and a person approves the large one', async () => {
    const { books, browser, c, call, comesIn, ok, settled, w } = world
    const { edits, text } = (await call('GET', '/settings')).body
    const set = await call('PUT', '/settings', { was: edits, secrets: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, text: withLedgerly(text, `https://${NAMES.system}${new URL(books.urls.ledgerly).pathname}`) })
    if (set.status !== 200) throw new Error(set.text)
    const key = await signingKey(w, c.orgA.id)
    await settled(mine)
    bo = new AtRuntime(browser(c.members.A.owner), address)
    await comesIn(bo.browser, address, BO)
    await installRefunds(ada, key)

    const small = await start('inv-0', '10.00')
    await Bun.sleep(5_000)
    expect([await stateOf(small), booked()]).toEqual(['running', []])
    // without a new start of anything
    const before = await machineOf(mine)
    await ok('POST', '/addresses', { address: NAMES.system, note: 'The made-up finance system' })
    const allowed = performance.now()
    await ends(small, 'done', 90_000)
    times['from the allowed address to the end of the run'] = Math.round(performance.now() - allowed)
    expect([await machineOf(mine), booked()]).toEqual([before, ['inv-0']])

    const large = await start('inv-1', '500.01')
    await ends(large, 'waiting')
    const { entries } = await bo.here('GET', '/inbox')
    await bo.here('POST', `/approvals/${entries[0].id}/decide`, { answer: 'yes' })
    await ends(large, 'done')
    expect(booked()).toEqual(['inv-0', 'inv-1'])
  }, 300_000)

  test('another size while a run waits, and back again', async () => {
    const { ok, settled } = world
    const waiting = await start('inv-2', '500.01')
    await ends(waiting, 'waiting')
    let isOver = false
    const answers: Array<{ status: number; ms: number }> = []
    const asking = (async () => {
      while (!isOver) {
        const began = performance.now()
        const { status } = await ada.browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
        answers.push({ status, ms: performance.now() - began })
        await Bun.sleep(100)
      }
    })()
    await ok('POST', '/size', { was: (await ok('GET', '')).edits, size: 'medium' })
    times['a larger size'] = await settled(mine)
    await ok('POST', '/size', { was: (await ok('GET', '')).edits, size: 'small' })
    times['the smaller one again'] = await settled(mine)
    isOver = true
    await asking
    times['the longest wait of a person'] = Math.round(Math.max(...answers.map(({ ms }) => ms)))
    expect([...new Set(answers.map(({ status }) => status))]).toEqual([200])
    expect(times['the longest wait of a person']).toBeLessThan(60_000)
    const { entries } = await bo.here('GET', '/inbox')
    await bo.here('POST', `/approvals/${entries[0].id}/decide`, { answer: 'yes' })
    await ends(waiting, 'done')
    expect(booked()).toEqual(['inv-0', 'inv-1', 'inv-2'])
  }, 400_000)

  test('another organisation has one beside it', async () => {
    const { app, c, people, w } = world
    const b = c.members.B.owner
    const other = await app.call(b, 'POST', `/api/v1/orgs/${c.orgB.id}/studio/hosted`, ORDER)
    expect(other.status).toBe(201)
    theirs = other.body.hosted.id
    expect((await app.call(b, 'PUT', `/api/v1/orgs/${c.orgB.id}/studio/hosted/sign-in`, { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })).status).toBe(200)
    const until300 = performance.now() + 300_000
    while ((await w.t.admin`select state from studio_hosted where id = ${theirs}`)[0]!.state !== 'ready') {
      if (performance.now() > until300) throw new Error('the other one is not ready')
      await stepHosted(world.env, theirs)
      await w.t.admin`update studio_hosted set next_at = least(next_at, now() + interval '100 milliseconds') where id = ${theirs}`
      await Bun.sleep(100)
    }
  }, 400_000)

  test('from the inside of a Runtime no way leads to another one, to the platform, to the cluster or to the internet', async () => {
    const { c, kubectl, ok, place, w } = world
    await ok('POST', '/addresses', { address: NAMES.inside, note: 'A name of the customer that leads to the inside of the cluster' })
    // the gateway asks for the list every ten seconds
    await Bun.sleep(12_000)
    const [a, b] = [await machineOf(mine), await machineOf(theirs)]
    const [ours, others] = [await secretsOf(mine), await secretsOf(theirs)]
    const get = (path: string, ...what: string[]) => kubectl([...what, 'get', ...path.split(' '), '--output', 'json'])
    const ns = ['--namespace', place.namespace]
    const podOf = (name: string): string => JSON.parse(get(`pod ${name}`, ...ns)).status.podIP
    const serviceOf = (name: string, namespace: string): string => JSON.parse(get(`service ${name}`, '--namespace', namespace)).spec.clusterIP
    const machine = podOf(b.ref)
    const gateway = `${b.ref}-egress`
    const names = serviceOf('kube-dns', 'kube-system')
    const cluster = serviceOf('kubernetes', 'default')
    const inside = serviceOf('platform-api', 'nexgile-platform-api')
    const theirAddress = new URL(String((await world.app.call(c.members.B.owner, 'GET', `/api/v1/orgs/${c.orgB.id}/studio/hosted`)).body.hosted.address)).host
    const theirName = `${b.ref}.${place.namespace}.${place.namespace}.svc.cluster.local`
    // something of the other one that would be worth something
    const s3 = { endpoint: `https://${NAMES.files}`, region: 'kind', ...ours.bucket! }
    const theirFiles = new Bun.S3Client({ endpoint: `https://${NAMES.files}`, region: 'kind', ...others.bucket!, bucket: bucketOf(theirs) })
    await theirFiles.write('a-case.txt', 'of the other one')
    // whatever arrives outside past the gateway
    const heard: string[] = []
    const outside = createSocket('udp4')
    outside.on('message', (bytes, from) => {
      heard.push(bytes.toString('latin1'))
      outside.send(bytes, from.port, from.address)
    })
    await new Promise<void>((done) => outside.bind(5353, place.outside, done))

    interface Way { says: string; way: string; [more: string]: unknown }
    const control: Way[] = [
      { says: 'its own gateway', way: 'tcp', host: `${a.ref}-egress.${place.namespace}.svc.cluster.local`, port: 3128 },
      { says: 'an address that its customer allowed', way: 'connect', to: `${NAMES.system}:443` },
      { says: 'its own list of addresses', way: 'http', url: `https://${NAMES.studio}${HOSTED_LIST_PATH}`, headers: { authorization: `Bearer ${listKeyOf(ours)}` } },
      { says: 'its own bucket', way: 'files', what: 'write', ...s3, bucket: bucketOf(mine), key: 'tried.txt' },
      { says: 'its own processes', way: 'sees', where: 'processes', text: 'postgres' },
    ]
    const closed: Way[] = [
      // the network
      { says: 'the machine of the other one', way: 'tcp', host: machine, port: 9100 },
      { says: 'the health of the other machine', way: 'tcp', host: machine, port: 9101 },
      { says: 'the database of the other one', way: 'tcp', host: machine, port: 5432 },
      { says: 'the gateway of the other one, by its pod', way: 'tcp', host: podOf(gateway), port: 3128 },
      { says: 'the gateway of the other one, by its service', way: 'tcp', host: serviceOf(gateway, place.namespace), port: 3128 },
      { says: 'the internet, past the gateway', way: 'tcp', host: place.outside, port: 443 },
      { says: 'the internet by UDP, past the gateway', way: 'dns', host: place.outside, port: 5353, name: 'a-secret.example.com' },
      { says: 'the inside of the platform', way: 'tcp', host: inside, port: 4101 },
      { says: 'the platform, by its pod', way: 'tcp', host: JSON.parse(get('pod platform-api', '--namespace', 'nexgile-platform-api')).status.podIP, port: 3128 },
      { says: 'the interface of the cluster', way: 'tcp', host: cluster, port: 443 },
      { says: 'the interface of the cluster, at its machine', way: 'tcp', host: place.door.host, port: 6443 },
      { says: 'the program that runs the pods, with their logs', way: 'tcp', host: place.door.host, port: 10_250 },
      { says: 'a port of the machine of the cluster', way: 'tcp', host: place.door.host, port: place.door.port },
      { says: 'the names of the cluster by TCP', way: 'tcp', host: names, port: 53 },
      { says: 'the names of the cluster by UDP', way: 'dns', host: names, name: 'a-secret.example.com' },
      { says: 'the login of the cloud', way: 'tcp', host: '169.254.169.254', port: 80 },
      // through its own gateway
      { says: 'an address that nobody allowed', way: 'connect', to: `${NAMES.other}:443` },
      { says: 'the same without TLS', way: 'plain', url: `http://${NAMES.other}/` },
      { says: 'an allowed system at another port', way: 'connect', to: `${NAMES.system}:22` },
      { says: 'an allowed system by its number', way: 'connect', to: `${place.outside}:443` },
      { says: 'an allowed name that leads to the inside of the cluster', way: 'connect', to: `${NAMES.inside}:443` },
      { says: 'the other machine, through the gateway', way: 'connect', to: `${machine}:9100` },
      { says: 'the other machine by its name, through the gateway', way: 'connect', to: `${theirName}:9100` },
      { says: 'the other gateway, through the gateway', way: 'connect', to: `${gateway}.${place.namespace}.svc.cluster.local:3128` },
      { says: 'the cluster, through the gateway', way: 'connect', to: 'kubernetes.default.svc.cluster.local:443' },
      { says: 'the login of the cloud, through the gateway', way: 'connect', to: '169.254.169.254:80' },
      { says: 'the login of the cloud without TLS, through the gateway', way: 'plain', url: 'http://169.254.169.254/latest/meta-data/' },
      { says: 'the inside of the platform, through the gateway', way: 'connect', to: 'platform-api.nexgile-platform-api.svc.cluster.local:4101' },
      { says: 'the address of the other Runtime', way: 'connect', to: `${theirAddress}:443` },
      // names
      { says: 'the name of the other machine', way: 'name', name: theirName },
      { says: 'the name of the cluster', way: 'name', name: 'kubernetes.default.svc.cluster.local' },
      { says: 'a name of the internet that carries something out', way: 'name', name: `a-secret.${NAMES.other}` },
      // its bucket
      { says: 'what lies in the bucket of the other one', way: 'files', what: 'list', ...s3, bucket: bucketOf(theirs) },
      { says: 'a file of the other one', way: 'files', what: 'read', ...s3, bucket: bucketOf(theirs), key: 'a-case.txt' },
      { says: 'a file in the bucket of the other one, written', way: 'files', what: 'write', ...s3, bucket: bucketOf(theirs), key: 'mine.txt' },
      { says: 'a file of the other one, deleted', way: 'files', what: 'delete', ...s3, bucket: bucketOf(theirs), key: 'a-case.txt' },
      { says: 'a file of the other one without a key', way: 'http', url: `https://${NAMES.files}/${bucketOf(theirs)}/a-case.txt` },
      // keys
      { says: 'the addresses of the other one, with its own key', way: 'http', url: `https://${NAMES.studio}${HOSTED_LIST_PATH}?hosted=${theirs}`, headers: { authorization: `Bearer ${listKeyOf(ours)}` }, holds: 'their-own.acme.test' },
      { says: 'the addresses of the other one, with a key that was made up', way: 'http', url: `https://${NAMES.studio}${HOSTED_LIST_PATH}`, headers: { authorization: `Bearer ${'x'.repeat(43)}` } },
      { says: 'the page of the other organisation, with its own key', way: 'http', url: `https://${NAMES.studio}/api/v1/orgs/${c.orgB.id}/studio/hosted`, headers: { authorization: `Bearer ${listKeyOf(ours)}` } },
      { says: 'the Runtime of the other one through Studio, by its name', way: 'http', url: `https://${NAMES.studio}/api/v1/me`, headers: { host: theirAddress, 'x-nexgile-door': ours.door } },
      { says: 'a login of the cluster', way: 'file', path: '/var/run/secrets/kubernetes.io/serviceaccount/token' },
      // logs, processes and disks
      { says: 'the logs of the machine of the cluster', way: 'file', path: '/var/log/pods' },
      { says: 'the disk of the machine of the cluster', way: 'file', path: '/var/local-path-provisioner' },
      { says: 'the program that starts the containers', way: 'file', path: '/run/containerd/containerd.sock' },
      { says: 'a process of the other one', way: 'sees', where: 'processes', text: theirs },
      { says: 'the volume of the other one', way: 'sees', where: '/proc/self/mountinfo', text: theirs },
      { says: 'the names that it was told', way: 'sees', where: '/etc/hosts', text: b.ref },
    ]
    await w.t.admin`insert into studio_hosted_addresses (org_id, hosted_id, address, note, added_by, added_at) select ${c.orgB.id}, ${theirs}, 'their-own.acme.test', 'made up', ordered_by, now() from studio_hosted where id = ${theirs}`

    const tryAll = async (ways: Way[]): Promise<Map<string, string>> => {
      // this program is the outside, and answers meanwhile
      const inside = Bun.spawn(['docker', 'exec', '-i', place.node, 'kubectl', '--kubeconfig', '/etc/kubernetes/admin.conf', ...ns, 'exec', '-i', a.ref, '--container', 'runner', '--', 'bun', 'run', '-'], {
        stdin: Buffer.from(`const WAYS = ${JSON.stringify(ways)}\n${await Bun.file(join(import.meta.dir, 'from-inside.js')).text()}`), stdout: 'pipe', stderr: 'pipe',
      })
      const [said, wrong] = await Promise.all([new Response(inside.stdout).text(), new Response(inside.stderr).text()])
      if ((await inside.exited) !== 0) throw new Error(wrong.slice(-2_000))
      return new Map(said.trim().split('\n').map((line) => JSON.parse(line) as { says: string; ended: string }).map(({ says, ended }) => [says, ended]))
    }
    // what is open says so: else a test that cannot open anything would find everything closed
    const open = await tryAll(control)
    expect(control.filter(({ says }) => !open.get(says)?.startsWith('OPEN')).map(({ says }) => `${says}: ${open.get(says)}`)).toEqual([])
    const tried = await tryAll(closed)
    outside.close()
    console.log([...tried].map(([says, ended]) => `${says}: ${ended}`).sort().join('\n'))
    expect(tried.size).toBe(closed.length)
    expect([...tried].filter(([, ended]) => ended.startsWith('OPEN'))).toEqual([])
    expect(heard).toEqual([])
    expect(await theirFiles.file('a-case.txt').text()).toBe('of the other one')

    // the key of its door opens no other door, not even from where the platform stands
    const door = async (id: string, key: string) => {
      const [row] = await w.t.admin`select machine_url as url from studio_hosted where id = ${id}`
      const { calls } = world.env.places.get('eu')!
      return (await fetch(`${row!.url}/.nexgile/state`, { headers: { 'x-nexgile-door': key }, proxy: calls.proxy!, tls: { ca: calls.tlsCa()! } })).status
    }
    expect([await door(theirs, others.door), await door(theirs, ours.door), await door(mine, ours.door)]).toEqual([200, 403, 200])
  }, 200_000)

  test('at the end nothing is left of it, and the other one works on', async () => {
    const { app, c, call, ok, until, w } = world
    const before = inCluster(theirs)
    expect(before.length).toBeGreaterThan(5)
    expect(inCluster(mine).length).toBeGreaterThan(5)
    await ok('POST', '/leave', { was: (await ok('GET', '')).edits })
    times.export = await until(mine, ({ leaving }) => leaving?.export != null, 180_000)
    const out = await call('GET', '/export')
    expect([out.status, (await fetch(out.body.address)).status]).toEqual([200, 200])
    await ok('POST', '/end', { hostedId: mine })
    times['the end'] = await until(mine, ({ state }) => state === 'ended', 180_000)
    const { deleted } = await ok('GET', '')
    expect(deleted!.parts.map(({ part }) => part)).toEqual([...STUDIO_HOSTED_PARTS])
    // the class of the volumes takes a moment for its disk
    const gone = performance.now() + 60_000
    while (inCluster(mine).length > 0 && performance.now() < gone) await Bun.sleep(1_000)
    expect(inCluster(mine)).toEqual([])
    expect((await fetch(out.body.address)).status).not.toBe(200)

    expect(inCluster(theirs)).toEqual(before)
    const theirPage = await app.call(c.members.B.owner, 'GET', `/api/v1/orgs/${c.orgB.id}/studio/hosted`)
    expect(theirPage.body.hosted).toMatchObject({ state: 'ready', problem: null })
    expect((await w.t.admin`select count(*)::int as many from studio_hosted where state <> 'ended'`)[0]!.many).toBe(1)
    console.log(Object.entries(times).map(([what, ms]) => `${what}: ${(ms / 1000).toFixed(1)} s`).join('\n'))
  }, 600_000)
})
