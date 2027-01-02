/** An agent reads the time of an invitation by the clock of its area, with the real store: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/invitations.md */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { type PeopleWorld, peopleWorld } from '../../people/__tests__/world.ts'
import { putConnection, putSecret } from '../../store/index.ts'
import { connectorsOf } from '../index.ts'

let w: PeopleWorld
let apps: FakeApps
beforeAll(async () => {
  w = await peopleWorld()
  apps = await startFakeApps({ port: 0, now: () => w.clock.now() })
}, 60_000)
afterAll(async () => {
  await apps?.stop()
  await w?.drop()
})

test('the time of an invitation is that of the area in which the agent works', async () => {
  const mia = 'member@acme.test'
  await apps.do('google', 'service_account', { delegated_scopes: Object.keys(APPS['google-workspace']!.rights) })
  const key = JSON.stringify(await googleOf(() => apps, () => w.clock.now().getTime()).newKey())
  for (const area of ['finance', 'sales']) {
    await w.t.store.inArea(area, async (tx) => {
      await putSecret(tx, { name: 'office', source: 'environment', reference: 'KEY', by: 'olivia', at: w.clock.now() })
      await putConnection(tx, { name: 'office', kind: 'app', settings: { app: 'google-workspace', sign_in: { service_account: { acts_for: [mia] } }, made_up: apps.url }, secret: 'office', by: 'olivia', at: w.clock.now() })
    })
  }
  await w.sql`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
  await w.sql`update areas set time_zone = 'America/New_York' where id = 'sales'`
  const ics = ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Lamp repair', 'DTSTART:20270325T090000Z', 'DTEND:20270325T103000Z', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  const { id } = (await apps.do('google', 'raw_mail', { to: 'mia', base64: Buffer.from(`From: anna@hill.test\r\nTo: ${mia}\r\nSubject: Lamp repair\r\nMIME-Version: 1.0\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\n${ics}`).toString('base64') })) as { id: string }
  const connectors = connectorsOf({ store: w.t.store, secretOf: async () => ({ value: key, old: null }), now: () => w.clock.now() })
  const textIn = async (areaId: string): Promise<unknown> => {
    const connector = (await connectors.of(areaId, 'office'))!
    const outcome = await connector.read({
      areaId, connection: 'office', operation: { app: 'google-workspace', action: 'read-mail', version: APPS['google-workspace']!.actions['read-mail']!.version }, input: { mail: id }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000,
    } as never)
    return outcome.kind === 'done' ? (outcome.output as JsonObject).text : outcome
  }
  expect(await textIn('finance')).toBe('[This mail is an invitation: “Lamp repair”, Thursday 2027-03-25, 10:00 to 11:30 (Europe/Berlin).]')
  // the clocks in New York are put forward two weeks earlier
  expect(await textIn('sales')).toBe('[This mail is an invitation: “Lamp repair”, Thursday 2027-03-25, 05:00 to 06:30 (America/New_York).]')
}, 60_000)
