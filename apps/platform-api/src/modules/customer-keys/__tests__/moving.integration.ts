/** CTL-9: changing over to an organisation's own key, to another one and back, while the product is used, with everything that can go wrong in the middle. */
import { describe, expect, test } from 'bun:test'
import { ObjectStoreUnavailableError } from '../../storage/object-store.ts'
import { A, app, B, ctx, w } from '../../rule-sets/__tests__/rules-world.ts'
import { openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { moveData } from '../move.ts'
import {
  ask, atCloud, AWS_KEY, eachWithoutKey, errorOf, giveBack, hear, keyAt, keyEvents, keyPath, KEYS, name, openText, OTHER_AWS_KEY, owner, putFile, readFile, type Sealed, sealText, see, underOwnKey, use, work,
} from './key-world.ts'

openCloudWorld()
eachWithoutKey()

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString()
const words = (i: number) => `file ${i} ${'x'.repeat(i * 700)}`
/** So many secrets in the platform's own tables, and files. */
async function filled(files: number): Promise<{ secrets: Sealed[]; files: string[]; readAll(): Promise<void> }> {
  const secrets = await Promise.all(Array.from({ length: 5 }, (_, i) => sealText(`secret ${i}`)))
  const ids: string[] = []
  for (let i = 0; i < files; i++) ids.push((await putFile(Buffer.from(words(i)))).id)
  return {
    secrets, files: ids,
    async readAll() {
      for (const [i, id] of ids.entries()) expect(text(await readFile(id))).toBe(words(i))
    },
  }
}
const stored = async (id: string) => {
  const [row] = await w.t.admin<{ bucket: 'objects'; key: string }[]>`select bucket, key from objects where id = ${id}`
  return text(new Uint8Array(await new Response(await app.deps.objectStore.get(row!.bucket, row!.key)).arrayBuffer()))
}
const startedAt = async () => (await see()).key!.move!.startedAt
const dataKeys = () => w.t.admin<{ version: number; mine: boolean; status: string }[]>`select version, customer_key_id is not null as mine, case when retired_at is null then 'now' else 'old' end as status from org_keys where org_id = ${A()} order by version`

describe('the change-over', () => {
  test('puts a new data key under the key, and every file is encrypted in the storage; back, everything lies as before', async () => {
    const all = await filled(6)
    expect(await stored(all.files[3]!)).toBe(words(3))
    await name(KEYS.aws)
    const started = await use()
    expect(started.key).toMatchObject({ state: 'moving_in', move: { way: 'in', step: 'values', stuck: null } })
    // from this moment nothing new lies under the platform's key alone
    expect((await dataKeys()).every(({ mine }) => mine)).toBe(true)
    const during = await putFile(Buffer.from('made meanwhile'))
    expect(await stored(during.id)).not.toContain('made meanwhile')
    await work()
    expect((await see()).key).toMatchObject({ state: 'in_use', move: null, usedSince: expect.any(String) })
    for (const id of all.files) expect(await stored(id)).not.toContain('xxxx')
    await all.readAll()
    expect(text(await readFile(during.id))).toBe('made meanwhile')
    expect((await dataKeys()).filter(({ status }) => status === 'now')).toMatchObject([{ mine: true }])
    expect((await keyEvents()).at(-1)).toMatchObject(['moved', { way: 'in', files: 7 }])

    await giveBack()
    await work()
    expect((await see()).key).toMatchObject({ state: 'named', move: null, usedSince: null })
    expect(await stored(all.files[3]!)).toBe(words(3))
    expect((await dataKeys()).some(({ mine }) => mine)).toBe(false)
    await all.readAll()
  })

  test('stops at 40 % because the storage is away: it says so, everything opens meanwhile, and it goes on where it was', async () => {
    const all = await filled(10)
    await name(KEYS.google)
    await use()
    const store = app.deps.objectStore
    const put = store.put
    let left = 4
    store.put = (async (...args: Parameters<typeof put>) => {
      if (left-- <= 0) throw new ObjectStoreUnavailableError('put', 'objects', 'SlowDown')
      // the others of that moment are still on their way, and count
      await Bun.sleep(100)
      return put.apply(store, args)
    }) as typeof put
    try {
      await expect(moveData(app.deps.customerKeys, A(), await startedAt())).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
      const { key } = await see()
      expect(key).toMatchObject({ state: 'moving_in', trouble: null, move: { files: 4, filesOfAll: 10, stuck: { why: 'storage' } } })
      await all.readAll()
      // it is no reason to shut anybody out
      expect((await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/workspaces`)).status).toBe(200)
    } finally {
      store.put = put
    }
    await work()
    expect((await see()).key).toMatchObject({ state: 'in_use', move: null })
    await all.readAll()
  })

  test('turned round in the middle, and round once more: the last word counts, and nothing is lost', async () => {
    const all = await filled(8)
    await name(KEYS.azure)
    await use()
    const first = await startedAt()
    let looks = 0
    expect(await moveData(app.deps.customerKeys, A(), first, () => ++looks > 4)).toBe('more')
    await giveBack()
    expect((await see()).key).toMatchObject({ state: 'moving_out', move: { way: 'out' } })
    // what was on its way in hears that nobody wants it any more
    expect(await moveData(app.deps.customerKeys, A(), first)).toBe('gone')
    await all.readAll()
    await use()
    await all.readAll()
    await work()
    expect((await see()).key).toMatchObject({ state: 'in_use' })
    for (const id of all.files.slice(1)) expect(await stored(id)).not.toContain('xxxx')
    await all.readAll()
  })

  test('the key is taken away in the middle: it stands still with the reason, and goes on when the key is back', async () => {
    await filled(4)
    await name(KEYS.aws)
    await use()
    atCloud('aws', { standing: 'off' })
    app.deps.keys.keyring.clear()
    app.deps.customerKeys.held.forgetAll()
    await expect(moveData(app.deps.customerKeys, A(), await startedAt())).rejects.toThrow()
    expect((await see()).key).toMatchObject({ state: 'moving_in', move: { stuck: { why: 'key' } } })
    atCloud('aws', { standing: 'on' })
    // a key that refused is left alone for five seconds
    w.clock.now += 6_000
    await work()
    expect((await see()).key).toMatchObject({ state: 'in_use', move: null })
  })

  test('a file that is not in the storage any more holds nobody up', async () => {
    const all = await filled(3)
    const [row] = await w.t.admin<{ bucket: 'objects'; key: string }[]>`select bucket, key from objects where id = ${all.files[1]!}`
    await app.deps.objectStore.deleteObject(row!.bucket, row!.key)
    await underOwnKey()
    expect((await see()).key).toMatchObject({ state: 'in_use' })
    expect(text(await readFile(all.files[2]!))).toBe(words(2))
  })

  test('the files of another organisation stay as they are', async () => {
    const bytes = Buffer.from('of globex')
    const theirs = await app.deps.objects.putFromServer({ orgId: B(), class: 'export', fileName: 'b.zip', contentType: 'application/zip', body: bytes, createdBy: ctx.members.B.owner.userId })
    await underOwnKey()
    expect(await stored(theirs.id)).toBe('of globex')
    expect(await w.t.admin`select 1 from org_keys where org_id = ${B()} and customer_key_id is not null`).toHaveLength(0)
  })
})

describe('another key while one is in use', () => {
  const other = { ...KEYS.aws, key: OTHER_AWS_KEY } as typeof KEYS.aws
  const change = async (settings: typeof KEYS.aws) => app.call(owner(), 'PUT', keyPath(), { settings, version: (await see()).key!.version })

  test('the data keys go over at once, and the old key is not needed any more', async () => {
    const all = await filled(3)
    await underOwnKey()
    const secret = await sealText('a secret')
    expect((await change(other)).body).toMatchObject({ key: { state: 'in_use', settings: { key: OTHER_AWS_KEY } } })
    await hear()
    atCloud('aws', { standing: 'gone' })
    app.deps.keys.keyring.clear()
    expect(await openText(secret)).toBe('a secret')
    await all.readAll()
    expect((await keyEvents()).at(-1)).toEqual(['changed', { cloud: 'aws', resource: OTHER_AWS_KEY, resource_before: AWS_KEY }])
  })

  test('one that does not work is refused, and everything stays under the old one', async () => {
    await underOwnKey()
    const secret = await sealText('a secret')
    keyAt('aws', OTHER_AWS_KEY).change({ standing: 'off' })
    expect(errorOf(await change(other))).toMatchObject({ status: 409, details: { reason: 'key_check_failed', fault: 'switched_off' } })
    expect((await see()).key).toMatchObject({ state: 'in_use', settings: KEYS.aws })
    app.deps.keys.keyring.clear()
    expect(await openText(secret)).toBe('a secret')
    expect((await ask('check')).status).toBe(200)
  })

  test('from one cloud to another', async () => {
    await underOwnKey('aws')
    const secret = await sealText('a secret')
    for (const cloud of ['google', 'azure'] as const) {
      w.clock.now += 1
      expect((await change(KEYS[cloud])).body).toMatchObject({ key: { state: 'in_use', settings: KEYS[cloud] } })
      await hear()
      app.deps.keys.keyring.clear()
      expect(await openText(secret)).toBe('a secret')
    }
  })
})
