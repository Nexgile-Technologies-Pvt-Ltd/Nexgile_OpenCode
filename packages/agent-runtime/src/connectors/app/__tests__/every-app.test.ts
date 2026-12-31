/** Every system of the catalogue passes the common list. A new one is in it with its folder, without a line here. */
import { describe, expect, test } from 'bun:test'
import { appIds, readApp, readExamples } from '@nexgile/agent-connectors/files'
import { exampleSettings, setUpPage, settingsText, waysOf } from '@nexgile/agent-connectors/settings'
import { appTests } from './app-tests.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { lookAtSecret, partsOf, secretText } from '../../secret-look.ts'
import { appSettingsProblem } from '../index.ts'

for (const id of appIds()) {
  const app = readApp(id)
  describe(id, () => appTests(app, readExamples(id)))
  // `nexgile-agents dev` prints them
  test(`${id}: the settings that people get as an example are right`, () => expect(appSettingsProblem(exampleSettings(app), { [id]: app })).toBeNull())
  // the page looks at a key before it is kept, and a key that is a part of the address is one like any other
  test.if(waysOf(app).includes('key'))(`${id}: a key can be kept`, async () => {
    const { settings } = (Bun.YAML.parse(settingsText(app, { name: 'our-own', way: 'key' })) as { 'our-own': { settings: JsonObject } })['our-own']
    const text = secretText({ kind: 'app', settings }, Object.fromEntries(partsOf({ kind: 'app', settings }).map(({ name }) => [name, 'made-up-key-with-more-than-24-signs'])))
    expect(await lookAtSecret({ kind: 'app', name: 'our-own', settings }, 'text' in text ? text.text : '', new Date())).toMatchObject({ ok: true })
  })
  // the page of the system in the Console has them to copy
  test.each(waysOf(app))(`${id}: the lines for the settings file are right, signed in by %s`, (way) => {
    const { settings, ...rest } = (Bun.YAML.parse(settingsText(app, { name: 'our-own', way })) as { 'our-own': { settings: unknown } })['our-own']
    expect(appSettingsProblem(settings, { [id]: app })).toBeNull()
    // the channel has the key of its bot, and where nobody signs in there is none
    expect(rest).toEqual(way === 'channel' || way === 'none' ? { kind: 'app' } : { kind: 'app', secret: { env: ['key', 'certificate', 'service_account'].includes(way) ? 'OUR_OWN_KEY' : 'OUR_OWN_SECRET' } })
    // and the page to go to, where nothing is left to be filled in
    const { address, isExample } = setUpPage(app, way)
    expect(address).toMatch(/^https:\/\/[^\s{}$]+$/)
    expect(isExample).toBe(((way === 'key' ? app.sign_in.key!.from : way === 'certificate' ? app.sign_in.certificate!.page : null) ?? app.rights_page).includes('${settings.'))
  })
}
