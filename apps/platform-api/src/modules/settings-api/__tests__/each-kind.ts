/** What every kind of setting has to do for a token (CLI-10): what it writes stands there, the same again is no change, and an old tag does not count. */
import { describe, expect, spyOn, test } from 'bun:test'
import { type SettingsKind } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { isAboutSetting, SETTING_REQUESTS } from '@nexgile/platform-client/schemas/settings-requests'
import { PageRoutes } from '../call.ts'
import { nameOf } from '../value.ts'
import type { Sample } from './samples.ts'
import { ask, change, create, events, everything, inUse, read, remove, w } from './settings-world.ts'

/** Their pages read in several transactions at once, so nothing of them shares one with the change. */
const IN_SEVERAL: readonly SettingsKind[] = ['outside-actions', 'incident-agents']

export function eachKind(samples: Partial<Record<SettingsKind, () => Promise<Sample>>>): void {
  describe('each kind', () => {
    for (const [kind, sample] of Object.entries(samples) as [SettingsKind, () => Promise<Sample>][]) {
      test(`${kind}: what a token writes stands there, with its name in the audit log; the same again is no change`, async () => {
        const who = await everything()
        const one = await sample()
        const { may, writeOnly = [] } = settingsKind(kind)
        const readable = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([field]) => !writeOnly.includes(field)))
        let is = one.create ? await create(who, kind, one.create) : await read(who, kind, one.id)
        if (one.create) expect(is.value).toMatchObject(readable(one.create))
        expect(await read(who, kind, is.id)).toEqual(is)
        const before = await events()
        const calls = spyOn(PageRoutes.prototype, 'call')
        calls.mockClear()
        inUse.most = 0
        // what was read is sent back as it is
        expect(await change(who, kind, is.id, is.value, is.etag).catch((err: Error) => (may.includes('change') ? Promise.reject(err) : is))).toEqual(is)
        expect(await events()).toEqual(before)
        w.clock.now += 1_000
        const to = typeof one.change === 'function' ? one.change(is.value) : one.change
        if (to && Object.keys(to).length > 0) {
          const now = await change(who, kind, is.id, to, is.etag)
          expect(now.value).toMatchObject(readable(to))
          expect(now.etag).not.toBe(is.etag)
          expect(await read(who, kind, is.id)).toEqual(now)
          const rows = (await events()).slice(before.length)
          expect(rows.length).toBeGreaterThan(0)
          expect(rows.map((r) => [r.actor_type, r.actor_id, r.outcome])).toEqual(rows.map(() => ['api_token', who.id, 'success']))
          // the tag that was read first does not count any more; where only a secret was written, what is sent stands there and nothing is done
          const stale = await ask(who, 'PATCH', `/${kind}/${is.id}`, { value: is.value }, { 'if-match': is.etag })
          if (Object.keys(readable(to)).length > 0) expect([stale.status, stale.body.error?.details]).toEqual([412, { reason: 'changed_meanwhile', etag: now.etag }])
          else expect([stale.status, stale.body]).toEqual([200, now])
          // and back again, for the tests that come
          is = settingsKind(kind).one ? await change(who, kind, is.id, is.value, now.etag) : now
        }
        // a page that opened a transaction inside the one of the change would not see what was written, and could wait for itself
        if (!IN_SEVERAL.includes(kind)) expect(inUse.most).toBe(1)
        if (may.includes('delete')) {
          expect((await remove(who, kind, is.id, is.etag)).status).toBe(204)
          expect((await ask(who, 'GET', `/${kind}/${is.id}`)).status).toBe(404)
          expect((await events()).at(-1)).toMatchObject({ actor_type: 'api_token', actor_id: who.id })
        }
        // the web app knows by the request that somebody is about to change this very setting
        const writes: readonly string[] = SETTING_REQUESTS[kind]
        const sent = calls.mock.calls.filter(([id]) => writes.includes(id))
        expect({ kind, isSent: sent.length > 0 }).toEqual({ kind, isSent: may.includes('delete') || Object.keys(to ?? {}).length > 0 })
        const name = nameOf(kind, is as never)
        expect({ kind, missed: sent.filter(([, request]) => !isAboutSetting({ id: is.id, name }, request)).map(([id]) => id) }).toEqual({ kind, missed: [] })
        expect({ kind, mistaken: sent.filter(([, request]) => isAboutSetting({ id: 'another', name: null }, request)).map(([id]) => id) }).toEqual({ kind, mistaken: [] })
      })
    }
  })
}
