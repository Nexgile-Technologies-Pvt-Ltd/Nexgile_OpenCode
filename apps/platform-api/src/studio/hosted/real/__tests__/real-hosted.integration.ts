/** A whole life of a hosted Runtime for real work with nothing made up but its place (RDY-6). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STUDIO_HOSTED_PARTS } from '@nexgile/platform-client'
import { Browser } from '../../__tests__/real-world.ts'
import { ORDER } from './hosted-world.ts'
import { ADA, BO, type RealHostedWorld, realHostedWorld } from './real-hosted-world.ts'

let world: RealHostedWorld
beforeAll(async () => {
  world = await realHostedWorld()
}, 60_000)
afterAll(() => world?.close())

test('from the order to the first administrator, through a change of its size and its settings, to the export and the end', async () => {
  const { app, c, call, comesIn, env, folder, machines, ok, people, s3, settled, until, w } = world
  const { owner, admin } = c.members.A
  const times: Record<string, number> = {}
  const { id, address, redirectAddress } = await ok('POST', '', ORDER)
  // it is made while the customer writes down the sign-in service
  times.made = await until(id, ({ steps }) => steps.find(({ step }) => step === 'database')!.doneAt !== null)
  const waits = await fetch(`${address.replace(/\/\/[^:]+/, '//127.0.0.1')}/areas/service`, { headers: { host: new URL(address).host, accept: 'text/html' } })
  expect(waits.status).toBe(503)
  await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null }, admin)
  times.ready = await until(id, ({ state, steps }) => state === 'ready' && steps.find(({ step }) => step === 'sign_in')!.doneAt !== null)
  let hosted = await ok('GET', '')
  expect(hosted).toMatchObject({ problem: null, version: expect.any(String), redirectAddress })
  expect(hosted.ownAddresses.map(({ why }) => why)).toEqual(['studio', 'files', 'sign_in'])

  const ada = new Browser(app, '', owner)
  const page = await comesIn(ada, address, ADA)
  expect([page.status, page.address]).toEqual([200, `${address}/areas/service`])
  expect(page.text).toContain('<div id="root"')
  /** Beside the areas of the customer, their administrators see the one in which it is looked whether the Runtime works. */
  const CHECKS = { id: 'nexgile-check', roles: ['administrator', 'operator'] }
  const meOf = async (browser: Browser) => JSON.parse((await browser.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })).text)
  expect(await meOf(ada)).toMatchObject({ email: ADA, areas: [{ id: 'service', name: 'Service', roles: ['administrator', 'operator'] }, CHECKS] })
  const bo = new Browser(app, '', owner)
  await comesIn(bo, address, BO)
  expect((await meOf(bo)).areas).toEqual([])
  times.administrator = await until(id, ({ steps }) => steps.find(({ step }) => step === 'administrator')!.doneAt !== null)

  // settings: what the real program does not take is said with its place, and what it takes holds
  const { edits, text } = (await call('GET', '/settings', undefined, admin)).body
  const refused = await call('PUT', '/settings', { was: edits, text: text.replace('Europe/Berlin', 'Mars/Olympus'), secrets: {} }, admin)
  expect([refused.status, refused.body.error.details.map((one: { path: string }) => one.path)]).toEqual([400, ['areas.service.timeZone']])
  const set = await call('PUT', '/settings', { was: edits, text: `${text.replace('administrator: {', 'builder: { groups: [everybody] }\n      administrator: {')}mail:\n  smtp: { url: { env: MAIL }, from: agents@acme.test }\n`, secrets: { MAIL: 'smtps://agents:a-made-up-password@mail.acme.test' } }, admin)
  expect(set.status).toBe(200)
  await settled(id)
  // the groups of a person are heard when they sign in
  await comesIn(bo, address, BO)
  expect((await meOf(bo)).areas).toMatchObject([{ roles: ['builder'] }])

  // what a person made in it is there after another machine took its place
  const before = (await w.t.admin`select machine_id from studio_hosted where id = ${id}`)[0].machine_id
  hosted = await ok('GET', '')
  let isOver = false
  const answers: Array<{ status: number; ms: number }> = []
  const asking = Array.from({ length: 4 }, async () => {
    while (!isOver) {
      const began = performance.now()
      const { status } = await ada.go(`${address}/api/v1/me`, { headers: { accept: 'application/json' } })
      answers.push({ status, ms: performance.now() - began })
    }
  })
  await ok('POST', '/size', { was: hosted.edits, size: 'medium' })
  times.resized = await settled(id)
  await Bun.sleep(1_500)
  isOver = true
  await Promise.all(asking)
  expect((await w.t.admin`select machine_id from studio_hosted where id = ${id}`)[0].machine_id).not.toBe(before)
  // nobody was refused, and nobody waited for a minute
  expect([...new Set(answers.map(({ status }) => status))]).toEqual([200])
  times.pause = Math.round(Math.max(...answers.map(({ ms }) => ms)))
  expect(times.pause).toBeLessThan(60_000)
  expect(await meOf(ada)).toMatchObject({ email: ADA, areas: [{ id: 'service', roles: ['administrator', 'operator'] }, CHECKS] })

  // no key and no secret lies on its volume in the open
  const files = (await readdir(join(folder, id), { recursive: true, withFileTypes: true })).filter((one) => one.isFile())
  const onVolume = (await Promise.all(files.map((one) => readFile(join(one.parentPath, one.name), 'latin1')))).join('\n')
  const { keys: opened } = await env.db.withOrg(c.orgA.id, async (tx) => {
    const [row] = await tx.named('test.hosted_keys')<{ sealed: Uint8Array }>`select secrets_encrypted as sealed from studio_hosted where id = ${id}`
    const { openSecrets } = await import('../keys.ts')
    return { keys: await openSecrets(env, tx, id, { kind: 'ours' }, row!.sealed) }
  }, { name: 'test' })
  for (const secret of [opened.seed, ...opened.keys.map(({ key }) => key), opened.bucket!.secretAccessKey, 'a-made-up-password']) expect(onVolume).not.toContain(secret)

  // everything along
  await ok('POST', '/leave', { was: (await ok('GET', '')).edits })
  times.exported = await until(id, ({ leaving }) => leaving?.export != null)
  expect((await ada.go(`${address}/areas/service`)).status).toBe(410)
  const out = await call('GET', '/export')
  expect(out.status).toBe(200)
  const file = new Uint8Array(await (await fetch(out.body.address)).arrayBuffer())
  hosted = await ok('GET', '')
  expect(hosted.leaving!.export).toMatchObject({ bytes: file.length, sha256: new Bun.CryptoHasher('sha256').update(file).digest('hex') })
  const list = Bun.spawnSync(['tar', '-t'], { stdin: file }).stdout.toString().trim().split('\n')
  // the list of what is in it stands at its end, and does not count itself
  expect([list.at(-1), list.length - 1]).toEqual(['manifest.json', hosted.leaving!.export!.files])
  expect(list).toEqual(expect.arrayContaining([expect.stringMatching(/settings\.yaml$/), expect.stringMatching(/database/)]))
  expect((await call('GET', '/export/keys')).body.keys).toEqual(opened.keys.map(({ id, key }) => ({ id, key })))

  await ok('POST', '/end', { hostedId: id })
  times.ended = await until(id, ({ state }) => state === 'ended')
  hosted = await ok('GET', '')
  expect(hosted.deleted!.parts.map(({ part }) => part)).toEqual([...STUDIO_HOSTED_PARTS])
  const name = `hosted_${id.replaceAll('-', '')}`
  expect([...(await w.t.admin`select datname as name from pg_database where datname = ${name} union all select rolname from pg_roles where rolname like ${`${name}%`}`)]).toEqual([])
  expect([await machines.list(), existsSync(join(folder, id)), s3.buckets.size, s3.users.size]).toEqual([[], false, 0, 0])
  expect((await fetch(out.body.address)).status).not.toBe(200)
  await Bun.sleep(1_100)
  expect((await ada.go(`${address}/areas/service`)).status).toBe(404)
  console.log(Object.entries(times).map(([what, ms]) => `${what} ${ms} ms`).join(', '))
}, 300_000)
