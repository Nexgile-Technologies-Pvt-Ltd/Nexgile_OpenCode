/**
 * CTL-9, and the drill of docs/runbooks/customer-keys.md: a backup of an organisation whose data lies under its own key, restored into an empty database and an
 * empty storage, with a second service on it. It needs `pg_dump` and `pg_restore`, no older than the server.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { A, app, B, w } from '../../rule-sets/__tests__/rules-world.ts'
import { openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { createMemoryStore } from '../../storage/local-stores.ts'
import type { ObjectStore } from '../../storage/object-store.ts'
import { watchAll } from '../watch.ts'
import { atCloud, eachWithoutKey, putFile, type Sealed, sealText, underOwnKey } from './key-world.ts'

openCloudWorld()
eachWithoutKey()

async function run(program: string, ...args: string[]): Promise<string> {
  const ran = Bun.spawn([program, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, error, code] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited])
  // its words may name the address of the database
  if (code !== 0) throw new Error(`${program} ended with ${code}: ${error.replace(/postgres(ql)?:\/\/\S+/g, '…').slice(-400)}`)
  return out
}
const majorOf = async (program: string) => (Bun.which(program) ? Number(/ (\d+)[.\d]* ?/.exec(await run(program, '--version'))?.[1] ?? 0) : 0)

describe('a restore of an organisation with its own key', () => {
  let restored: TestDatabase
  let second: WorldApp
  let canDump = true
  const SECRETS = 40
  const made: { secrets: Sealed[]; files: string[]; theirs: Sealed | null } = { secrets: [], files: [], theirs: null }
  const text = (i: number) => `file ${i} ${'y'.repeat(i * 9_000)}`

  beforeAll(async () => {
    restored = await createTestDatabase({ migrate: false, report: false })
  })
  afterAll(async () => {
    await second?.deps.addressLists.stop()
    await restored?.drop()
  })

  const openAll = async () => {
    let opened = 0
    await restored.db.withOrg(A(), async (tx) => {
      for (const [i, { id, value }] of made.secrets.entries()) {
        expect(new TextDecoder().decode(await second.deps.keys.keyring.decrypt(tx, { label: 'test', id }, value as never))).toBe(`secret ${i}`)
        opened += 1
      }
    })
    for (const [i, id] of made.files.entries()) {
      expect(await new Response(await second.deps.objects.read(A(), id)).text()).toBe(text(i))
      opened += 1
    }
    return opened
  }

  test('with the key everything opens; taken away, it is locked there too; deleted, only the others are there', async () => {
    const [[server], dump, restore] = [await w.t.admin<{ major: number }[]>`select current_setting('server_version_num')::int / 10000 as major`, await majorOf('pg_dump'), await majorOf('pg_restore')]
    canDump = dump >= server!.major && restore >= server!.major
    if (!canDump) return console.info(`[customer key] no pg_dump ${server!.major} here: the drill of the restore did not run`)
    await underOwnKey('google')
    made.secrets = await Promise.all(Array.from({ length: SECRETS }, (_, i) => sealText(`secret ${i}`)))
    for (let i = 0; i < 5; i++) made.files.push((await putFile(Buffer.from(text(i)))).id)
    made.theirs = await sealText('of globex', B())

    // the backup, and both put into something empty
    const file = `${process.env.TMPDIR ?? '/tmp'}/customer-key-${crypto.randomUUID()}.dump`
    const store: ObjectStore = createMemoryStore({ baseUrl: w.config.publicUrl, now: () => w.clock.now })
    try {
      await run('pg_dump', '-Fc', '-Z1', '-f', file, w.t.url)
      await run('pg_restore', '-j', '4', '-d', restored.url, file)
    } finally {
      await Bun.file(file).delete().catch(() => undefined)
    }
    for (const { bucket, key } of await w.t.admin<{ bucket: 'objects'; key: string }[]>`select bucket, key from objects where state = 'ready'`) {
      const body = await app.deps.objectStore.get(bucket, key)
      if (body) await store.put(bucket, key, body, { contentType: 'application/octet-stream' })
    }
    const began = performance.now()
    second = w.app({ config: app.config, deps: { db: restored.db, objectStore: store } })
    await second.deps.addressLists.start()
    expect(await openAll()).toBe(SECRETS + 5)
    console.info(`[customer key] restored: ${SECRETS} values and 5 files open ${Math.round(performance.now() - began)} ms after the second service began`)

    const watch = (minutes: number) => {
      w.clock.now += minutes * 60_000
      return watchAll(second.deps.customerKeys, async () => undefined, () => false)
    }
    expect(await watch(1)).toMatchObject({ works: 1 })
    atCloud('google', { standing: 'off' })
    expect(await watch(1)).toMatchObject({ again: 1 })
    expect(await watch(1)).toMatchObject({ locked: 1 })

    atCloud('google', { standing: 'gone' })
    second.deps.keys.keyring.clear()
    second.deps.customerKeys.held.forgetAll()
    await expect(openAll()).rejects.toMatchObject({ reason: 'own_key_refused' })
    const { id, value } = made.theirs!
    expect(await restored.db.withOrg(B(), async (tx) => new TextDecoder().decode(await second.deps.keys.keyring.decrypt(tx, { label: 'test', id }, value as never)))).toBe('of globex')
  }, 120_000)
})
