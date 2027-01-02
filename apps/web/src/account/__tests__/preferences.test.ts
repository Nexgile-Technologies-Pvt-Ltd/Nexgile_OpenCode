/**
 * WEB-15 step 8: the preferences tab's state. PLT-12's lookup order (organisation, every organisation, default),
 * mandatory email locked, the email-only type without an in-app switch, each change shown at once and sent in order,
 * a refused change taken back, and "Reset to my default".
 */
import { describe, expect, test } from 'bun:test'
import { NOTIFICATION_TYPES_PUBLIC } from '@nexgile/platform-client'
import { notificationTypeInfo } from '../../notifications/catalogue'
import { fixedIn, hasOwnRows, hasSwitch, PreferencesStore, switchValue, typesByCategory, withRow, type PreferenceRow } from '../preferences'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const failed = notificationTypeInfo('thread.failed')!
const tokenExpiring = notificationTypeInfo('api_token.expiring')!
const invitation = notificationTypeInfo('invitation.received')!
const row = (orgId: string | null, type: string, channel: 'in_app' | 'email' | 'push', enabled: boolean): PreferenceRow => ({ orgId, type, channel, enabled })

describe('what a switch shows', () => {
  test('the organisation row, then the row for every organisation, then the default', () => {
    const rows = [row(null, 'thread.failed', 'email', false), row(ORG, 'thread.failed', 'email', true)]
    expect(switchValue(rows, ORG, failed, 'email')).toEqual({ enabled: true, source: 'own', locked: false })
    expect(switchValue(rows, OTHER, failed, 'email')).toEqual({ enabled: false, source: 'everywhere', locked: false })
    expect(switchValue(rows, null, failed, 'email')).toEqual({ enabled: false, source: 'own', locked: false })
    expect(switchValue([], null, failed, 'in_app')).toEqual({ enabled: true, source: 'default', locked: false })
    expect(switchValue([], ORG, notificationTypeInfo('thread.finished')!, 'email')).toEqual({ enabled: false, source: 'default', locked: false })
  })

  test("a mandatory type's email is on and locked, whatever a row says", () => {
    expect(switchValue([row(null, 'api_token.expiring', 'email', false)], null, tokenExpiring, 'email')).toEqual({ enabled: true, source: 'default', locked: true })
    expect(switchValue([], ORG, tokenExpiring, 'in_app').locked).toBe(false)
  })

  test('what an organisation switched on for everybody is on and locked there, and nowhere else (EVA-8)', () => {
    const critical = notificationTypeInfo('studio.finding.critical')!
    const fixed = [{ orgId: ORG, type: critical.type, channel: 'email' as const }, { orgId: ORG, type: critical.type, channel: 'in_app' as const }]
    const rows = [row(ORG, critical.type, 'email', false), row(null, critical.type, 'email', false)]
    expect(switchValue(rows, ORG, critical, 'email', fixed)).toEqual({ enabled: true, source: 'default', locked: true })
    // what the person chose for the other ones holds, and is back here as soon as nobody fixes it any more
    expect(switchValue(rows, OTHER, critical, 'email', fixed)).toEqual({ enabled: false, source: 'everywhere', locked: false })
    expect(switchValue(rows, null, critical, 'email', fixed)).toEqual({ enabled: false, source: 'own', locked: false })
    expect(switchValue(rows, ORG, critical, 'email', [])).toEqual({ enabled: false, source: 'own', locked: false })
    expect(fixedIn(fixed, ORG, critical.type)).toEqual([ORG])
    expect(fixedIn(fixed, null, critical.type)).toEqual([ORG])
    expect(fixedIn(fixed, OTHER, critical.type)).toEqual([])
    expect(fixedIn(fixed, ORG, 'studio.finding.given')).toEqual([])
  })

  test('the message of the day about findings is off in the app, and can be turned on there (EVA-8)', () => {
    const digest = notificationTypeInfo('studio.findings.digest')!
    expect(hasSwitch(digest, 'in_app')).toBe(true)
    expect(switchValue([], ORG, digest, 'in_app')).toEqual({ enabled: false, source: 'default', locked: false })
    expect(switchValue([], ORG, digest, 'email').enabled).toBe(true)
  })

  test('invitation.received has no in-app switch; every type has an email switch', () => {
    expect(hasSwitch(invitation, 'in_app')).toBe(false)
    expect(hasSwitch(invitation, 'email')).toBe(true)
    expect(hasSwitch(failed, 'in_app')).toBe(true)
  })

  test('phones and computers: a switch only for the four kinds of messages, with the default of the kind (EVR-1)', () => {
    expect(hasSwitch(failed, 'push')).toBe(true)
    expect(hasSwitch(tokenExpiring, 'push')).toBe(false)
    const budget = NOTIFICATION_TYPES_PUBLIC.find(info => info.push === 'budget')!
    expect(switchValue([], ORG, failed, 'push')).toEqual({ enabled: true, source: 'default', locked: false })
    expect(switchValue([], ORG, budget, 'push')).toEqual({ enabled: false, source: 'default', locked: false })
    expect(switchValue([row(null, 'thread.failed', 'push', false)], ORG, failed, 'push')).toEqual({ enabled: false, source: 'everywhere', locked: false })
    // the switch of the app says nothing about the one of the phone
    expect(switchValue([row(null, 'thread.failed', 'in_app', false)], null, failed, 'push').enabled).toBe(true)
  })

  test('own rows of an organisation; a row replaces its own kind only', () => {
    const rows = [row(null, 'thread.failed', 'email', false)]
    expect(hasOwnRows(rows, ORG)).toBe(false)
    const next = withRow(rows, row(ORG, 'thread.failed', 'email', true))
    expect(hasOwnRows(next, ORG)).toBe(true)
    expect(withRow(next, row(ORG, 'thread.failed', 'email', false))).toEqual([row(null, 'thread.failed', 'email', false), row(ORG, 'thread.failed', 'email', false)])
  })

  test('the tables: categories in order, each type once', () => {
    const groups = typesByCategory(NOTIFICATION_TYPES_PUBLIC)
    expect(groups.map(g => g.category)).toEqual(['agents', 'specs', 'organization', 'security', 'billing'])
    expect(groups.flatMap(g => g.types).length).toBe(NOTIFICATION_TYPES_PUBLIC.length)
  })
})

function scripted(put: (items: PreferenceRow[], n: number) => Promise<{ items: PreferenceRow[] }>) {
  let stored: PreferenceRow[] = [row(null, 'thread.failed', 'in_app', true)]
  const calls: Array<{ id: string; input: unknown }> = []
  const failures: string[] = []
  let puts = 0
  const client = {
    async call(id: string, input: any) {
      calls.push({ id, input })
      if (id === 'me.notificationPreferences.get') return { items: stored }
      if (id === 'me.notificationPreferences.put') {
        const answer = await put(input.body.items, puts++)
        stored = answer.items
        return answer
      }
      if (id === 'me.notificationPreferences.reset') {
        stored = stored.filter(r => r.orgId !== input.query.orgId)
        return { items: stored }
      }
      throw new Error(id)
    },
  }
  const store = new PreferencesStore({ client: client as never, failed: kind => failures.push(kind) })
  return { store, calls, failures, stored: () => stored }
}

describe('PreferencesStore', () => {
  test('an installation that sends no email says so, and no longer as soon as it does (CTL-10)', async () => {
    const answers = [{ items: [], emailIsOff: true }, { items: [] }]
    const store = new PreferencesStore({ client: { call: async () => answers.shift() } as never, failed: () => {} })
    expect(store.snapshot().emailIsOff).toBe(false)
    await store.load()
    expect(store.snapshot()).toMatchObject({ status: 'ready', emailIsOff: true })
    await store.load()
    expect(store.snapshot().emailIsOff).toBe(false)
  })

  test('a change shows at once, is sent as its own row, and the answer becomes what is shown; "Saved" counts up', async () => {
    let release!: () => void
    const { store, calls } = scripted(async items => {
      await new Promise<void>(resolve => (release = resolve))
      return { items: [row(null, 'thread.failed', 'in_app', true), ...items] }
    })
    await store.load()
    store.set(row(null, 'thread.failed', 'email', false), failed)
    expect(switchValue(store.snapshot().rows, null, failed, 'email').enabled).toBe(false)
    expect(store.snapshot().saving).toBe(1)
    release()
    await Bun.sleep(1)
    expect(calls.filter(c => c.id === 'me.notificationPreferences.put').map(c => c.input)).toEqual([{ body: { items: [row(null, 'thread.failed', 'email', false)] } }])
    expect(store.snapshot()).toMatchObject({ saving: 0, savedRound: 1 })
    expect(switchValue(store.snapshot().rows, null, failed, 'email').enabled).toBe(false)
  })

  test('changes go one at a time in order; a refused one is taken back and said, the next still goes', async () => {
    const order: string[] = []
    const { store, failures } = scripted(async (items, n) => {
      order.push(`${items[0]!.type}:${items[0]!.enabled}`)
      if (n === 0) throw Object.assign(new Error('validation_failed'), { status: 400, code: 'validation_failed' })
      return { items }
    })
    await store.load()
    store.set(row(null, 'thread.failed', 'email', false), failed)
    store.set(row(ORG, 'thread.needs_you', 'in_app', false), notificationTypeInfo('thread.needs_you')!)
    await Bun.sleep(5)
    expect(order).toEqual(['thread.failed:false', 'thread.needs_you:false'])
    expect(failures).toEqual(['save'])
    // The refused change is gone; the other one stays
    expect(switchValue(store.snapshot().rows, null, failed, 'email').enabled).toBe(true)
    expect(switchValue(store.snapshot().rows, ORG, notificationTypeInfo('thread.needs_you')!, 'in_app')).toMatchObject({ enabled: false, source: 'own' })
  })

  test('nobody answered: what the platform has is read again, and a change that arrived is saved (#2305)', async () => {
    const lost = () => Object.assign(new Error('network'), { code: 'network' })
    const platform = { items: [] as PreferenceRow[], heldBackAddress: 'kim@acme.test' as string | null, arrives: true, reads: true }
    const failures: string[] = []
    const client = {
      async call(id: string, input: any) {
        if (id === 'me.notificationPreferences.get') {
          if (!platform.reads) throw lost()
          return { items: platform.items, heldBackAddress: platform.heldBackAddress }
        }
        if (platform.arrives) {
          if (id === 'me.notificationPreferences.put') platform.items = [...platform.items, ...input.body.items]
          if (id === 'me.notificationPreferences.reset') platform.items = []
          if (id === 'me.notificationPreferences.emailAgain') platform.heldBackAddress = null
        }
        throw lost()
      },
    }
    const store = new PreferencesStore({ client: client as never, failed: kind => failures.push(kind) })
    const isOn = () => switchValue(store.snapshot().rows, ORG, failed, 'email').enabled
    await store.load()
    store.set(row(ORG, 'thread.failed', 'email', false), failed)
    await Bun.sleep(1)
    expect([isOn(), store.snapshot().savedRound, store.snapshot().saving]).toEqual([false, 1, 0])
    await store.emailAgain()
    expect(store.snapshot()).toMatchObject({ heldBackAddress: null, sendsAgain: 'kim@acme.test', resetting: false })
    await store.reset(ORG)
    expect([isOn(), store.snapshot().savedRound, store.snapshot().resetting]).toEqual([true, 2, false])
    expect(failures).toEqual([])

    // it did not arrive, or nobody says whether it did: taken back and said
    platform.arrives = false
    store.set(row(ORG, 'thread.failed', 'email', false), failed)
    await Bun.sleep(1)
    platform.reads = false
    store.set(row(ORG, 'thread.failed', 'email', false), failed)
    await Bun.sleep(1)
    expect([isOn(), store.snapshot().savedRound, store.snapshot().saving]).toEqual([true, 2, 0])
    expect(failures).toEqual(['save', 'save'])
  })

  test('a locked switch, the missing in-app switch, or a store not loaded sends nothing', async () => {
    const { store, calls } = scripted(async items => ({ items }))
    store.set(row(null, 'thread.failed', 'email', false), failed)
    await store.load()
    store.set(row(null, 'api_token.expiring', 'email', false), tokenExpiring)
    store.set(row(null, 'invitation.received', 'in_app', true), invitation)
    await Bun.sleep(1)
    expect(calls.map(c => c.id)).toEqual(['me.notificationPreferences.get'])
  })

  test('several with one press are one request and are taken back together; more than the platform takes at once are several', async () => {
    const sizes: number[] = []
    const { store, calls, failures } = scripted(async (items, n) => {
      sizes.push(items.length)
      if (n === 0) throw new Error('down')
      return { items }
    })
    await store.load()
    const pushed = NOTIFICATION_TYPES_PUBLIC.filter(info => info.push === 'waits').slice(0, 3)
    store.setAll([...pushed.map(info => ({ info, change: row(null, info.type, 'push', false) })), { info: tokenExpiring, change: row(null, 'api_token.expiring', 'push', false) }])
    expect(store.snapshot().rows).toHaveLength(4)
    await Bun.sleep(1)
    expect(failures).toEqual(['save'])
    expect(store.snapshot().rows).toHaveLength(1)
    // what has no switch is not sent, and nothing at all asks nothing
    store.setAll([{ info: tokenExpiring, change: row(null, 'api_token.expiring', 'push', false) }])
    store.setAll([])
    expect(calls).toHaveLength(2)
    store.setAll(Array.from({ length: 450 }, () => ({ info: failed, change: row(null, 'thread.failed', 'push', false) })))
    await Bun.sleep(5)
    expect(sizes).toEqual([3, 200, 200, 50])
  })

  test('whoever asks hears every row that the platform confirmed, and never one that is on its way (EVR-1)', async () => {
    const heard: number[] = []
    const put = async (_id: string, input?: { body?: { items: PreferenceRow[] } }) => ({ items: input?.body?.items ?? [] })
    const store = new PreferencesStore({ client: { call: put } as never, failed: () => undefined, confirmed: rows => heard.push(rows.length) })
    await store.load()
    store.set(row(null, 'thread.failed', 'push', false), failed)
    expect(heard).toEqual([0])
    await Bun.sleep(1)
    expect(heard).toEqual([0, 1])
  })

  test('an address that takes no email is said, and "Send emails there again" says which goes again; refused, it stays (#2215)', async () => {
    const answers: Array<Record<string, unknown> | Error> = [{ items: [], heldBackAddress: 'kim@acme.test' }, new Error('429'), { items: [] }]
    const calls: string[] = []
    const failures: string[] = []
    const client = { call: async (id: string) => (calls.push(id), answers[0] instanceof Error ? Promise.reject(answers.shift() as Error) : answers.shift()) }
    const store = new PreferencesStore({ client: client as never, failed: kind => failures.push(kind) })
    await store.load()
    expect(store.snapshot()).toMatchObject({ heldBackAddress: 'kim@acme.test', sendsAgain: null })
    const pressed = store.emailAgain()
    void store.emailAgain() // a second press meanwhile is none
    expect(store.snapshot().resetting).toBe(true)
    await pressed
    expect(store.snapshot()).toMatchObject({ heldBackAddress: 'kim@acme.test', sendsAgain: null, resetting: false })
    expect(failures).toEqual(['emailAgain'])
    await store.emailAgain()
    expect(store.snapshot()).toMatchObject({ heldBackAddress: null, sendsAgain: 'kim@acme.test', resetting: false })
    expect(calls).toEqual(['me.notificationPreferences.get', 'me.notificationPreferences.emailAgain', 'me.notificationPreferences.emailAgain'])
  })

  test('"Reset to my default" removes the organisation\'s rows; a failed load says so', async () => {
    const { store, calls, stored } = scripted(async items => ({ items: [...stored(), ...items] }))
    await store.load()
    store.set(row(ORG, 'thread.failed', 'email', false), failed)
    await Bun.sleep(1)
    expect(hasOwnRows(store.snapshot().rows, ORG)).toBe(true)
    await store.reset(ORG)
    expect(calls.at(-1)).toEqual({ id: 'me.notificationPreferences.reset', input: { query: { orgId: ORG } } })
    expect(hasOwnRows(store.snapshot().rows, ORG)).toBe(false)

    const failures: string[] = []
    const broken = new PreferencesStore({ client: { call: async () => Promise.reject(new Error('down')) } as never, failed: kind => failures.push(kind) })
    await broken.load()
    expect(broken.snapshot().status).toBe('error')
    expect(failures).toEqual(['load'])
  })
})
