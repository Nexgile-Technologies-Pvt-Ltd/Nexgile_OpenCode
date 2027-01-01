/** CTL-9: an organisation's data under its own key, at each of the three clouds: put there, changed, taken away, given back, and what nobody can read meanwhile. */
import { describe, expect, test } from 'bun:test'
import { A, app, ctx, w } from '../../rule-sets/__tests__/rules-world.ts'
import { openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { watchAll } from '../watch.ts'
import { ask, atCloud, AWS_KEY, check, CLOUDS, eachWithoutKey, errorOf, giveBack, hear, keyAt, keyEvents, keyPath, KEYS, name, openText, OTHER_AWS_KEY, owner, putFile, readFile, sealText, see, trustKey, turnKeys, underOwnKey, use, work } from './key-world.ts'

openCloudWorld()
eachWithoutKey()

const watch = async (minutes = 0) => {
  w.clock.now += minutes * 60_000
  return watchAll(app.deps.customerKeys, async () => undefined, () => false)
}
const isLocked = async () => (await w.t.admin<{ locked: boolean }[]>`select key_locked_at is not null as locked from organizations where id = ${A()}`)[0]!.locked

describe('the key at each cloud', () => {
  for (const cloud of CLOUDS) {
    test(`${cloud}: named, checked, in use, a new version, taken away, given back`, async () => {
      const before = { text: await sealText('before'), file: await putFile(Buffer.from('a file from before')) }
      const first = await name(KEYS[cloud])
      expect(first.key).toMatchObject({ state: 'named', version: 1, check: null, trouble: null })
      const checked = await check()
      expect(checked.key!.check).toMatchObject({ did: ['sign_in', 'only_you', 'wrap', 'unwrap', 'bound'], failed: null })

      await use()
      await work()
      expect((await see()).key).toMatchObject({ state: 'in_use', move: null, trouble: null })
      expect(await openText(before.text).catch(() => 'the version is gone')).toBe('before')
      expect(Buffer.from(await readFile(before.file.id)).toString()).toBe('a file from before')
      const text = await sealText('a secret')
      const file = await putFile(new Uint8Array(200_000).fill(7))

      // the customer turns their key: what is there opens still, and new keys lie under the new version
      keyAt(cloud).turn()
      app.deps.keys.keyring.clear()
      expect(await openText(text)).toBe('a secret')
      expect((await readFile(file.id)).length).toBe(200_000)

      // taken away: nobody reads anything, and the members are told why
      atCloud(cloud, { standing: 'off' })
      expect(await watch(1)).toMatchObject({ again: 1, locked: 0 })
      expect(await watch(1)).toMatchObject({ again: 0, locked: 1 })
      expect(await isLocked()).toBe(true)
      await hear()
      await expect(openText(text)).rejects.toMatchObject({ reason: 'own_key_refused' })
      await expect(readFile(file.id)).rejects.toMatchObject({ reason: 'own_key_refused' })
      expect(errorOf(await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/workspaces`))).toMatchObject({ status: 403, code: 'own_key_refused', details: { reason: 'refused', maySee: false } })
      expect((await see()).key).toMatchObject({ state: 'in_use', trouble: { what: 'refused', isLocked: true } })

      // given back: **Check** lets everybody in at once
      atCloud(cloud, { standing: 'on' })
      expect((await check()).key).toMatchObject({ state: 'in_use', trouble: null, check: { failed: null } })
      expect(await isLocked()).toBe(false)
      expect(await openText(text)).toBe('a secret')
      expect((await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/workspaces`)).status).toBe(200)

      // back to the platform's key: the customer's is not needed any more
      await giveBack()
      await work()
      expect((await see()).key).toMatchObject({ state: 'named', move: null })
      atCloud(cloud, { standing: 'gone' })
      app.deps.keys.keyring.clear()
      expect((await readFile(file.id)).length).toBe(200_000)
      expect((await keyEvents()).map(([action]) => action)).toEqual(['named', 'checked', 'used', 'moved', 'locked', 'checked', 'unlocked', 'returned', 'moved'])
    })
  }
})
