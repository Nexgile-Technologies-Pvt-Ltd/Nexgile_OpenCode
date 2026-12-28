/**
 * `useNewScreens()` (UIK-1): the new screens only after a clear "on" for the organisation of the page. An answer that has not
 * arrived, one that failed, another organisation's and no organisation at all are the screens of before.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MySetupHandover } from '@nexgile/platform-client'
import { FlagsStore, flagsStore } from '../../../shell/flags'
import { HandedOrg } from '../../../shell/OrgRoute'
import { NEW_SCREENS_FLAG, useNewScreens } from '../useNewScreens'

const ACME = '01890000-0000-7000-8000-000000000001'
const GLOBEX = '01890000-0000-7000-8000-000000000002'

const Shown = () => <>{useNewScreens() ? 'new' : 'before'}</>
const inOrg = (orgId: string) => renderToStaticMarkup(<HandedOrg handover={{ orgId, slug: 'a', orgName: 'A', step: 'ai' } as unknown as MySetupHandover}><Shown /></HandedOrg>)

const before = { isSetOn: flagsStore.isSetOn, snapshot: flagsStore.snapshot }
afterEach(() => void Object.assign(flagsStore, before))

/** The tab's store answers what `store` answers. */
function answer(store: FlagsStore) {
  flagsStore.isSetOn = (scope, key) => store.isSetOn(scope, key)
}

const session = (id: string, flags: Record<string, boolean>, productFlags = { [ACME]: flags }) =>
  ({ session: { id }, memberships: [{ orgId: ACME }, { orgId: GLOBEX }], productFlags }) as unknown as Parameters<FlagsStore['setSession']>[0]

describe('the switch of the new screens', () => {
  test('nothing answered: the screens of before', () => {
    answer(new FlagsStore({ client: { call: () => new Promise<never>(() => undefined) } }))
    expect(inOrg(ACME)).toBe('before')
  })

  test('on from the first page on, with the session: for this organisation alone; outside an organisation never', () => {
    const store = new FlagsStore({ client: { call: () => new Promise<never>(() => undefined) } })
    store.setSession(session('s1', { 'specs.enabled': true, 'studio.enabled': false, [NEW_SCREENS_FLAG]: true }))
    answer(store)
    expect(inOrg(ACME)).toBe('new')
    expect(inOrg(GLOBEX)).toBe('before')
    expect(renderToStaticMarkup(<Shown />)).toBe('before')
  })

  test('switched off or on while the person works, all else the same', () => {
    const store = new FlagsStore({ client: { call: () => new Promise<never>(() => undefined) } })
    const flags = { 'specs.enabled': true, 'studio.enabled': false, [NEW_SCREENS_FLAG]: true }
    let told = 0
    store.subscribe(() => (told += 1))
    store.setSession(session('s1', flags))
    store.setSession(session('s1', { ...flags, [NEW_SCREENS_FLAG]: false }))
    answer(store)
    expect([told, inOrg(ACME)]).toEqual([2, 'before'])
  })

  test('an older server that does not know the switch, and a read that fails: the screens of before', async () => {
    const store = new FlagsStore({ client: { call: () => Promise.reject(new Error('offline')) } })
    store.setSession(session('s1', { 'specs.enabled': true, 'studio.enabled': true }))
    await store.load(ACME)
    answer(store)
    expect(inOrg(ACME)).toBe('before')
  })
})
